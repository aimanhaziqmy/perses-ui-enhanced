package shares

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestStoreSHA256HashingExpiryWildcardRejectionAndFileBackend(t *testing.T) {
	tmpFile := filepath.Join(t.TempDir(), "shares.json")
	backend := NewFileBackend(tmpFile)
	store := NewStore(backend, true)

	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	store.now = func() time.Time { return now }

	// 1. Wildcard and empty namespaces MUST be rejected when workspace isolation is enabled
	for _, badNS := range [][]string{nil, {}, {"*"}, {"team-a", "*"}, {"team-*"}, {"__no_workspace_assigned__"}} {
		_, _, err := store.Create(context.Background(), CreateInput{
			Project:           "observability",
			Dashboard:         "overview",
			AllowedNamespaces: badNS,
			CreatedBy:         "admin",
		})
		if !errors.Is(err, ErrInvalidShareNamespaces) {
			t.Errorf("Create with namespaces %v: got err=%v, want ErrInvalidShareNamespaces", badNS, err)
		}
	}

	// 2. Create valid share with expiry and panel
	exp := now.Add(1 * time.Hour)
	view, plaintextToken, err := store.Create(context.Background(), CreateInput{
		Project:           "observability",
		Dashboard:         "cluster-overview",
		Panel:             "cpuUtilization",
		Label:             "Team A Read-Only",
		AllowedNamespaces: []string{"team-a", "team-a"},
		CreatedBy:         "admin",
		ExpiresAt:         &exp,
	})
	if err != nil {
		t.Fatalf("Create valid share failed: %v", err)
	}
	if plaintextToken == "" || view.ID == "" {
		t.Fatalf("expected non-empty token and id")
	}
	if view.Panel != "cpuUtilization" {
		t.Errorf("Panel = %q, want cpuUtilization", view.Panel)
	}
	if len(view.AllowedNamespaces) != 1 || view.AllowedNamespaces[0] != "team-a" {
		t.Errorf("AllowedNamespaces = %v, want [team-a]", view.AllowedNamespaces)
	}

	// 3. Persisted JSON file MUST store SHA-256 hash only — NEVER plaintext token!
	rawBytes, err := os.ReadFile(tmpFile)
	if err != nil {
		t.Fatalf("read persisted shares file: %v", err)
	}
	rawStr := string(rawBytes)
	if strings.Contains(rawStr, plaintextToken) {
		t.Fatal("SECURITY VIOLATION: plaintext share token found in persisted storage!")
	}
	if !strings.Contains(rawStr, HashToken(plaintextToken)) {
		t.Fatal("expected SHA-256 tokenHash in persisted storage")
	}

	// 4. Reload from fresh store instance and resolve token
	store2 := NewStore(NewFileBackend(tmpFile), true)
	store2.now = func() time.Time { return now }

	resolved, err := store2.Resolve(context.Background(), plaintextToken)
	if err != nil {
		t.Fatalf("Resolve valid token failed: %v", err)
	}
	if resolved.ID != view.ID || resolved.Project != "observability" || resolved.Dashboard != "cluster-overview" {
		t.Errorf("unexpected resolved record: %+v", resolved)
	}

	// Wrong token rejected
	if _, err := store2.Resolve(context.Background(), "wrong-token"); !errors.Is(err, ErrShareNotFound) {
		t.Errorf("Resolve wrong token: got %v, want ErrShareNotFound", err)
	}

	// 5. Expiry check
	now = now.Add(2 * time.Hour)
	if _, err := store2.Resolve(context.Background(), plaintextToken); !errors.Is(err, ErrShareExpired) {
		t.Errorf("Resolve expired token: got %v, want ErrShareExpired", err)
	}

	// 6. Revocation (Delete)
	now = time.Date(2026, 12, 2, 12, 30, 0, 0, time.UTC)
	if err := store2.Delete(context.Background(), view.ID); err != nil {
		t.Fatalf("Delete share failed: %v", err)
	}
	if _, err := store2.Resolve(context.Background(), plaintextToken); !errors.Is(err, ErrShareNotFound) {
		t.Errorf("Resolve revoked token: got %v, want ErrShareNotFound", err)
	}
}

