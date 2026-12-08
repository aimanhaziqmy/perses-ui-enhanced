package server

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"observability/bff/internal/audit"
	"observability/bff/internal/config"
	"observability/bff/internal/perses"
	"observability/bff/internal/proxy"
	"observability/bff/internal/shares"
	"observability/bff/internal/workspace"
)

func makeJWT(claims map[string]any) string {
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	rawClaims, _ := json.Marshal(claims)
	payload := base64.RawURLEncoding.EncodeToString(rawClaims)
	return header + "." + payload + ".sig"
}

type mockPersesFixture struct {
	server        *httptest.Server
	saLoginCalls  atomic.Int32
	logoutCalls   atomic.Int32
	permCalls     atomic.Int32
	lastProxyPath atomic.Value
	lastProxyQ    atomic.Value
	authEnabled   atomic.Bool
	roleViewsJSON atomic.Value
	bindingsJSON  atomic.Value
}

func newMockPersesUpstream(t *testing.T) *mockPersesFixture {
	t.Helper()
	f := &mockPersesFixture{}
	f.authEnabled.Store(true)

	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/config":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"security": map[string]any{
					"enable_auth": f.authEnabled.Load(),
					"readonly":    false,
				},
			})

		case r.Method == http.MethodPost && r.URL.Path == "/api/auth/providers/native/login":
			f.saLoginCalls.Add(1)
			var body struct {
				Login    string `json:"login"`
				Password string `json:"password"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body.Login != "perses-bff-reader" || body.Password != "bff-secret" {
				http.Error(w, "invalid sa creds", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]string{
				"access_token":  "sa-bearer-token",
				"refresh_token": "sa-refresh-token",
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/globalvariables/site_branding_config":
			if r.Header.Get("Authorization") != "Bearer sa-bearer-token" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"kind": "GlobalVariable",
				"spec": map[string]any{
					"kind": "TextVariable",
					"spec": map[string]any{
						"value": `{"appName":"ClusterPulse","appSubtitle":"Unified Telemetry","orgName":"Platform","logoText":"CP"}`,
					},
				},
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/globalvariables/role_view_permissions_config":
			if r.Header.Get("Authorization") != "Bearer sa-bearer-token" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			val := `{"roles":{"admin":["dashboards","metrics","logs","traces","alerts","events","hosts","datasources","users","roles","settings","about"],"editor":["dashboards","metrics","logs","traces","about"],"viewer":["dashboards","logs"]}}`
			if custom, ok := f.roleViewsJSON.Load().(string); ok && custom != "" {
				val = custom
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"kind": "GlobalVariable",
				"spec": map[string]any{
					"kind": "TextVariable",
					"spec": map[string]any{
						"value": val,
					},
				},
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/globalrolebindings":
			if r.Header.Get("Authorization") != "Bearer sa-bearer-token" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			if custom, ok := f.bindingsJSON.Load().(string); ok && custom != "" {
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, custom)
				return
			}
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"metadata": map[string]any{"name": "admin-binding"},
					"spec": map[string]any{
						"role":     "admin",
						"subjects": []map[string]string{{"kind": "User", "name": "admin"}},
					},
				},
				{
					"metadata": map[string]any{"name": "alice-binding"},
					"spec": map[string]any{
						"role":     "editor",
						"subjects": []map[string]string{{"kind": "User", "name": "alice"}},
					},
				},
			})

		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/v1/users/") && strings.HasSuffix(r.URL.Path, "/permissions"):
			f.permCalls.Add(1)
			actor := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/v1/users/"), "/permissions")
			authHdr := r.Header.Get("Authorization")
			cookieHdr := r.Header.Get("Cookie")
			if authHdr == "" && cookieHdr == "" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			if strings.Contains(authHdr, "invalid") || strings.Contains(cookieHdr, "invalid") {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			if actor == "admin" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"*": []map[string]any{{"actions": []string{"*"}, "scopes": []string{"*"}}},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"payments": []map[string]any{{"actions": []string{"read"}, "scopes": []string{"Dashboard"}}},
			})

		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/v1/users/"):
			actor := strings.TrimPrefix(r.URL.Path, "/api/v1/users/")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"metadata": map[string]any{"name": actor},
				"spec": map[string]any{
					"firstName": "Alice",
					"lastName":  "Ops",
				},
			})

		case r.URL.Path == "/api/auth/logout":
			f.logoutCalls.Add(1)
			http.SetCookie(w, &http.Cookie{Name: "jwtPayload", Value: "", Path: "/", MaxAge: -1})
			w.WriteHeader(http.StatusOK)

		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/projects/obs/dashboards/overview":
			if r.Header.Get("Authorization") != "Bearer sa-bearer-token" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"kind": "Dashboard",
				"metadata": map[string]any{
					"name":    "overview",
					"project": "obs",
				},
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/users":
			_ = json.NewEncoder(w).Encode([]map[string]any{})

		case r.URL.Path == "/proxy/globaldatasources/tempo/api/traces/abc123":
			f.lastProxyPath.Store(r.URL.Path)
			f.lastProxyQ.Store(r.URL.RawQuery)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]any{
					{
						"traceID": "abc123",
						"spans":   []map[string]any{{"traceID": "abc123", "spanID": "s1", "processID": "p1"}},
						"processes": map[string]any{
							"p1": map[string]any{
								"serviceName": "orders-api",
								"tags": []map[string]any{
									{"key": "k8s.namespace.name", "type": "string", "value": "orders-prod"},
								},
							},
						},
					},
				},
			})

		case strings.HasPrefix(r.URL.Path, "/proxy/"):
			f.lastProxyPath.Store(r.URL.Path)
			f.lastProxyQ.Store(r.URL.RawQuery)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"status": "success",
				"query":  r.URL.Query().Get("query"),
			})

		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(f.server.Close)
	return f
}

func setupTestServer(t *testing.T, isolation bool, watcherReady bool) (*Server, *mockPersesFixture, *bytes.Buffer, string) {
	t.Helper()
	mock := newMockPersesUpstream(t)
	upURL, _ := url.Parse(mock.server.URL)

	staticDir := t.TempDir()
	assetsDir := filepath.Join(staticDir, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		t.Fatalf("mkdir assets: %v", err)
	}
	indexHTML := "<!doctype html><html><body>Perses BFF SPA " + strings.Repeat("x", 1200) + "</body></html>"
	if err := os.WriteFile(filepath.Join(staticDir, "index.html"), []byte(indexHTML), 0o644); err != nil {
		t.Fatalf("write index.html: %v", err)
	}
	assetJS := "console.log('bundle'); // " + strings.Repeat("y", 1200)
	if err := os.WriteFile(filepath.Join(assetsDir, "app.js"), []byte(assetJS), 0o644); err != nil {
		t.Fatalf("write app.js: %v", err)
	}

	var watcher *workspace.Watcher
	if watcherReady {
		watcher = workspace.NewStaticWatcher(isolation, []workspace.WorkspaceItem{
			{
				Metadata: workspace.ItemMetadata{Name: "payments-ws"},
				Spec: workspace.ItemSpec{
					Namespace: "payments-prod",
					Members:   []workspace.Member{{Name: "alice", Role: "editor"}},
				},
			},
			{
				Metadata: workspace.ItemMetadata{Name: "orders-ws"},
				Spec: workspace.ItemSpec{
					Namespace: "orders-prod",
					Members:   []workspace.Member{{Name: "bob", Role: "viewer"}},
				},
			},
		})
	} else {
		var err error
		watcher, err = workspace.NewWatcher(workspace.Options{Enabled: isolation})
		if err != nil {
			t.Fatalf("NewWatcher: %v", err)
		}
	}

	persesClient := perses.NewClient(perses.Options{
		UpstreamURL:     upURL,
		ServiceUsername: "perses-bff-reader",
		ServicePassword: "bff-secret",
	})
	proxyHandler := proxy.NewHandler(proxy.Options{
		UpstreamURL:  upURL,
		PersesClient: persesClient,
	})
	shareStore := shares.NewStore(shares.NewMemoryBackend(nil), isolation)

	var auditBuf bytes.Buffer
	trusted := audit.NewTrustedProxyChecker([]netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")})
	auditLogger := audit.NewLogger(&auditBuf, trusted)

	cfg := &config.Config{
		ListenAddr:                ":8080",
		StaticDir:                 staticDir,
		PersesUpstream:            upURL,
		WorkspaceIsolationEnabled: isolation,
		OIDCEndSessionURL:         "https://sso.example.com/realms/obs/protocol/openid-connect/logout",
		OIDCClientID:              "perses",
	}

	srv := New(Dependencies{
		Config:       cfg,
		Watcher:      watcher,
		PersesClient: persesClient,
		ProxyHandler: proxyHandler,
		ShareStore:   shareStore,
		AuditLogger:  auditLogger,
		TrustedProxy: trusted,
	})
	return srv, mock, &auditBuf, staticDir
}

func TestHealthzAndReadyz(t *testing.T) {
	srvUnready, _, _, _ := setupTestServer(t, true, false)

	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	rec := httptest.NewRecorder()
	srvUnready.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != "ok" {
		t.Fatalf("/healthz got %d %q, want 200 ok", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodGet, "/readyz", nil)
	rec = httptest.NewRecorder()
	srvUnready.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("/readyz with unready watcher = %d, want 503", rec.Code)
	}

	srvReady, _, _, _ := setupTestServer(t, true, true)
	req = httptest.NewRequest(http.MethodGet, "/readyz", nil)
	rec = httptest.NewRecorder()
	srvReady.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("/readyz with ready watcher = %d, want 200", rec.Code)
	}

	srvDisabled, _, _, _ := setupTestServer(t, false, false)
	req = httptest.NewRequest(http.MethodGet, "/readyz", nil)
	rec = httptest.NewRecorder()
	srvDisabled.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("/readyz with isolation disabled = %d, want 200", rec.Code)
	}
}

func TestHandleMeAndPublicBrandingAndAuditLog(t *testing.T) {
	srv, _, auditBuf, _ := setupTestServer(t, true, true)

	// 1. Unauthenticated /api/me -> 200 authenticated=false
	req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("unauth /api/me = %d, want 200", rec.Code)
	}
	var unauth meResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &unauth); err != nil {
		t.Fatalf("decode unauth /api/me: %v", err)
	}
	if unauth.Authenticated || !unauth.AuthEnabled || !unauth.OIDCEndSessionEnabled || !unauth.WorkspaceIsolationEnabled {
		t.Fatalf("unexpected unauth /api/me: %+v", unauth)
	}

	// 2. Conflicting Cookie + Bearer -> 400
	req = httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+makeJWT(map[string]any{"usr": "alice"}))
	req.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeJWT(map[string]any{"usr": "alice"})})
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("conflicting creds /api/me = %d, want 400", rec.Code)
	}

	// 3. Verified admin -> isSiteAdmin=true + availableNamespaces
	req = httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+makeJWT(map[string]any{"usr": "admin", "sub": "admin-sub"}))
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("admin /api/me = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	var adminMe meResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &adminMe)
	if !adminMe.Authenticated || !adminMe.IsSiteAdmin || !reflect.DeepEqual(adminMe.AvailableNamespaces, []string{"orders-prod", "payments-prod"}) {
		t.Fatalf("unexpected admin /api/me: %+v", adminMe)
	}

	// 4. Verified non-admin -> scoped workspaces, allowedNamespaces, roles, allowedViews
	req = httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeJWT(map[string]any{"usr": "alice", "sub": "alice-sub"})})
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("alice /api/me = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	var aliceMe meResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &aliceMe)
	if !aliceMe.Authenticated || aliceMe.IsSiteAdmin ||
		!reflect.DeepEqual(aliceMe.AllowedNamespaces, []string{"payments-prod"}) ||
		!reflect.DeepEqual(aliceMe.Roles, []string{"editor"}) ||
		!reflect.DeepEqual(aliceMe.AllowedViews, []string{"dashboards", "metrics", "logs", "traces", "about"}) ||
		len(aliceMe.AvailableNamespaces) != 0 {
		t.Fatalf("unexpected alice /api/me: %+v", aliceMe)
	}

	// Verify audited VictoriaLogs read logs verified actor, float64 request_time, and status.
	auditBuf.Reset()
	req = httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vl/select/logsql/query?query=*", nil)
	req.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeJWT(map[string]any{"usr": "alice", "sub": "alice-sub"})})
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("alice /proxy/vl = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}

	var logEntry map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(auditBuf.Bytes()), &logEntry); err != nil {
		t.Fatalf("decode audit log JSON: %v (%q)", err, auditBuf.String())
	}
	if logEntry["actor"] != "alice" || int(logEntry["status"].(float64)) != 200 {
		t.Errorf("unexpected audit entry: %+v", logEntry)
	}
	if _, ok := logEntry["request_time"].(float64); !ok {
		t.Errorf("expected float64 request_time in audit log, got %T", logEntry["request_time"])
	}

	// 5. Public branding works unauthenticated via SA
	req = httptest.NewRequest(http.MethodGet, "/api/public/branding", nil)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("/api/public/branding = %d, want 200", rec.Code)
	}
	var brand perses.SiteBrandingConfig
	_ = json.Unmarshal(rec.Body.Bytes(), &brand)
	if brand.AppName != "ClusterPulse" || brand.LogoText != "CP" {
		t.Fatalf("unexpected public branding: %+v", brand)
	}

	// 6. Unready watcher returns 503 for non-admin /api/me
	srvUnready, _, _, _ := setupTestServer(t, true, false)
	req = httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+makeJWT(map[string]any{"usr": "alice"}))
	rec = httptest.NewRecorder()
	srvUnready.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("non-admin /api/me with unready watcher = %d, want 503", rec.Code)
	}
}

func TestLogoutFlowAndOIDCEndSession(t *testing.T) {
	srv, mock, _, _ := setupTestServer(t, true, true)

	aliceJWT := makeJWT(map[string]any{"usr": "alice"})
	// Warm identity cache
	req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+aliceJWT)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("warm /api/me = %d", rec.Code)
	}
	permsBefore := mock.permCalls.Load()

	// POST /api/auth/logout with X-Forwarded-Host / Proto
	req = httptest.NewRequest(http.MethodPost, "/api/auth/logout", nil)
	req.Host = "perses.example.com"
	req.Header.Set("X-Forwarded-Proto", "https")
	req.Header.Set("Authorization", "Bearer "+aliceJWT)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /api/auth/logout = %d", rec.Code)
	}
	if mock.logoutCalls.Load() != 1 {
		t.Errorf("expected 1 upstream /api/auth/logout call, got %d", mock.logoutCalls.Load())
	}

	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if out["loggedOut"] != true {
		t.Errorf("loggedOut = %v, want true", out["loggedOut"])
	}
	endSession, _ := out["endSessionUrl"].(string)
	if !strings.Contains(endSession, "client_id=perses") || !strings.Contains(endSession, "post_logout_redirect_uri=https%3A%2F%2Fperses.example.com") {
		t.Errorf("unexpected endSessionUrl: %q", endSession)
	}

	expiredCookies := make(map[string]int)
	for _, c := range rec.Result().Cookies() {
		expiredCookies[c.Name] = c.MaxAge
	}
	for _, name := range []string{"jwtPayload", "jwtSignature", "jwtRefreshToken"} {
		if age, ok := expiredCookies[name]; !ok || age >= 0 {
			t.Errorf("expected cookie %s MaxAge < 0, got %v (present=%v)", name, age, ok)
		}
	}

	// Identity cache was invalidated, so next /api/me hits upstream permissions again.
	req = httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+aliceJWT)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if mock.permCalls.Load() <= permsBefore {
		t.Errorf("expected credential cache invalidation to trigger fresh /permissions call")
	}
}

func TestPublicSharesLifecycleAndScopedExecution(t *testing.T) {
	srv, mock, _, _ := setupTestServer(t, true, true)
	adminAuth := "Bearer " + makeJWT(map[string]any{"usr": "admin"})
	aliceAuth := "Bearer " + makeJWT(map[string]any{"usr": "alice"})

	// Non-admin blocked from /api/shares
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		req := httptest.NewRequest(method, "/api/shares", strings.NewReader(`{"project":"obs","dashboard":"overview","allowedNamespaces":["payments-prod"]}`))
		req.Header.Set("Authorization", aliceAuth)
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("alice %s /api/shares = %d, want 403", method, rec.Code)
		}
	}

	// Admin wildcard "*" rejected when isolation is enabled
	req := httptest.NewRequest(http.MethodPost, "/api/shares", strings.NewReader(`{"project":"obs","dashboard":"overview","allowedNamespaces":["*"]}`))
	req.Header.Set("Authorization", adminAuth)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("wildcard share POST = %d, want 400", rec.Code)
	}

	// Admin creates valid share
	req = httptest.NewRequest(http.MethodPost, "/api/shares", strings.NewReader(`{"project":"obs","dashboard":"overview","panel":"cpuPanel","allowedNamespaces":["payments-prod"]}`))
	req.Header.Set("Authorization", adminAuth)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("admin POST /api/shares = %d (%s)", rec.Code, rec.Body.String())
	}
	var createResp struct {
		Share shares.ShareView `json:"share"`
		Token string           `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &createResp)
	if createResp.Share.ID == "" || createResp.Token == "" || createResp.Share.Panel != "cpuPanel" {
		t.Fatalf("unexpected create share response: %+v", createResp)
	}

	// List shares must never leak token or tokenHash
	req = httptest.NewRequest(http.MethodGet, "/api/shares", nil)
	req.Header.Set("Authorization", adminAuth)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), createResp.Token) {
		t.Fatalf("GET /api/shares invalid or leaked token: %d %s", rec.Code, rec.Body.String())
	}

	// Resolve share unauthenticated
	req = httptest.NewRequest(http.MethodGet, "/api/public/shares/resolve", nil)
	req.Header.Set("X-Perses-Share-Token", createResp.Token)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("resolve share = %d, want 200", rec.Code)
	}

	// Allowed dashboard read via share token
	req = httptest.NewRequest(http.MethodGet, "/api/v1/projects/obs/dashboards/overview", nil)
	req.Header.Set("X-Perses-Share-Token", createResp.Token)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("share dashboard GET = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}

	// Disallowed API path rejected 403
	req = httptest.NewRequest(http.MethodGet, "/api/v1/users", nil)
	req.Header.Set("X-Perses-Share-Token", createResp.Token)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("share /api/v1/users = %d, want 403", rec.Code)
	}

	// Scoped /proxy/* execution injects namespace="payments-prod" via PromQL AST
	req = httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vm/api/v1/query?query=up", nil)
	req.Header.Set("X-Perses-Share-Token", createResp.Token)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("share /proxy query = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	var proxyBody map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &proxyBody)
	if q, _ := proxyBody["query"].(string); !strings.Contains(q, `namespace="payments-prod"`) {
		t.Errorf("expected injected namespace filter in %q", q)
	}
	_ = mock

	// Revoke share -> resolve fails with 401
	req = httptest.NewRequest(http.MethodDelete, "/api/shares/"+createResp.Share.ID, nil)
	req.Header.Set("Authorization", adminAuth)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE /api/shares = %d, want 204", rec.Code)
	}

	req = httptest.NewRequest(http.MethodGet, "/api/public/shares/resolve", nil)
	req.Header.Set("X-Perses-Share-Token", createResp.Token)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked resolve = %d, want 401", rec.Code)
	}
}

