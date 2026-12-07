package perses

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func makeTestJWT(claims map[string]any) string {
	hdr := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	body, _ := json.Marshal(claims)
	pay := base64.RawURLEncoding.EncodeToString(body)
	return hdr + "." + pay + ".sig"
}

func TestIsAdminPermissionsStrict(t *testing.T) {
	if !IsAdminPermissions(PermissionsMap{"*": {{Scopes: []string{"*"}, Actions: []string{"*"}}}}) {
		t.Error("expected global */* to be admin")
	}
	if IsAdminPermissions(PermissionsMap{"*": {{Scopes: []string{"GlobalVariable"}, Actions: []string{"create", "update", "read"}}}}) {
		t.Error("GlobalVariable writer must NOT be admin")
	}
	if IsAdminPermissions(PermissionsMap{"*": {{Scopes: []string{"*"}, Actions: []string{"read"}}}}) {
		t.Error("read-only wildcard must NOT be admin")
	}
	if IsAdminPermissions(PermissionsMap{"observability": {{Scopes: []string{"*"}, Actions: []string{"*"}}}}) {
		t.Error("project-scoped wildcard must NOT be admin")
	}
}

func TestExtractCallerCredentialsConflictRejection(t *testing.T) {
	jwt := makeTestJWT(map[string]any{"usr": "alice", "sub": "alice-sub"})
	req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+jwt)
	req.AddCookie(&http.Cookie{Name: "jwtPayload", Value: jwt})

	if _, err := ExtractCallerCredentials(req, false); !errors.Is(err, ErrConflictingCredentials) {
		t.Fatalf("expected ErrConflictingCredentials, got %v", err)
	}

	// Non-auth cookie alongside Bearer is fine
	okReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	okReq.Header.Set("Authorization", "Bearer "+jwt)
	okReq.AddCookie(&http.Cookie{Name: "ui-theme", Value: "dark"})
	creds, err := ExtractCallerCredentials(okReq, false)
	if err != nil {
		t.Fatalf("unexpected error with harmless cookie: %v", err)
	}
	if creds.Kind != "bearer" || creds.CandidateActor != "alice" {
		t.Errorf("got creds %+v", creds)
	}
}