func TestK8sSecretBackendCreateAndPatch(t *testing.T) {
	var mu sync.Mutex
	var storedSecret *k8sSecret
	var rvCounter int

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer sa-k8s-tok" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		mu.Lock()
		defer mu.Unlock()

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/namespaces/observability/secrets/perses-ui-public-shares":
			if storedSecret == nil {
				http.NotFound(w, r)
				return
			}
			_ = json.NewEncoder(w).Encode(storedSecret)

		case r.Method == http.MethodPatch && r.URL.Path == "/api/v1/namespaces/observability/secrets/perses-ui-public-shares":
			if storedSecret == nil {
				http.NotFound(w, r)
				return
			}
			var patch struct {
				Metadata struct {
					ResourceVersion string `json:"resourceVersion"`
				} `json:"metadata"`
				Data map[string]string `json:"data"`
			}
			_ = json.NewDecoder(r.Body).Decode(&patch)
			if patch.Metadata.ResourceVersion != "" && patch.Metadata.ResourceVersion != storedSecret.Metadata.ResourceVersion {
				http.Error(w, "the object has been modified", http.StatusConflict)
				return
			}
			if storedSecret.Data == nil {
				storedSecret.Data = make(map[string]string)
			}
			for k, v := range patch.Data {
				storedSecret.Data[k] = v
			}
			rvCounter++
			storedSecret.Metadata.ResourceVersion = string(rune('0' + rvCounter))
			_ = json.NewEncoder(w).Encode(storedSecret)

		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/namespaces/observability/secrets":
			var created k8sSecret
			_ = json.NewDecoder(r.Body).Decode(&created)
			rvCounter++
			created.Metadata.ResourceVersion = string(rune('0' + rvCounter))
			storedSecret = &created
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(storedSecret)

		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	backend, err := NewK8sSecretBackend(K8sSecretOptions{
		BaseURL:    srv.URL,
		Namespace:  "observability",
		SecretName: "perses-ui-public-shares",
		Token:      "sa-k8s-tok",
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("NewK8sSecretBackend: %v", err)
	}

	store := NewStore(backend, true)
	v1, tok1, err := store.Create(context.Background(), CreateInput{
		Project:           "obs",
		Dashboard:         "dash1",
		AllowedNamespaces: []string{"team-a"},
		CreatedBy:         "admin",
	})
	if err != nil {
		t.Fatalf("Create #1 (404->POST create): %v", err)
	}

	v2, _, err := store.Create(context.Background(), CreateInput{
		Project:           "obs",
		Dashboard:         "dash2",
		AllowedNamespaces: []string{"team-b"},
		CreatedBy:         "admin",
	})
	if err != nil {
		t.Fatalf("Create #2 (PATCH): %v", err)
	}

	// Reload from fresh store against same K8s mock
	reloaded := NewStore(backend, true)
	list, err := reloaded.List(context.Background())
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(list) != 2 || list[0].ID != v1.ID || list[1].ID != v2.ID {
		t.Fatalf("unexpected reloaded list: %+v", list)
	}
	if _, err := reloaded.Resolve(context.Background(), tok1); err != nil {
		t.Fatalf("Resolve tok1 from K8s Secret failed: %v", err)
	}

	// Simulate stale resourceVersion on concurrent writer -> must return ErrShareConflict
	staleBackend, err := NewK8sSecretBackend(K8sSecretOptions{
		BaseURL:    srv.URL,
		Namespace:  "observability",
		SecretName: "perses-ui-public-shares",
		Token:      "sa-k8s-tok",
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("NewK8sSecretBackend stale: %v", err)
	}
	if _, err := staleBackend.Load(context.Background()); err != nil {
		t.Fatalf("staleBackend.Load: %v", err)
	}
	// Advance secret RV via primary backend
	if _, _, err := store.Create(context.Background(), CreateInput{
		Project:           "obs",
		Dashboard:         "dash3",
		AllowedNamespaces: []string{"team-a"},
		CreatedBy:         "admin",
	}); err != nil {
		t.Fatalf("Create #3: %v", err)
	}
	if err := staleBackend.Save(context.Background(), nil); !errors.Is(err, ErrShareConflict) {
		t.Fatalf("expected ErrShareConflict for stale resourceVersion, got %v", err)
	}
}

func TestStorePeriodicReloadMultiReplicaConvergence(t *testing.T) {
	backend := NewMemoryBackend(nil)
	now := time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC)

	replicaA := NewStore(backend, true)
	replicaA.now = func() time.Time { return now }

	replicaB := NewStore(backend, true)
	replicaB.now = func() time.Time { return now }

	view, tok, err := replicaA.Create(context.Background(), CreateInput{
		Project:           "obs",
		Dashboard:         "overview",
		AllowedNamespaces: []string{"team-a"},
		CreatedBy:         "admin",
	})
	if err != nil {
		t.Fatalf("replicaA.Create: %v", err)
	}

	// Replica B loads and caches the share.
	if _, err := replicaB.Resolve(context.Background(), tok); err != nil {
		t.Fatalf("replicaB initial Resolve: %v", err)
	}

	// Replica A revokes the share.
	if err := replicaA.Delete(context.Background(), view.ID); err != nil {
		t.Fatalf("replicaA.Delete: %v", err)
	}

	// Before TTL expires, replicaB still has cached record; after TTL elapses, replicaB reloads and sees revocation.
	now = now.Add(DefaultReloadTTL + time.Second)
	if _, err := replicaB.Resolve(context.Background(), tok); !errors.Is(err, ErrShareNotFound) {
		t.Fatalf("replicaB Resolve after TTL: got %v, want ErrShareNotFound", err)
	}
}

func TestIsAllowedShareAPIPath(t *testing.T) {
	share := &ShareRecord{Project: "obs", Dashboard: "overview", AllowedNamespaces: []string{"team-a"}}

	allowed := []string{
		"/api/v1/projects/obs/dashboards/overview",
		"/api/v1/projects/obs/datasources",
		"/api/v1/projects/obs/datasources/vm",
		"/api/v1/projects/obs/variables",
		"/api/v1/globaldatasources",
		"/api/v1/globaldatasources/vm",
		"/api/v1/globalvariables/site_branding_config",
		"/api/v1/plugins",
		"/api/v1/health",
	}
	for _, p := range allowed {
		if !IsAllowedShareAPIPath(http.MethodGet, p, share) {
			t.Errorf("expected GET %s to be allowed", p)
		}
		if IsAllowedShareAPIPath(http.MethodPost, p, share) {
			t.Errorf("expected POST %s to be denied", p)
		}
	}

	denied := []string{
		"/api/v1/projects/obs/dashboards/other-dash",
		"/api/v1/projects/other/dashboards/overview",
		"/api/v1/projects/other/datasources",
		"/api/v1/globalvariables",
		"/api/v1/globalvariables/role_view_permissions_config",
		"/api/v1/globalvariables/alert_rules_config",
		"/api/v1/users",
		"/api/v1/globalrolebindings",
		"/api/v1/globalsecrets",
		"/api/v1/projects/obs/secrets",
		"/api/v1/projects/obs/dashboards/overview/../../secrets",
		"/api/v1/projects/obs/dashboards/overview\x00",
	}
	for _, p := range denied {
		if IsAllowedShareAPIPath(http.MethodGet, p, share) {
			t.Errorf("expected GET %s to be denied", p)
		}
	}
}

func TestStoreRotateAndAllowedDatasources(t *testing.T) {
	tmpFile := filepath.Join(t.TempDir(), "shares.json")
	store := NewStore(NewFileBackend(tmpFile), true)
	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	store.now = func() time.Time { return now }

	exp := now.Add(24 * time.Hour)
	view, oldTok, err := store.Create(context.Background(), CreateInput{
		Project:            "obs",
		Dashboard:          "overview",
		Panel:              "cpu",
		Label:              "Scoped DS Share",
		AllowedNamespaces:  []string{"team-a"},
		AllowedDatasources: []string{" VictoriaMetrics ", "VictoriaLogs", "VictoriaMetrics", ""},
		CreatedBy:          "alice",
		ExpiresAt:          &exp,
	})
	if err != nil {
		t.Fatalf("Create failed: %v", err)
	}
	if len(view.AllowedDatasources) != 2 || view.AllowedDatasources[0] != "VictoriaMetrics" || view.AllowedDatasources[1] != "VictoriaLogs" {
		t.Fatalf("AllowedDatasources = %v, want [VictoriaMetrics VictoriaLogs]", view.AllowedDatasources)
	}

	// Rotate token
	now = now.Add(5 * time.Minute)
	rotView, newTok, err := store.Rotate(context.Background(), view.ID)
	if err != nil {
		t.Fatalf("Rotate failed: %v", err)
	}
	if newTok == "" || newTok == oldTok {
		t.Fatalf("expected new distinct token on Rotate")
	}
	// All metadata preserved
	if rotView.ID != view.ID ||
		!rotView.CreatedAt.Equal(view.CreatedAt) ||
		rotView.Project != view.Project ||
		rotView.Dashboard != view.Dashboard ||
		rotView.Panel != view.Panel ||
		rotView.Label != view.Label ||
		rotView.CreatedBy != view.CreatedBy ||
		len(rotView.AllowedNamespaces) != 1 || rotView.AllowedNamespaces[0] != "team-a" ||
		len(rotView.AllowedDatasources) != 2 || rotView.AllowedDatasources[0] != "VictoriaMetrics" ||
		rotView.ExpiresAt == nil || !rotView.ExpiresAt.Equal(exp) {
		t.Fatalf("Rotate did not preserve metadata: got %+v, want %+v", rotView, view)
	}

	// Old token must fail immediately, new token must resolve
	if _, err := store.Resolve(context.Background(), oldTok); !errors.Is(err, ErrShareNotFound) {
		t.Errorf("Resolve old token after Rotate = %v, want ErrShareNotFound", err)
	}
	resolved, err := store.Resolve(context.Background(), newTok)
	if err != nil {
		t.Fatalf("Resolve new token failed: %v", err)
	}
	if len(resolved.AllowedDatasources) != 2 {
		t.Errorf("resolved AllowedDatasources = %v", resolved.AllowedDatasources)
	}

	// Rotating non-existent ID returns ErrShareNotFound
	if _, _, err := store.Rotate(context.Background(), "nonexistent"); !errors.Is(err, ErrShareNotFound) {
		t.Errorf("Rotate unknown id = %v, want ErrShareNotFound", err)
	}
}
