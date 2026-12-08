package audit

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Record matches the exact JSON schema expected by QueryActivityTab & queryActivity.ts.
type Record struct {
	AuditType     string  `json:"audit_type"`
	Timestamp     string  `json:"timestamp"`
	Actor         string  `json:"actor"`
	Method        string  `json:"method"`
	URI           string  `json:"uri"`
	Status        int     `json:"status"`
	RemoteAddr    string  `json:"remote_addr"`
	XForwardedFor string  `json:"x_forwarded_for"`
	UserAgent     string  `json:"user_agent"`
	RequestTime   float64 `json:"request_time"`
	ShareID       string  `json:"share_id,omitempty"`
	Detail        string  `json:"detail,omitempty"`
}

// OpenFile opens (or creates) an append-only audit log file with 0600 permissions.
func OpenFile(path string) (*os.File, error) {
	trimmed := strings.TrimSpace(path)
	if trimmed == "" {
		return nil, os.ErrInvalid
	}
	if dir := filepath.Dir(trimmed); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return nil, err
		}
	}
	return os.OpenFile(trimmed, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
}

// TrustedProxyChecker validates whether a request's RemoteAddr belongs to configured trusted proxy CIDRs.
type TrustedProxyChecker struct {
	cidrs []netip.Prefix
}

// NewTrustedProxyChecker creates a checker for the provided CIDRs.
func NewTrustedProxyChecker(cidrs []netip.Prefix) *TrustedProxyChecker {
	cp := make([]netip.Prefix, len(cidrs))
	copy(cp, cidrs)
	return &TrustedProxyChecker{cidrs: cp}
}

// ExtractRemoteIP strips an optional port from http.Request.RemoteAddr.
func ExtractRemoteIP(remoteAddr string) string {
	trimmed := strings.TrimSpace(remoteAddr)
	if trimmed == "" {
		return ""
	}
	if host, _, err := net.SplitHostPort(trimmed); err == nil {
		return host
	}
	return strings.Trim(trimmed, "[]")
}