func TestClientServiceAccountReLoginAndCallerVerification(t *testing.T) {
	var saLoginCalls atomic.Int32
	var permsCalls atomic.Int32
	var brandingFirst401 atomic.Bool

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/config":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"security": map[string]any{"enable_auth": true},
			})

		case "/api/auth/providers/native/login":
			n := saLoginCalls.Add(1)
			tok := "sa-token-1"
			if n >= 2 {
				tok = "sa-token-2"
			}
			_ = json.NewEncoder(w).Encode(map[string]string{
				"access_token":  tok,
				"refresh_token": "sa-refresh",
			})

		case "/api/v1/globalvariables/site_branding_config":
			// Force 401 on first call with sa-token-1 to verify automatic SA re-login
			if r.Header.Get("Authorization") == "Bearer sa-token-1" && !brandingFirst401.Swap(true) {
				http.Error(w, "token expired", http.StatusUnauthorized)
				return
			}
			if r.Header.Get("Authorization") != "Bearer sa-token-2" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"spec": map[string]any{
					"kind": "TextVariable",
					"spec": map[string]any{
						"value": `{"appName":"OtterPulse","orgName":"OtterScale","logoText":"OPX"}`,
					},
				},
			})

		case "/api/v1/globalrolebindings":
			if r.Header.Get("Authorization") != "Bearer sa-token-2" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"metadata": map[string]any{"name": "editors"},
					"spec": map[string]any{
						"role": "editor",
						"subjects": []map[string]any{
							{"kind": "User", "name": "alice"},
						},
					},
				},
			})

		case "/api/v1/globalvariables/role_view_permissions_config":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"spec": map[string]any{
					"kind": "TextVariable",
					"spec": map[string]any{
						"value": `{"roles":{"editor":["dashboards","logs","metrics"]}}`,
					},
				},
			})

		case "/api/v1/users/alice/permissions":
			permsCalls.Add(1)
			if r.Header.Get("Cookie") == "" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(PermissionsMap{
				"*": {{Scopes: []string{"Dashboard"}, Actions: []string{"read"}}},
			})

		case "/api/v1/users/alice":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"spec": map[string]any{
					"firstName": "Alice",
					"lastName":  "Smith",
					"oauthProviders": []map[string]any{
						{"subject": "oidc-alice-uuid", "email": "alice@example.com"},
					},
				},
			})

		case "/api/v1/users/forged/permissions":
			// Perses rejects unsigned/forged jwtPayload
			http.Error(w, "invalid signature", http.StatusUnauthorized)

		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	client := NewClient(Options{
		UpstreamURL:     u,
		HTTPClient:      srv.Client(),
		ServiceUsername: "perses-bff-reader",
		ServicePassword: "reader-password",
		IdentityTTL:     15 * time.Second,
		MetadataTTL:     30 * time.Second,
	})

	// 1. Branding triggers SA login -> 401 -> automatic re-login -> 200 normalized
	branding, err := client.GetBranding(context.Background())
	if err != nil {
		t.Fatalf("GetBranding failed: %v", err)
	}
	if branding.AppName != "OtterPulse" || branding.LogoText != "OP" {
		t.Errorf("unexpected branding: %+v", branding)
	}
	if saLoginCalls.Load() != 2 {
		t.Errorf("expected 2 SA login calls (initial + 401 re-login), got %d", saLoginCalls.Load())
	}

	// 2. Forged jwtPayload must NEVER be trusted without Perses /permissions verification
	forgedReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	forgedReq.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "forged"})})
	if _, err := client.VerifyCaller(context.Background(), forgedReq, false); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("expected ErrUnauthenticated for forged cookie, got %v", err)
	}

	// 3. Valid non-admin caller verifies against Perses, resolves roles & custom allowedViews, and caches
	aliceReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	aliceReq.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "alice", "sub": "alice-sub"})})
	aliceReq.AddCookie(&http.Cookie{Name: "jwtSignature", Value: "valid-sig"})

	id1, err := client.VerifyCaller(context.Background(), aliceReq, false)
	if err != nil {
		t.Fatalf("VerifyCaller(alice) failed: %v", err)
	}
	if id1.IsSiteAdmin {
		t.Error("alice must not be site admin")
	}
	if !reflect.DeepEqual(id1.Roles, []string{"editor"}) {
		t.Errorf("alice roles = %v, want [editor]", id1.Roles)
	}
	if !reflect.DeepEqual(id1.AllowedViews, []string{"dashboards", "metrics", "logs"}) {
		t.Errorf("alice allowedViews = %v, want [dashboards metrics logs]", id1.AllowedViews)
	}

	// Second call hits cache (permsCalls stays 1)
	if _, err := client.VerifyCaller(context.Background(), aliceReq, false); err != nil {
		t.Fatalf("cached VerifyCaller failed: %v", err)
	}
	if permsCalls.Load() != 1 {
		t.Errorf("expected cached identity (permsCalls=1), got %d", permsCalls.Load())
	}

	// InvalidateCredential forces fresh upstream verification
	client.InvalidateCredential(id1.CredHash)
	if _, err := client.VerifyCaller(context.Background(), aliceReq, false); err != nil {
		t.Fatalf("post-invalidate VerifyCaller failed: %v", err)
	}
	if permsCalls.Load() != 2 {
		t.Errorf("expected fresh verification after invalidation (permsCalls=2), got %d", permsCalls.Load())
	}
}

func TestClientAuthDisabledMode(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/config" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"security": map[string]any{"enable_auth": false},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	client := NewClient(Options{UpstreamURL: u, HTTPClient: srv.Client()})
	req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	id, err := client.VerifyCaller(context.Background(), req, false)
	if err != nil {
		t.Fatalf("VerifyCaller with enable_auth=false failed: %v", err)
	}
	if !id.Authenticated || id.AuthEnabled || !id.IsSiteAdmin {
		t.Errorf("unexpected auth-disabled identity: %+v", id)
	}
}

