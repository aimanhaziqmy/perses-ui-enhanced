package audit

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestTrustedProxySanitizeHeaders(t *testing.T) {
	checker := NewTrustedProxyChecker([]netip.Prefix{
		netip.MustParsePrefix("127.0.0.1/32"),
		netip.MustParsePrefix("::1/128"),
		netip.MustParsePrefix("10.42.0.0/16"),
	})

	// Untrusted external IP must have identity headers stripped
	req := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	req.RemoteAddr = "203.0.113.42:54321"
	req.Header.Set("X-Forwarded-User", "admin")
	req.Header.Set("X-Auth-Request-User", "admin")
	req.Header.Set("X-Auth-Request-Preferred-Username", "admin")

	if checker.SanitizeHeaders(req) {
		t.Fatal("expected external IP to be untrusted")
	}
	for _, h := range []string{"X-Forwarded-User", "X-Auth-Request-User", "X-Auth-Request-Preferred-Username"} {
		if got := req.Header.Get(h); got != "" {
			t.Errorf("expected untrusted header %s to be stripped, got %q", h, got)
		}
	}

	// Trusted pod CIDR & IPv4-mapped IPv6 must be preserved
	for _, addr := range []string{"127.0.0.1:9000", "[::1]:9000", "10.42.3.7:443", "[::ffff:10.42.9.1]:8080"} {
		tReq := httptest.NewRequest(http.MethodGet, "/api/me", nil)
		tReq.RemoteAddr = addr
		tReq.Header.Set("X-Forwarded-User", "alice")
		if !checker.SanitizeHeaders(tReq) {
			t.Errorf("expected %s to be trusted", addr)
		}
		if got := tReq.Header.Get("X-Forwarded-User"); got != "alice" {
			t.Errorf("expected X-Forwarded-User preserved for %s, got %q", addr, got)
		}
	}
}

func TestShouldAudit(t *testing.T) {
	cases := []struct {
		method string
		uri    string
		want   bool
	}{
		{"POST", "/api/v1/dashboards", true},
		{"PUT", "/api/v1/globalvariables/foo", true},
		{"PATCH", "/api/v1/projects/obs", true},
		{"DELETE", "/api/shares/123", true},
		{"GET", "/api/auth/logout", true},
		{"POST", "/api/auth/logout", true},
		{"GET", "/proxy/globaldatasources/vl/select/logsql/query?query=*", true},
		{"GET", "/proxy/projects/obs/datasources/vl/select/logsql/hits?query=error", true},
		{"GET", "/proxy/globaldatasources/vm/api/v1/query?query=up", false},
		{"GET", "/healthz", false},
		{"GET", "/assets/main.js", false},
	}

	for _, tc := range cases {
		if got := ShouldAudit(tc.method, tc.uri); got != tc.want {
			t.Errorf("ShouldAudit(%s, %s) = %v, want %v", tc.method, tc.uri, got, tc.want)
		}
	}
}

func TestAuditMiddlewareSchemaAndFloatSeconds(t *testing.T) {
	var buf bytes.Buffer
	checker := NewTrustedProxyChecker([]netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")})
	logger := NewLogger(&buf, checker)

	t0 := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	calls := 0
	logger.now = func() time.Time {
		calls++
		if calls == 1 {
			return t0
		}
		return t0.Add(125 * time.Millisecond)
	}

	handler := logger.Middleware(nil, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		SetRequestActor(r, "alice")
		// Verify Flusher is preserved through statusRecorder
		if _, ok := w.(http.Flusher); !ok {
			t.Error("expected http.Flusher to be preserved")
		}
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))

	req := httptest.NewRequest(http.MethodPost, "/api/shares?foo=bar", nil)
	req.RemoteAddr = "10.0.0.5:41234"
	req.Header.Set("X-Forwarded-For", "198.51.100.9")
	req.Header.Set("User-Agent", "test-agent/1.0")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	var rawMap map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(buf.Bytes()), &rawMap); err != nil {
		t.Fatalf("failed to parse audit JSON %q: %v", buf.String(), err)
	}

	if rawMap["audit_type"] != "perses_api" {
		t.Errorf("audit_type = %v", rawMap["audit_type"])
	}
	if rawMap["actor"] != "alice" {
		t.Errorf("actor = %v", rawMap["actor"])
	}
	if rawMap["method"] != "POST" {
		t.Errorf("method = %v", rawMap["method"])
	}
	if rawMap["uri"] != "/api/shares?foo=bar" {
		t.Errorf("uri = %v", rawMap["uri"])
	}
	if rawMap["status"] != float64(201) {
		t.Errorf("status = %v", rawMap["status"])
	}
	if rawMap["remote_addr"] != "10.0.0.5" {
		t.Errorf("remote_addr = %v", rawMap["remote_addr"])
	}
	if rawMap["x_forwarded_for"] != "198.51.100.9" {
		t.Errorf("x_forwarded_for = %v", rawMap["x_forwarded_for"])
	}
	if rawMap["user_agent"] != "test-agent/1.0" {
		t.Errorf("user_agent = %v", rawMap["user_agent"])
	}
	if rawMap["request_time"] != 0.125 {
		t.Errorf("request_time = %v, want 0.125 (float64 seconds)", rawMap["request_time"])
	}
	if _, err := time.Parse(time.RFC3339, rawMap["timestamp"].(string)); err != nil {
		t.Errorf("timestamp not valid RFC3339: %v", rawMap["timestamp"])
	}
}

func TestOpenFileAuditSink(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "nested", "audit.jsonl")
	f, err := OpenFile(logPath)
	if err != nil {
		t.Fatalf("OpenFile failed: %v", err)
	}
	logger := NewLogger(f, nil)
	logger.Log(Record{
		AuditType: "share_create",
		Actor:     "admin",
		Method:    "POST",
		URI:       "/api/shares",
		Status:    201,
		ShareID:   "abc123",
	})
	_ = f.Close()

	// Verify append mode on reopen
	f2, err := OpenFile(logPath)
	if err != nil {
		t.Fatalf("OpenFile reopen failed: %v", err)
	}
	logger2 := NewLogger(f2, nil)
	logger2.Log(Record{
		AuditType: "share_revoke",
		Actor:     "admin",
		Method:    "DELETE",
		URI:       "/api/shares/abc123",
		Status:    204,
		ShareID:   "abc123",
	})
	_ = f2.Close()

	info, err := os.Stat(logPath)
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Errorf("audit log perm = %o, want 0600", perm)
	}
	data, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	lines := bytes.Split(bytes.TrimSpace(data), []byte("\n"))
	if len(lines) != 2 {
		t.Fatalf("expected 2 audit lines, got %d: %s", len(lines), string(data))
	}
}