// IsTrusted reports whether remoteAddr falls within any configured trusted proxy CIDR.
func (c *TrustedProxyChecker) IsTrusted(remoteAddr string) bool {
	if c == nil || len(c.cidrs) == 0 {
		return false
	}
	ipStr := ExtractRemoteIP(remoteAddr)
	if ipStr == "" {
		return false
	}
	addr, err := netip.ParseAddr(ipStr)
	if err != nil {
		return false
	}
	addr = addr.Unmap()
	for _, prefix := range c.cidrs {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

// SanitizeHeaders strips identity-forwarding headers unless remoteAddr is trusted.
func (c *TrustedProxyChecker) SanitizeHeaders(r *http.Request) bool {
	trusted := c.IsTrusted(r.RemoteAddr)
	if !trusted {
		r.Header.Del("X-Forwarded-User")
		r.Header.Del("X-Auth-Request-User")
		r.Header.Del("X-Auth-Request-Preferred-Username")
	}
	return trusted
}

// ShouldAudit returns true for all mutating methods, logout, and VictoriaLogs logsql reads.
func ShouldAudit(method, requestURI string) bool {
	m := strings.ToUpper(strings.TrimSpace(method))
	switch m {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	case http.MethodGet:
		path := requestURI
		if idx := strings.IndexByte(path, '?'); idx >= 0 {
			path = path[:idx]
		}
		if path == "/api/auth/logout" || strings.HasPrefix(path, "/api/auth/logout/") {
			return true
		}
		if strings.HasPrefix(path, "/proxy/") && strings.Contains(path, "/select/logsql/") {
			return true
		}
	}
	return false
}

type actorCell struct {
	mu    sync.RWMutex
	actor string
}

type ctxKey struct{}

// WithActorSlot attaches a mutable actor slot to the request context so downstream handlers
// can populate the verified actor for the audit middleware.
func WithActorSlot(ctx context.Context) (context.Context, func(string)) {
	cell := &actorCell{}
	return context.WithValue(ctx, ctxKey{}, cell), func(actor string) {
		if trimmed := strings.TrimSpace(actor); trimmed != "" {
			cell.mu.Lock()
			cell.actor = trimmed
			cell.mu.Unlock()
		}
	}
}

// SetRequestActor stores the verified actor in the request context if an audit actor slot exists.
func SetRequestActor(r *http.Request, actor string) {
	if r == nil {
		return
	}
	if cell, ok := r.Context().Value(ctxKey{}).(*actorCell); ok && cell != nil {
		if trimmed := strings.TrimSpace(actor); trimmed != "" {
			cell.mu.Lock()
			cell.actor = trimmed
			cell.mu.Unlock()
		}
	}
}

func getRequestActor(r *http.Request) string {
	if r == nil {
		return ""
	}
	if cell, ok := r.Context().Value(ctxKey{}).(*actorCell); ok && cell != nil {
		cell.mu.RLock()
		v := cell.actor
		cell.mu.RUnlock()
		return v
	}
	return ""
}

// Logger writes single-line structured JSON audit logs to an io.Writer (stdout by default).
type Logger struct {
	mu      sync.Mutex
	out     io.Writer
	now     func() time.Time
	trusted *TrustedProxyChecker
}

// NewLogger constructs an audit Logger writing to out (defaults to os.Stdout if nil).
func NewLogger(out io.Writer, trusted *TrustedProxyChecker) *Logger {
	if out == nil {
		out = os.Stdout
	}
	return &Logger{
		out:     out,
		now:     time.Now,
		trusted: trusted,
	}
}

// Log writes a single Record as newline-delimited JSON.
func (l *Logger) Log(rec Record) {
	if l == nil {
		return
	}
	if rec.AuditType == "" {
		rec.AuditType = "perses_api"
	}
	if rec.Actor == "" {
		rec.Actor = "anonymous"
	}
	if rec.Timestamp == "" {
		rec.Timestamp = l.now().UTC().Format(time.RFC3339)
	}
	data, err := json.Marshal(rec)
	if err != nil {
		return
	}
	data = append(data, '\n')
	l.mu.Lock()
	_, _ = l.out.Write(data)
	l.mu.Unlock()
}

type statusRecorder struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
}

func (sr *statusRecorder) WriteHeader(code int) {
	if !sr.wroteHeader {
		sr.status = code
		sr.wroteHeader = true
	}
	sr.ResponseWriter.WriteHeader(code)
}

func (sr *statusRecorder) Write(b []byte) (int, error) {
	if !sr.wroteHeader {
		sr.status = http.StatusOK
		sr.wroteHeader = true
	}
	return sr.ResponseWriter.Write(b)
}

func (sr *statusRecorder) Flush() {
	if f, ok := sr.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (sr *statusRecorder) Unwrap() http.ResponseWriter {
	return sr.ResponseWriter
}

// Middleware sanitizes proxy headers on entry and logs audited requests on completion.
func (l *Logger) Middleware(fallbackActorFn func(*http.Request, bool) string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		trusted := false
		if l != nil && l.trusted != nil {
			trusted = l.trusted.SanitizeHeaders(r)
		}

		ctx, _ := WithActorSlot(r.Context())
		req := r.WithContext(ctx)

		start := time.Now()
		if l != nil && l.now != nil {
			start = l.now()
		}
		origURI := req.URL.RequestURI()

		rec := &statusRecorder{
			ResponseWriter: w,
			status:         http.StatusOK,
		}
		next.ServeHTTP(rec, req)

		if l == nil || !ShouldAudit(req.Method, origURI) {
			return
		}

		end := time.Now()
		if l.now != nil {
			end = l.now()
		}
		elapsedSec := end.Sub(start).Seconds()
		if elapsedSec < 0 {
			elapsedSec = 0
		}
		elapsedSec = math.Round(elapsedSec*1e6) / 1e6

		actor := getRequestActor(req)
		if actor == "" && fallbackActorFn != nil {
			actor = fallbackActorFn(req, trusted)
		}
		if actor == "" {
			actor = "anonymous"
		}

		l.Log(Record{
			AuditType:     "perses_api",
			Timestamp:     end.UTC().Format(time.RFC3339),
			Actor:         actor,
			Method:        req.Method,
			URI:           origURI,
			Status:        rec.status,
			RemoteAddr:    ExtractRemoteIP(req.RemoteAddr),
			XForwardedFor: req.Header.Get("X-Forwarded-For"),
			UserAgent:     req.Header.Get("User-Agent"),
			RequestTime:   elapsedSec,
		})
	})
}