func TestVerifyCallerAdversarialImpersonationAndElevation(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/config":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"security": map[string]any{"enable_auth": true},
			})
		case "/api/v1/users/alice/permissions":
			// Alice is a non-admin viewer; if any proxy header leaked, reject to catch BFF bugs.
			if r.Header.Get("X-Forwarded-User") != "" || r.Header.Get("X-Auth-Request-User") != "" {
				http.Error(w, "unexpected proxy header leaked alongside bearer/cookie", http.StatusInternalServerError)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"team-a": []map[string]any{
					{"scopes": []string{"Dashboard"}, "actions": []string{"read"}},
				},
			})
		case "/api/v1/users/admin/permissions":
			// Only allow if caller actually proved admin identity via trusted-proxy-only or valid admin token.
			auth := r.Header.Get("Authorization")
			if auth == "Bearer "+makeTestJWT(map[string]any{"usr": "alice"}) {
				http.Error(w, "cannot query admin permissions with alice token", http.StatusForbidden)
				return
			}
			if strings.Contains(r.Header.Get("Cookie"), "alice-sig") {
				http.Error(w, "signature mismatch for admin", http.StatusUnauthorized)
				return
			}
			http.Error(w, "unauthorized", http.StatusUnauthorized)
		case "/api/v1/users/alice":
			_ = json.NewEncoder(w).Encode(map[string]any{})
		case "/api/v1/globalrolebindings":
			// Even if a stale/rogue GlobalRoleBinding lists alice under "admin" role,
			// IsSiteAdmin MUST come solely from /permissions (*:*), never from GlobalRoleBinding.
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{
					"metadata": map[string]any{"name": "rb-viewer"},
					"spec": map[string]any{
						"role":     "viewer",
						"subjects": []map[string]any{{"kind": "User", "name": "alice"}},
					},
				},
			})
		case "/api/v1/globalvariables/role_view_permissions_config":
			http.NotFound(w, r)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	client := NewClient(Options{UpstreamURL: u, HTTPClient: srv.Client()})
	ctx := context.Background()

	// 1. Untrusted caller spoofing X-Forwarded-User: admin must fail unauthenticated.
	spoofReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	spoofReq.Header.Set("X-Forwarded-User", "admin")
	if _, err := client.VerifyCaller(ctx, spoofReq, false); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("untrusted X-Forwarded-User=admin: got %v, want ErrUnauthenticated", err)
	}

	// 2. Non-admin alice with valid cookie + spoofed X-Forwarded-User: admin (untrusted proxy)
	// must stay alice (non-admin) and must not forward X-Forwarded-User upstream.
	aliceCookieSpoof := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	aliceCookieSpoof.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "alice"})})
	aliceCookieSpoof.AddCookie(&http.Cookie{Name: "jwtSignature", Value: "alice-sig"})
	aliceCookieSpoof.Header.Set("X-Forwarded-User", "admin")
	id, err := client.VerifyCaller(ctx, aliceCookieSpoof, false)
	if err != nil {
		t.Fatalf("aliceCookieSpoof failed: %v", err)
	}
	if id.IsSiteAdmin || id.Username != "alice" {
		t.Fatalf("expected non-admin alice, got %+v", id)
	}

	// 3. Conflicting cookie (alice) + trusted-proxy header (admin) must be rejected with ErrConflictingCredentials.
	conflictProxyReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	conflictProxyReq.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "alice"})})
	conflictProxyReq.AddCookie(&http.Cookie{Name: "jwtSignature", Value: "alice-sig"})
	conflictProxyReq.Header.Set("X-Forwarded-User", "admin")
	if _, err := client.VerifyCaller(ctx, conflictProxyReq, true); !errors.Is(err, ErrConflictingCredentials) {
		t.Fatalf("conflicting cookie + trusted proxy user: got %v, want ErrConflictingCredentials", err)
	}

	// 4. Duplicate jwtPayload cookies (cookie smuggling) must be rejected with ErrConflictingCredentials.
	dupCookieReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	dupCookieReq.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "alice"})})
	dupCookieReq.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "admin"})})
	dupCookieReq.AddCookie(&http.Cookie{Name: "jwtSignature", Value: "alice-sig"})
	if _, err := client.VerifyCaller(ctx, dupCookieReq, false); !errors.Is(err, ErrConflictingCredentials) {
		t.Fatalf("duplicate jwtPayload cookies: got %v, want ErrConflictingCredentials", err)
	}

	// 5. Alice's jwtSignature paired with tampered jwtPayload claiming "admin" must be rejected by upstream.
	tamperedPayloadReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	tamperedPayloadReq.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "admin"})})
	tamperedPayloadReq.AddCookie(&http.Cookie{Name: "jwtSignature", Value: "alice-sig"})
	if _, err := client.VerifyCaller(ctx, tamperedPayloadReq, false); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("tampered jwtPayload claiming admin: got %v, want ErrUnauthenticated", err)
	}

	// 6. Path-traversal actor name in JWT must be rejected.
	traversalReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	traversalReq.Header.Set("Authorization", "Bearer "+makeTestJWT(map[string]any{"usr": "../admin"}))
	if _, err := client.VerifyCaller(ctx, traversalReq, false); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("path traversal actor: got %v, want ErrUnauthenticated", err)
	}
}