func TestProxyHeaderNarrowingVsWidening(t *testing.T) {
	srv, _, _, _ := setupTestServer(t, true, true)
	aliceAuth := "Bearer " + makeJWT(map[string]any{"usr": "alice"})

	// Requesting allowed namespace succeeds
	req := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vm/api/v1/query?query=up", nil)
	req.Header.Set("Authorization", aliceAuth)
	req.Header.Set("X-Perses-Workspace-Namespace", "payments-prod")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("narrowed proxy = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}

	// Requesting disallowed namespace fails 403
	req = httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vm/api/v1/query?query=up", nil)
	req.Header.Set("Authorization", aliceAuth)
	req.Header.Set("X-Perses-Workspace-Namespace", "orders-prod")
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("widened proxy = %d, want 403", rec.Code)
	}
}

func TestStaticSPAServingSecurityHeadersAndGzip(t *testing.T) {
	srv, _, _, _ := setupTestServer(t, false, true)

	assertSecHeaders := func(h http.Header) {
		t.Helper()
		if h.Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("X-Content-Type-Options = %q", h.Get("X-Content-Type-Options"))
		}
		if h.Get("Referrer-Policy") != "strict-origin-when-cross-origin" {
			t.Errorf("Referrer-Policy = %q", h.Get("Referrer-Policy"))
		}
		if h.Get("Permissions-Policy") != "camera=(), microphone=(), geolocation=()" {
			t.Errorf("Permissions-Policy = %q", h.Get("Permissions-Policy"))
		}
		if h.Get("X-Frame-Options") != "SAMEORIGIN" {
			t.Errorf("X-Frame-Options = %q", h.Get("X-Frame-Options"))
		}
		csp := h.Get("Content-Security-Policy")
		for _, directive := range []string{
			"default-src 'self'",
			"script-src 'self'",
			"style-src 'self' 'unsafe-inline'",
			"img-src 'self' data: blob:",
			"connect-src 'self'",
			"object-src 'none'",
			"frame-ancestors 'self'",
		} {
			if !strings.Contains(csp, directive) {
				t.Errorf("Content-Security-Policy %q missing directive %q", csp, directive)
			}
		}
	}

	// 1. SPA fallback route with gzip
	req := httptest.NewRequest(http.MethodGet, "/dashboards/foo", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("SPA route = %d, want 200", rec.Code)
	}
	assertSecHeaders(rec.Header())
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("index Cache-Control = %q, want no-cache", rec.Header().Get("Cache-Control"))
	}
	if rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip Content-Encoding")
	}
	gzr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatalf("gzip.NewReader: %v", err)
	}
	bodyBytes, _ := io.ReadAll(gzr)
	_ = gzr.Close()
	if !strings.Contains(string(bodyBytes), "Perses BFF SPA") {
		t.Errorf("unexpected decompressed index.html: %q", string(bodyBytes))
	}

	// 2. Immutable asset
	req = httptest.NewRequest(http.MethodGet, "/assets/app.js", nil)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Errorf("/assets/app.js = %d Cache-Control=%q", rec.Code, rec.Header().Get("Cache-Control"))
	}

	// 3. Missing asset -> 404 (not SPA index fallback)
	req = httptest.NewRequest(http.MethodGet, "/assets/missing.js", nil)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Errorf("/assets/missing.js = %d, want 404", rec.Code)
	}

	// 4. Path traversal blocked / never escapes staticDir
	req = httptest.NewRequest(http.MethodGet, "/../../etc/passwd", nil)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if strings.Contains(rec.Body.String(), "root:") {
		t.Fatal("path traversal leaked content")
	}
}

