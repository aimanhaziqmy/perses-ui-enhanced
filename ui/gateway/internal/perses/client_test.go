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