func TestVerifyCallerResolvesUserSubjectsViaServiceAccount(t *testing.T) {
	var callerUserCalls atomic.Int32
	var saUserCalls atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/config":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"security": map[string]any{"enable_auth": true},
			})

		case "/api/auth/providers/native/login":
			_ = json.NewEncoder(w).Encode(map[string]string{
				"access_token":  "sa-token",
				"refresh_token": "sa-refresh",
			})

		case "/api/v1/users/viewer/permissions":
			if r.Header.Get("Cookie") == "" {
				http.Error(w, "unauthorized", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(PermissionsMap{
				"*": {{Scopes: []string{"Dashboard"}, Actions: []string{"read"}}},
			})

		case "/api/v1/users/viewer":
			if r.Header.Get("Authorization") != "Bearer sa-token" {
				callerUserCalls.Add(1)
				http.Error(w, "forbidden: missing User:read permission", http.StatusForbidden)
				return
			}
			saUserCalls.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"spec": map[string]any{
					"firstName": "viewer",
					"lastName":  "infra",
					"oauthProviders": []map[string]any{
						{"subject": "viewer-oidc-sub", "email": "viewer@example.com"},
					},
				},
			})

		case "/api/v1/globalrolebindings":
			_ = json.NewEncoder(w).Encode([]map[string]any{})

		case "/api/v1/globalvariables/role_view_permissions_config":
			http.NotFound(w, r)

		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	client := NewClient(Options{
		UpstreamURL:     u,
		HTTPClient:      srv.Client(),
		ServiceUsername: "perses-bff-reader",
		ServicePassword: "reader-password",
	})

	viewerReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	viewerReq.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "viewer"})})
	viewerReq.AddCookie(&http.Cookie{Name: "jwtSignature", Value: "viewer-sig"})

	id, err := client.VerifyCaller(context.Background(), viewerReq, false)
	if err != nil {
		t.Fatalf("VerifyCaller(viewer) failed: %v", err)
	}
	if id.Username != "viewer" || id.IsSiteAdmin {
		t.Fatalf("unexpected identity: %+v", id)
	}
	if callerUserCalls.Load() != 0 {
		t.Errorf("expected 0 caller-authenticated /api/v1/users/viewer calls, got %d", callerUserCalls.Load())
	}
	if saUserCalls.Load() != 1 {
		t.Errorf("expected 1 service-account /api/v1/users/viewer call, got %d", saUserCalls.Load())
	}

	wantSubjects := map[string]bool{
		"viewer":             true,
		"viewer infra":       true,
		"viewer-oidc-sub":    true,
		"viewer@example.com": true,
	}
	gotSubjects := make(map[string]bool, len(id.Subjects))
	for _, s := range id.Subjects {
		gotSubjects[s] = true
	}
	for want := range wantSubjects {
		if !gotSubjects[want] {
			t.Errorf("missing expected subject %q in %v", want, id.Subjects)
		}
	}
}