func TestRecoverMiddlewareReturns500JSON(t *testing.T) {
	handler := withSecurityHeaders(recoverMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		panic("boom")
	})))

	req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("Content-Type = %q, want application/json", ct)
	}
	if rec.Header().Get("Content-Security-Policy") == "" {
		t.Errorf("expected Content-Security-Policy header on recovered 500 response")
	}
	var payload map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("invalid JSON body %q: %v", rec.Body.String(), err)
	}
	if payload["error"] != "internal server error" {
		t.Errorf("error = %q, want %q", payload["error"], "internal server error")
	}

	// Post-header panic (e.g. streaming/SSE) must not overwrite status or append JSON error.
	streamHandler := withSecurityHeaders(recoverMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "data: ok\n\n")
		panic("stream boom")
	})))
	rec2 := httptest.NewRecorder()
	streamHandler.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/proxy/logs/tail", nil))
	if rec2.Code != http.StatusOK {
		t.Fatalf("post-header panic status = %d, want 200", rec2.Code)
	}
	if rec2.Body.String() != "data: ok\n\n" {
		t.Errorf("post-header panic body = %q, want %q", rec2.Body.String(), "data: ok\n\n")
	}
}

func setupPluginTestServer(t *testing.T, pluginHandler http.HandlerFunc) *Server {
	t.Helper()
	upstream := httptest.NewServer(pluginHandler)
	t.Cleanup(upstream.Close)

	upURL, err := url.Parse(upstream.URL)
	if err != nil {
		t.Fatalf("parse upstream URL: %v", err)
	}

	persesClient := perses.NewClient(perses.Options{UpstreamURL: upURL})
	proxyHandler := proxy.NewHandler(proxy.Options{UpstreamURL: upURL, PersesClient: persesClient})
	var auditBuf bytes.Buffer
	trusted := audit.NewTrustedProxyChecker(nil)
	cfg := &config.Config{
		ListenAddr:     ":8080",
		StaticDir:      t.TempDir(),
		PersesUpstream: upURL,
	}
	return New(Dependencies{
		Config:       cfg,
		PersesClient: persesClient,
		ProxyHandler: proxyHandler,
		AuditLogger:  audit.NewLogger(&auditBuf, trusted),
		TrustedProxy: trusted,
	})
}

