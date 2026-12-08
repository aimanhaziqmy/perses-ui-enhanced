package config

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestNormalizeUpstreamURL(t *testing.T) {
	tests := []struct {
		in      string
		want    string
		wantErr bool
	}{
		{in: "perses:8080", want: "http://perses:8080"},
		{in: "http://perses:8080/", want: "http://perses:8080"},
		{in: "https://perses.prod.svc:8443/sub/", want: "https://perses.prod.svc:8443/sub"},
		{in: "127.0.0.1:8080", want: "http://127.0.0.1:8080"},
		{in: "", wantErr: true},
		{in: "ftp://perses:21", wantErr: true},
	}

	for _, tc := range tests {
		got, err := NormalizeUpstreamURL(tc.in)
		if tc.wantErr {
			if err == nil {
				t.Errorf("NormalizeUpstreamURL(%q): expected error, got %v", tc.in, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("NormalizeUpstreamURL(%q): unexpected error: %v", tc.in, err)
			continue
		}
		if got.String() != tc.want {
			t.Errorf("NormalizeUpstreamURL(%q) = %q, want %q", tc.in, got.String(), tc.want)
		}
	}
}

func TestLoadFromLookup(t *testing.T) {
	tmpDir := t.TempDir()
	pwFile := filepath.Join(tmpDir, "bff-pass")
	if err := os.WriteFile(pwFile, []byte("s3cr3t-pass\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	nsFile := filepath.Join(tmpDir, "namespace")
	if err := os.WriteFile(nsFile, []byte("observability\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	env := map[string]string{
		"PERSES_UPSTREAM":             "perses.observability.svc:8080",
		"WORKSPACE_ISOLATION_ENABLED": "true",
		"WORKSPACE_API_PATH":          "/apis/otterscale.io/v1alpha1/workspaces",
		"WORKSPACE_SYNC_INTERVAL":     "45s",
		"BFF_PERSES_USERNAME":         "perses-bff-reader",
		"BFF_PERSES_PASSWORD_FILE":    pwFile,
		"TRUSTED_PROXY_CIDRS":         "127.0.0.1/32,10.42.0.0/16,192.168.1.5",
		"OIDC_END_SESSION_URL":        "https://idp.example.com/logout",
		"OIDC_CLIENT_ID":              "perses-ui",
	}
	lookup := func(k string) (string, bool) {
		v, ok := env[k]
		return v, ok
	}

	cfg, err := LoadFromLookup(lookup, nsFile)
	if err != nil {
		t.Fatalf("LoadFromLookup failed: %v", err)
	}

	if cfg.ListenAddr != DefaultListenAddr {
		t.Errorf("ListenAddr = %q, want %q", cfg.ListenAddr, DefaultListenAddr)
	}
	if cfg.PersesUpstream.String() != "http://perses.observability.svc:8080" {
		t.Errorf("PersesUpstream = %q", cfg.PersesUpstream.String())
	}
	if !cfg.WorkspaceIsolationEnabled {
		t.Error("expected WorkspaceIsolationEnabled = true")
	}
	if cfg.WorkspaceAPIPath != "/apis/otterscale.io/v1alpha1/workspaces" {
		t.Errorf("WorkspaceAPIPath = %q", cfg.WorkspaceAPIPath)
	}
	if cfg.WorkspaceSyncInterval != 45*time.Second {
		t.Errorf("WorkspaceSyncInterval = %v", cfg.WorkspaceSyncInterval)
	}
	if cfg.BFFPersesPassword != "s3cr3t-pass" {
		t.Errorf("BFFPersesPassword = %q, want %q", cfg.BFFPersesPassword, "s3cr3t-pass")
	}
	if cfg.SharesNamespace != "observability" {
		t.Errorf("SharesNamespace = %q, want observability", cfg.SharesNamespace)
	}
	if len(cfg.TrustedProxyCIDRs) != 3 {
		t.Errorf("TrustedProxyCIDRs len = %d, want 3", len(cfg.TrustedProxyCIDRs))
	}
	if cfg.RateLimitResolveRPS != DefaultRateLimitRPS || cfg.RateLimitAuthRPS != DefaultRateLimitRPS {
		t.Errorf("default rate limits = (%v, %v), want (%v, %v)", cfg.RateLimitResolveRPS, cfg.RateLimitAuthRPS, DefaultRateLimitRPS, DefaultRateLimitRPS)
	}
}

func TestLoadFromLookupSecurityAndRateLimitConfig(t *testing.T) {
	env := map[string]string{
		"ALLOWED_ORIGINS":        "https://Perses.Example.com/, http://localhost:3000",
		"RATE_LIMIT_RESOLVE_RPS": "25.5",
		"RATE_LIMIT_AUTH_RPS":    "0",
		"AUDIT_LOG_PATH":         "/var/log/perses-bff/audit.jsonl",
	}
	lookup := func(k string) (string, bool) {
		v, ok := env[k]
		return v, ok
	}
	cfg, err := LoadFromLookup(lookup, "")
	if err != nil {
		t.Fatalf("LoadFromLookup failed: %v", err)
	}
	if len(cfg.AllowedOrigins) != 2 || cfg.AllowedOrigins[0] != "https://perses.example.com" || cfg.AllowedOrigins[1] != "http://localhost:3000" {
		t.Errorf("AllowedOrigins = %v", cfg.AllowedOrigins)
	}
	if cfg.RateLimitResolveRPS != 25.5 {
		t.Errorf("RateLimitResolveRPS = %v, want 25.5", cfg.RateLimitResolveRPS)
	}
	if cfg.RateLimitAuthRPS != 0 {
		t.Errorf("RateLimitAuthRPS = %v, want 0", cfg.RateLimitAuthRPS)
	}
	if cfg.AuditLogPath != "/var/log/perses-bff/audit.jsonl" {
		t.Errorf("AuditLogPath = %q", cfg.AuditLogPath)
	}

	// Reject invalid rate limit & origin
	for _, badEnv := range []map[string]string{
		{"RATE_LIMIT_RESOLVE_RPS": "-1"},
		{"RATE_LIMIT_AUTH_RPS": "NaN"},
		{"ALLOWED_ORIGINS": "ftp://example.com"},
	} {
		if _, err := LoadFromLookup(func(k string) (string, bool) {
			v, ok := badEnv[k]
			return v, ok
		}, ""); err == nil {
			t.Errorf("expected error for %v", badEnv)
		}
	}
}

func TestLoadFromLookupMissingPasswordFileFails(t *testing.T) {
	lookup := func(k string) (string, bool) {
		if k == "BFF_PERSES_PASSWORD_FILE" {
			return "/nonexistent/path/password", true
		}
		return "", false
	}
	if _, err := LoadFromLookup(lookup, ""); err == nil {
		t.Fatal("expected error for missing password file")
	}
}