func TestVerifyCallerLookupUserSubjectsFallbacks(t *testing.T) {
	t.Run("falls back to caller creds when service account gets 403", func(t *testing.T) {
		var saCalls, callerCalls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/config":
				_ = json.NewEncoder(w).Encode(map[string]any{"security": map[string]any{"enable_auth": true}})
			case "/api/auth/providers/native/login":
				_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "sa-token", "refresh_token": "sa-refresh"})
			case "/api/v1/users/adminuser/permissions":
				_ = json.NewEncoder(w).Encode(PermissionsMap{"*": {{Scopes: []string{"*"}, Actions: []string{"*"}}}})
			case "/api/v1/users/adminuser":
				if r.Header.Get("Authorization") == "Bearer sa-token" {
					saCalls.Add(1)
					http.Error(w, "forbidden", http.StatusForbidden)
					return
				}
				callerCalls.Add(1)
				_ = json.NewEncoder(w).Encode(map[string]any{
					"spec": map[string]any{"firstName": "Admin", "lastName": "User"},
				})
			case "/api/v1/globalrolebindings":
				_ = json.NewEncoder(w).Encode([]map[string]any{})
			case "/api/v1/globalvariables/role_view_permissions_config":
				http.NotFound(w, r)
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		u, _ := url.Parse(srv.URL)
		client := NewClient(Options{
			UpstreamURL:     u,
			HTTPClient:      srv.Client(),
			ServiceUsername: "perses-bff-reader",
			ServicePassword: "reader-password",
		})
		req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
		req.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "adminuser"})})
		req.AddCookie(&http.Cookie{Name: "jwtSignature", Value: "admin-sig"})

		id, err := client.VerifyCaller(context.Background(), req, false)
		if err != nil {
			t.Fatalf("VerifyCaller failed: %v", err)
		}
		if saCalls.Load() != 1 || callerCalls.Load() != 1 {
			t.Fatalf("expected 1 SA call and 1 caller fallback call, got sa=%d caller=%d", saCalls.Load(), callerCalls.Load())
		}
		found := false
		for _, s := range id.Subjects {
			if s == "Admin User" {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("expected fallback subject %q in %v", "Admin User", id.Subjects)
		}
	})

	t.Run("degrades gracefully when service account gets 500", func(t *testing.T) {
		var callerCalls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/config":
				_ = json.NewEncoder(w).Encode(map[string]any{"security": map[string]any{"enable_auth": true}})
			case "/api/auth/providers/native/login":
				_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "sa-token", "refresh_token": "sa-refresh"})
			case "/api/v1/users/viewer/permissions":
				_ = json.NewEncoder(w).Encode(PermissionsMap{"*": {{Scopes: []string{"Dashboard"}, Actions: []string{"read"}}}})
			case "/api/v1/users/viewer":
				if r.Header.Get("Authorization") == "Bearer sa-token" {
					http.Error(w, "internal error", http.StatusInternalServerError)
					return
				}
				callerCalls.Add(1)
				http.Error(w, "forbidden", http.StatusForbidden)
			case "/api/v1/globalrolebindings":
				_ = json.NewEncoder(w).Encode([]map[string]any{})
			case "/api/v1/globalvariables/role_view_permissions_config":
				http.NotFound(w, r)
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		u, _ := url.Parse(srv.URL)
		client := NewClient(Options{
			UpstreamURL:     u,
			HTTPClient:      srv.Client(),
			ServiceUsername: "perses-bff-reader",
			ServicePassword: "reader-password",
		})
		req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
		req.AddCookie(&http.Cookie{Name: "jwtPayload", Value: makeTestJWT(map[string]any{"usr": "viewer"})})
		req.AddCookie(&http.Cookie{Name: "jwtSignature", Value: "viewer-sig"})

		id, err := client.VerifyCaller(context.Background(), req, false)
		if err != nil {
			t.Fatalf("VerifyCaller should succeed on lookup 500, got: %v", err)
		}
		if callerCalls.Load() != 0 {
			t.Errorf("expected 0 caller fallback calls on SA 500, got %d", callerCalls.Load())
		}
		if len(id.Subjects) != 1 || id.Subjects[0] != "viewer" {
			t.Errorf("expected [viewer], got %v", id.Subjects)
		}
	})
}