func TestPluginManifestRewrite(t *testing.T) {
	realManifest := `{
		"id": "Prometheus",
		"name": "Prometheus",
		"metaData": {
			"name": "Prometheus",
			"type": "app",
			"buildInfo": {"buildVersion": "0.51.0", "buildName": "Prometheus"},
			"remoteEntry": {"name": "mf-entry.js", "path": "", "type": "global"},
			"getPublicPath": "function() { return window.PERSES_PLUGIN_ASSETS_PATH + \"/plugins/Prometheus~0.51.0/\" }"
		},
		"shared": [],
		"exposes": [{"id": "Prometheus:./Prometheus", "name": "./Prometheus", "path": "./Prometheus"}],
		"remotes": []
	}`

	fallbackManifest := `{
		"id": "LogExplorer",
		"name": "LogExplorer",
		"metaData": {
			"name": "LogExplorer",
			"getPublicPath": "function() { return document.currentScript.src.replace(/\\/[^\\/]+$/, '/') }"
		}
	}`

	alreadyStaticManifest := `{
		"id": "AlertManager",
		"name": "AlertManager",
		"metaData": {
			"name": "AlertManager",
			"publicPath": "/plugins/AlertManager/"
		}
	}`

	nestedSubpathManifest := `{
		"id": "Tempo",
		"name": "Tempo",
		"metaData": {
			"name": "Tempo",
			"getPublicPath": "function() { return window.PERSES_PLUGIN_ASSETS_PATH + \"/plugins/perses-dev/Tempo~0.5.0/\" }"
		}
	}`

	srv := setupPluginTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/plugins/Prometheus/mf-manifest.json":
			if got := r.Header.Get("Accept-Encoding"); got != "identity" {
				t.Errorf("upstream Accept-Encoding = %q, want %q", got, "identity")
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, realManifest)

		case "/plugins/LogExplorer/mf-manifest.json":
			// Simulate an upstream that ignores Accept-Encoding and gzips anyway.
			var buf bytes.Buffer
			gz := gzip.NewWriter(&buf)
			_, _ = io.WriteString(gz, fallbackManifest)
			_ = gz.Close()
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Content-Encoding", "gzip")
			w.Header().Set("Content-Length", strconv.Itoa(buf.Len()))
			_, _ = w.Write(buf.Bytes())

		case "/plugins/AlertManager/mf-manifest.json":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, alreadyStaticManifest)

		case "/plugins/AlertManagerGzip/mf-manifest.json":
			var buf bytes.Buffer
			gz := gzip.NewWriter(&buf)
			_, _ = io.WriteString(gz, alreadyStaticManifest)
			_ = gz.Close()
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Content-Encoding", "gzip")
			w.Header().Set("Content-Length", strconv.Itoa(buf.Len()))
			_, _ = w.Write(buf.Bytes())

		case "/plugins/Tempo/mf-manifest.json":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, nestedSubpathManifest)

		default:
			http.NotFound(w, r)
		}
	})

	// 1. Real Perses mf-manifest.json: getPublicPath -> publicPath, getPublicPath deleted, Content-Length updated, CSP stays strict.
	req := httptest.NewRequest(http.MethodGet, "/plugins/Prometheus/mf-manifest.json", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /plugins/Prometheus/mf-manifest.json status = %d, want 200", rec.Code)
	}
	csp := rec.Header().Get("Content-Security-Policy")
	if !strings.Contains(csp, "script-src 'self'") || strings.Contains(csp, "'unsafe-eval'") {
		t.Fatalf("unexpected CSP header: %q", csp)
	}
	if gotCL := rec.Header().Get("Content-Length"); gotCL != strconv.Itoa(rec.Body.Len()) {
		t.Errorf("Content-Length = %q, want %d", gotCL, rec.Body.Len())
	}

	var parsed map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &parsed); err != nil {
		t.Fatalf("invalid rewritten JSON: %v\nbody=%s", err, rec.Body.String())
	}
	meta, ok := parsed["metaData"].(map[string]any)
	if !ok {
		t.Fatalf("missing metaData object: %v", parsed)
	}
	if _, exists := meta["getPublicPath"]; exists {
		t.Fatalf("expected getPublicPath to be removed, got %v", meta["getPublicPath"])
	}
	if meta["publicPath"] != "/plugins/Prometheus~0.51.0/" {
		t.Fatalf("publicPath = %v, want %q", meta["publicPath"], "/plugins/Prometheus~0.51.0/")
	}

	// 2. Gzipped manifest where getPublicPath has no /plugins/.../ literal -> falls back to request dir.
	req = httptest.NewRequest(http.MethodGet, "/plugins/LogExplorer/mf-manifest.json", nil)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /plugins/LogExplorer/mf-manifest.json status = %d, want 200", rec.Code)
	}
	if ce := rec.Header().Get("Content-Encoding"); ce != "" {
		t.Errorf("Content-Encoding = %q, want empty after rewrite", ce)
	}
	if gotCL := rec.Header().Get("Content-Length"); gotCL != strconv.Itoa(rec.Body.Len()) {
		t.Errorf("Content-Length = %q, want %d", gotCL, rec.Body.Len())
	}
	var parsed2 map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &parsed2); err != nil {
		t.Fatalf("invalid rewritten gzip JSON: %v", err)
	}
	meta2 := parsed2["metaData"].(map[string]any)
	if _, exists := meta2["getPublicPath"]; exists {
		t.Fatalf("expected getPublicPath to be removed, got %v", meta2["getPublicPath"])
	}
	if meta2["publicPath"] != "/plugins/LogExplorer/" {
		t.Fatalf("publicPath = %v, want %q", meta2["publicPath"], "/plugins/LogExplorer/")
	}

	// 3. Manifest that already has metaData.publicPath passes through untouched.
	req = httptest.NewRequest(http.MethodGet, "/plugins/AlertManager/mf-manifest.json", nil)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /plugins/AlertManager/mf-manifest.json status = %d, want 200", rec.Code)
	}
	if rec.Body.String() != alreadyStaticManifest {
		t.Errorf("already-static manifest was modified: got %q, want %q", rec.Body.String(), alreadyStaticManifest)
	}

	// 4. Gzipped manifest that already has metaData.publicPath preserves gzip encoding and body.
	req = httptest.NewRequest(http.MethodGet, "/plugins/AlertManagerGzip/mf-manifest.json", nil)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /plugins/AlertManagerGzip/mf-manifest.json status = %d, want 200", rec.Code)
	}
	if ce := rec.Header().Get("Content-Encoding"); ce != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", ce)
	}
	gzr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatalf("gzip.NewReader: %v", err)
	}
	decompressedStatic, err := io.ReadAll(gzr)
	_ = gzr.Close()
	if err != nil {
		t.Fatalf("read gzipped passthrough manifest: %v", err)
	}
	if string(decompressedStatic) != alreadyStaticManifest {
		t.Errorf("gzipped already-static manifest modified: got %q, want %q", string(decompressedStatic), alreadyStaticManifest)
	}

	// 5. Nested subpath under /plugins/ in getPublicPath is preserved without truncation.
	req = httptest.NewRequest(http.MethodGet, "/plugins/Tempo/mf-manifest.json", nil)
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /plugins/Tempo/mf-manifest.json status = %d, want 200", rec.Code)
	}
	var parsedNested map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &parsedNested); err != nil {
		t.Fatalf("invalid nested JSON: %v", err)
	}
	metaNested := parsedNested["metaData"].(map[string]any)
	if metaNested["publicPath"] != "/plugins/perses-dev/Tempo~0.5.0/" {
		t.Fatalf("nested publicPath = %v, want %q", metaNested["publicPath"], "/plugins/perses-dev/Tempo~0.5.0/")
	}
	if _, exists := metaNested["getPublicPath"]; exists {
		t.Fatalf("expected getPublicPath to be removed on nested manifest")
	}
}

func TestPluginManifestPassthroughAndEdgeCases(t *testing.T) {
	jsPayload := `console.log("mf-entry");`
	cssPayload := `.prometheus { color: red; }`
	malformedJSON := `{"metaData": {`
	nonJSON := `<html><body>Not JSON</body></html>`

	srv := setupPluginTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/plugins/Prometheus/static/js/mf-entry.js":
			w.Header().Set("Content-Type", "application/javascript")
			_, _ = io.WriteString(w, jsPayload)
		case "/plugins/Prometheus/static/css/main.css":
			w.Header().Set("Content-Type", "text/css")
			_, _ = io.WriteString(w, cssPayload)
		case "/plugins/Broken/mf-manifest.json":
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, malformedJSON)
		case "/plugins/HtmlError/mf-manifest.json":
			w.Header().Set("Content-Type", "text/html")
			_, _ = io.WriteString(w, nonJSON)
		default:
			http.NotFound(w, r)
		}
	})

	// 1. Non-manifest JS & CSS assets pass through untouched.
	for _, tc := range []struct {
		path string
		ct   string
		body string
	}{
		{"/plugins/Prometheus/static/js/mf-entry.js", "application/javascript", jsPayload},
		{"/plugins/Prometheus/static/css/main.css", "text/css", cssPayload},
	} {
		req := httptest.NewRequest(http.MethodGet, tc.path, nil)
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s status = %d, want 200", tc.path, rec.Code)
		}
		if rec.Header().Get("Content-Type") != tc.ct {
			t.Errorf("GET %s Content-Type = %q, want %q", tc.path, rec.Header().Get("Content-Type"), tc.ct)
		}
		if rec.Body.String() != tc.body {
			t.Errorf("GET %s body = %q, want %q", tc.path, rec.Body.String(), tc.body)
		}
	}

	// 2. Malformed JSON and non-JSON manifest responses pass through safely without 500/502.
	for _, tc := range []struct {
		path string
		body string
	}{
		{"/plugins/Broken/mf-manifest.json", malformedJSON},
		{"/plugins/HtmlError/mf-manifest.json", nonJSON},
	} {
		req := httptest.NewRequest(http.MethodGet, tc.path, nil)
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s status = %d, want 200", tc.path, rec.Code)
		}
		if rec.Body.String() != tc.body {
			t.Errorf("GET %s body = %q, want %q", tc.path, rec.Body.String(), tc.body)
		}
	}

	// 3. 404 on missing manifest passes through untouched.
	req := httptest.NewRequest(http.MethodGet, "/plugins/Missing/mf-manifest.json", nil)
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("GET /plugins/Missing/mf-manifest.json status = %d, want 404", rec.Code)
	}
}

func TestProxyAllowedViewsEnforcement(t *testing.T) {
	const (
		metricsPath       = "/proxy/globaldatasources/vm/api/v1/query?query=up"
		metricsRulesPath  = "/proxy/globaldatasources/vm/api/v1/rules"
		metricsAlertsPath = "/proxy/globaldatasources/vm/api/v1/alerts"
		logsPath          = "/proxy/globaldatasources/vl/select/logsql/query?query=*"
		logsTailPath      = "/proxy/globaldatasources/vl/select/logsql/tail?query=*"
		traceSearchPath   = "/proxy/globaldatasources/tempo/api/traces"
		traceByIDPath     = "/proxy/globaldatasources/tempo/api/traces/abc123"
		traceServicesPath = "/proxy/globaldatasources/tempo/api/services"
		traceOpsPath      = "/proxy/globaldatasources/tempo/api/services/api/operations"
		unknownProxyPath  = "/proxy/globaldatasources/vm/api/v1/admin/tsdb/delete_series"
	)

	assertForbiddenView := func(t *testing.T, rec *httptest.ResponseRecorder, path string) {
		t.Helper()
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s status = %d, want 403 (body=%s)", path, rec.Code, rec.Body.String())
		}
		var payload map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("%s invalid JSON error body %q: %v", path, rec.Body.String(), err)
		}
		if payload["error"] != "Forbidden: view access denied" {
			t.Fatalf("%s error = %q, want %q", path, payload["error"], "Forbidden: view access denied")
		}
	}

	assertAllowed := func(t *testing.T, rec *httptest.ResponseRecorder, path string) {
		t.Helper()
		if rec.Code != http.StatusOK {
			t.Fatalf("%s status = %d, want 200 (body=%s)", path, rec.Code, rec.Body.String())
		}
	}

	cases := []struct {
		name      string
		isolation bool
		roleViews string
		allowed   []string
		denied    []string
	}{
		{
			name:      "viewer with only dashboards",
			isolation: true,
			roleViews: `{"roles":{"viewer":["dashboards"]}}`,
			allowed:   []string{metricsPath},
			denied:    []string{logsPath, logsTailPath, traceSearchPath, traceByIDPath, traceServicesPath, traceOpsPath, metricsRulesPath, metricsAlertsPath, unknownProxyPath},
		},
		{
			name:      "viewer with only events can query logs",
			isolation: true,
			roleViews: `{"roles":{"viewer":["events"]}}`,
			allowed:   []string{logsPath, logsTailPath},
			denied:    []string{metricsPath, metricsRulesPath, metricsAlertsPath, traceSearchPath, unknownProxyPath},
		},
		{
			name:      "viewer with only hosts can query metrics",
			isolation: true,
			roleViews: `{"roles":{"viewer":["hosts"]}}`,
			allowed:   []string{metricsPath},
			denied:    []string{metricsRulesPath, metricsAlertsPath, logsPath, traceSearchPath},
		},
		{
			name:      "viewer with only alerts can query rules alerts and metrics",
			isolation: true,
			roleViews: `{"roles":{"viewer":["alerts"]}}`,
			allowed:   []string{metricsRulesPath, metricsAlertsPath, metricsPath},
			denied:    []string{logsPath, logsTailPath, traceSearchPath},
		},
		{
			name:      "viewer with only traces can query trace endpoints",
			isolation: true,
			roleViews: `{"roles":{"viewer":["traces"]}}`,
			allowed:   []string{traceSearchPath, traceByIDPath, traceServicesPath, traceOpsPath},
			denied:    []string{metricsPath, metricsRulesPath, metricsAlertsPath, logsPath, logsTailPath},
		},
		{
			name:      "viewer with empty views is denied all proxy endpoints",
			isolation: true,
			roleViews: `{"roles":{"viewer":[]}}`,
			allowed:   nil,
			denied:    []string{metricsPath, metricsRulesPath, metricsAlertsPath, logsPath, logsTailPath, traceSearchPath, unknownProxyPath},
		},
		{
			name:      "isolation disabled still enforces AllowedViews for non-admin",
			isolation: false,
			roleViews: `{"roles":{"viewer":["dashboards"]}}`,
			allowed:   []string{metricsPath},
			denied:    []string{logsPath, traceSearchPath, metricsAlertsPath, unknownProxyPath},
		},
	}

	bobAuth := "Bearer " + makeJWT(map[string]any{"usr": "bob"})

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv, mock, _, _ := setupTestServer(t, tc.isolation, true)
			mock.roleViewsJSON.Store(tc.roleViews)

			for _, p := range tc.allowed {
				req := httptest.NewRequest(http.MethodGet, p, nil)
				req.Header.Set("Authorization", bobAuth)
				rec := httptest.NewRecorder()
				srv.ServeHTTP(rec, req)
				assertAllowed(t, rec, p)
			}

			for _, p := range tc.denied {
				req := httptest.NewRequest(http.MethodGet, p, nil)
				req.Header.Set("Authorization", bobAuth)
				rec := httptest.NewRecorder()
				srv.ServeHTTP(rec, req)
				assertForbiddenView(t, rec, p)
			}
		})
	}

	t.Run("site admin bypasses AllowedViews", func(t *testing.T) {
		srv, mock, _, _ := setupTestServer(t, true, true)
		mock.roleViewsJSON.Store(`{"roles":{"admin":["settings"],"viewer":[]}}`)
		adminAuth := "Bearer " + makeJWT(map[string]any{"usr": "admin"})

		for _, p := range []string{metricsPath, metricsRulesPath, metricsAlertsPath, logsPath, logsTailPath, traceSearchPath, traceByIDPath, traceServicesPath, traceOpsPath} {
			req := httptest.NewRequest(http.MethodGet, p, nil)
			req.Header.Set("Authorization", adminAuth)
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			assertAllowed(t, rec, p)
		}
	})

	t.Run("valid public share bypasses AllowedViews while keeping namespace checks", func(t *testing.T) {
		srv, mock, _, _ := setupTestServer(t, true, true)
		mock.roleViewsJSON.Store(`{"roles":{"viewer":[]}}`)
		adminAuth := "Bearer " + makeJWT(map[string]any{"usr": "admin"})

		createReq := httptest.NewRequest(http.MethodPost, "/api/shares", strings.NewReader(`{"project":"obs","dashboard":"overview","allowedNamespaces":["payments-prod"]}`))
		createReq.Header.Set("Authorization", adminAuth)
		createRec := httptest.NewRecorder()
		srv.ServeHTTP(createRec, createReq)
		if createRec.Code != http.StatusCreated {
			t.Fatalf("create share = %d (%s)", createRec.Code, createRec.Body.String())
		}
		var createResp struct {
			Token string `json:"token"`
		}
		_ = json.Unmarshal(createRec.Body.Bytes(), &createResp)

		for _, p := range []string{metricsPath, logsPath, traceSearchPath} {
			req := httptest.NewRequest(http.MethodGet, p, nil)
			req.Header.Set("X-Perses-Share-Token", createResp.Token)
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			assertAllowed(t, rec, p)
		}

		// Share namespace check still enforced
		req := httptest.NewRequest(http.MethodGet, metricsPath, nil)
		req.Header.Set("X-Perses-Share-Token", createResp.Token)
		req.Header.Set("X-Perses-Workspace-Namespace", "orders-prod")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("share outside namespace = %d, want 403", rec.Code)
		}
	})
}
