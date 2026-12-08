package server

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"observability/bff/internal/audit"
	"observability/bff/internal/config"
	"observability/bff/internal/perses"
	"observability/bff/internal/proxy"
	"observability/bff/internal/shares"
	"observability/bff/internal/workspace"
)

// Server wires together all BFF HTTP endpoints, proxying, audit logging, and static SPA serving.
type Server struct {
	cfg            *config.Config
	watcher        *workspace.Watcher
	persesClient   *perses.Client
	proxyHandler   *proxy.Handler
	shareStore     *shares.Store
	auditLogger    *audit.Logger
	trustedProxy   *audit.TrustedProxyChecker
	upstreamProxy  *httputil.ReverseProxy
	allowedOrigins map[string]struct{}
	resolveLimiter *ipRateLimiter
	authLimiter    *ipRateLimiter
	handler        http.Handler
}

// Dependencies holds the collaborators needed to construct a Server.
type Dependencies struct {
	Config       *config.Config
	Watcher      *workspace.Watcher
	PersesClient *perses.Client
	ProxyHandler *proxy.Handler
	ShareStore   *shares.Store
	AuditLogger  *audit.Logger
	TrustedProxy *audit.TrustedProxyChecker
}

// New constructs the HTTP Server with security headers and audit middleware applied.
func New(deps Dependencies) *Server {
	rp := httputil.NewSingleHostReverseProxy(deps.Config.PersesUpstream)
	origDirector := rp.Director
	rp.Director = func(req *http.Request) {
		origHost := req.Host
		origDirector(req)
		if origHost != "" {
			req.Header.Set("X-Forwarded-Host", origHost)
		}
		if req.Header.Get("X-Forwarded-Proto") == "" {
			if req.TLS != nil {
				req.Header.Set("X-Forwarded-Proto", "https")
			} else {
				req.Header.Set("X-Forwarded-Proto", "http")
			}
		}
		req.Header.Del("X-Perses-Share-Token")
		if isPluginManifestRequest(req) {
			// Request uncompressed JSON so manifest rewriting avoids unnecessary gzip round-trips.
			req.Header.Set("Accept-Encoding", "identity")
		}
	}
	rp.ModifyResponse = rewritePluginManifestResponse

	allowedOrigins := make(map[string]struct{}, len(deps.Config.AllowedOrigins))
	for _, orig := range deps.Config.AllowedOrigins {
		if norm := strings.ToLower(strings.TrimSpace(orig)); norm != "" {
			allowedOrigins[norm] = struct{}{}
		}
	}

	s := &Server{
		cfg:            deps.Config,
		watcher:        deps.Watcher,
		persesClient:   deps.PersesClient,
		proxyHandler:   deps.ProxyHandler,
		shareStore:     deps.ShareStore,
		auditLogger:    deps.AuditLogger,
		trustedProxy:   deps.TrustedProxy,
		upstreamProxy:  rp,
		allowedOrigins: allowedOrigins,
		resolveLimiter: newIPRateLimiter(deps.Config.RateLimitResolveRPS, 20),
		authLimiter:    newIPRateLimiter(deps.Config.RateLimitAuthRPS, 20),
	}

	core := http.HandlerFunc(s.route)
	audited := s.auditLogger.Middleware(perses.ExtractUnverifiedActor, core)
	s.handler = withSecurityHeaders(recoverMiddleware(audited))
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.handler.ServeHTTP(w, r)
}

type recoverResponseWriter struct {
	http.ResponseWriter
	wroteHeader bool
}

func (rw *recoverResponseWriter) WriteHeader(statusCode int) {
	rw.wroteHeader = true
	rw.ResponseWriter.WriteHeader(statusCode)
}

func (rw *recoverResponseWriter) Write(b []byte) (int, error) {
	rw.wroteHeader = true
	return rw.ResponseWriter.Write(b)
}

func (rw *recoverResponseWriter) Flush() {
	if f, ok := rw.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (rw *recoverResponseWriter) Unwrap() http.ResponseWriter {
	return rw.ResponseWriter
}

func recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rw := &recoverResponseWriter{ResponseWriter: w}
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("http panic recovered in %s %s: %v\n%s", r.Method, r.URL.Path, rec, debug.Stack())
				if !rw.wroteHeader {
					writeJSONError(w, http.StatusInternalServerError, "internal server error")
				}
			}
		}()
		next.ServeHTTP(rw, r)
	})
}

const contentSecurityPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"

func withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		h.Set("X-Frame-Options", "SAMEORIGIN")
		h.Set("Content-Security-Policy", contentSecurityPolicy)
		next.ServeHTTP(w, r)
	})
}

func (s *Server) route(w http.ResponseWriter, r *http.Request) {
	rawPath := rawRequestPath(r)

	if isMutatingMethod(r.Method) && (strings.HasPrefix(rawPath, "/api/") || strings.HasPrefix(rawPath, "/proxy/")) {
		if !s.validateCSRFCandidate(r) {
			writeJSONError(w, http.StatusForbidden, "cross-origin request forbidden")
			return
		}
	}

	if rawPath == "/api/public/shares/resolve" {
		if ok, retryAfter := s.resolveLimiter.Allow(clientIPFromRequest(r, s.trustedProxy)); !ok {
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			writeJSONError(w, http.StatusTooManyRequests, "rate limit exceeded")
			return
		}
	} else if strings.HasPrefix(rawPath, "/api/auth/") {
		if ok, retryAfter := s.authLimiter.Allow(clientIPFromRequest(r, s.trustedProxy)); !ok {
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			writeJSONError(w, http.StatusTooManyRequests, "rate limit exceeded")
			return
		}
	}

	switch {
	case rawPath == "/healthz":
		s.handleHealthz(w, r)
		return
	case rawPath == "/readyz":
		s.handleReadyz(w, r)
		return
	case rawPath == "/api/public/branding":
		s.handlePublicBranding(w, r)
		return
	case rawPath == "/api/public/shares/resolve":
		s.handlePublicShareResolve(w, r)
		return
	case rawPath == "/api/me":
		s.handleMe(w, r)
		return
	case rawPath == "/api/auth/logout":
		s.handleLogout(w, r)
		return
	case rawPath == "/api/shares":
		s.handleSharesCollection(w, r)
		return
	case strings.HasPrefix(rawPath, "/api/shares/"):
		s.handleShareItem(w, r, strings.TrimPrefix(rawPath, "/api/shares/"))
		return
	case strings.HasPrefix(rawPath, "/proxy/"):
		s.handleProxy(w, r)
		return
	case strings.HasPrefix(rawPath, "/api/"):
		s.handleAPIProxy(w, r, rawPath)
		return
	case strings.HasPrefix(rawPath, "/plugins/"):
		s.upstreamProxy.ServeHTTP(w, r)
		return
	default:
		s.handleStaticSPA(w, r)
		return
	}
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.WriteString(w, "ok\n")
	}
}

func (s *Server) handleReadyz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	if s.cfg.WorkspaceIsolationEnabled && (s.watcher == nil || !s.watcher.Ready()) {
		w.WriteHeader(http.StatusServiceUnavailable)
		if r.Method != http.MethodHead {
			_, _ = io.WriteString(w, "workspace watcher not ready\n")
		}
		return
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.WriteString(w, "ready\n")
	}
}

func (s *Server) handlePublicBranding(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}
	branding, err := s.persesClient.GetBranding(r.Context())
	if err != nil {
		// Return default branding only if upstream returned 404/auth (handled inside GetBranding);
		// surface 503 on genuine upstream failures.
		writeJSONError(w, http.StatusServiceUnavailable, "failed to load site branding")
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	writeJSON(w, http.StatusOK, branding)
}

func (s *Server) handlePublicShareResolve(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}
	if s.shareStore == nil {
		writeJSONError(w, http.StatusNotFound, "public shares not configured")
		return
	}
	token := strings.TrimSpace(r.Header.Get("X-Perses-Share-Token"))
	if token == "" {
		writeJSONError(w, http.StatusUnauthorized, "missing X-Perses-Share-Token header")
		return
	}

	rec, err := s.shareStore.Resolve(r.Context(), token)
	if err != nil {
		switch {
		case errors.Is(err, shares.ErrShareExpired):
			s.emitShareAudit(r, "share_resolve_denied", "anonymous", http.StatusUnauthorized, "", "share token expired")
			writeJSONError(w, http.StatusUnauthorized, "share token expired")
		case errors.Is(err, shares.ErrShareNotFound):
			s.emitShareAudit(r, "share_resolve_denied", "anonymous", http.StatusUnauthorized, "", "invalid share token")
			writeJSONError(w, http.StatusUnauthorized, "invalid share token")
		case errors.Is(err, shares.ErrInvalidShareNamespaces):
			s.emitShareAudit(r, "share_resolve_denied", "anonymous", http.StatusForbidden, "", "share violates workspace isolation policy")
			writeJSONError(w, http.StatusForbidden, "share violates workspace isolation policy")
		default:
			writeJSONError(w, http.StatusServiceUnavailable, "failed to validate share token")
		}
		return
	}

	s.emitShareAudit(r, "share_resolve", "share:"+rec.ID, http.StatusOK, rec.ID, "")
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, rec.ToView())
}

type meResponse struct {
	Authenticated             bool                           `json:"authenticated"`
	AuthEnabled               bool                           `json:"authEnabled"`
	Username                  string                         `json:"username,omitempty"`
	Sub                       string                         `json:"sub,omitempty"`
	IsSiteAdmin               bool                           `json:"isSiteAdmin"`
	Roles                     []string                       `json:"roles,omitempty"`
	AllowedViews              []string                       `json:"allowedViews,omitempty"`
	WorkspaceIsolationEnabled bool                           `json:"workspaceIsolationEnabled"`
	Workspaces                []workspace.UserWorkspaceScope `json:"workspaces,omitempty"`
	AllowedNamespaces         []string                       `json:"allowedNamespaces,omitempty"`
	AvailableNamespaces       []string                       `json:"availableNamespaces,omitempty"`
	OIDCEndSessionEnabled     bool                           `json:"oidcEndSessionEnabled"`
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}

	oidcEndSessionEnabled := strings.TrimSpace(s.cfg.OIDCEndSessionURL) != ""
	trusted := s.trustedProxy != nil && s.trustedProxy.IsTrusted(r.RemoteAddr)
	id, err := s.persesClient.VerifyCaller(r.Context(), r, trusted)
	if err != nil {
		switch {
		case errors.Is(err, perses.ErrConflictingCredentials):
			writeJSONError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, perses.ErrUnauthenticated):
			w.Header().Set("Cache-Control", "no-store")
			writeJSON(w, http.StatusOK, meResponse{
				Authenticated:             false,
				AuthEnabled:               true,
				WorkspaceIsolationEnabled: s.cfg.WorkspaceIsolationEnabled,
				OIDCEndSessionEnabled:     oidcEndSessionEnabled,
			})
		case errors.Is(err, perses.ErrForbidden):
			writeJSONError(w, http.StatusForbidden, "forbidden")
		default:
			writeJSONError(w, http.StatusServiceUnavailable, "perses upstream unavailable")
		}
		return
	}

	audit.SetRequestActor(r, id.Username)

	resp := meResponse{
		Authenticated:             id.Authenticated,
		AuthEnabled:               id.AuthEnabled,
		Username:                  id.Username,
		Sub:                       id.Sub,
		IsSiteAdmin:               id.IsSiteAdmin,
		Roles:                     id.Roles,
		AllowedViews:              id.AllowedViews,
		WorkspaceIsolationEnabled: s.cfg.WorkspaceIsolationEnabled,
		OIDCEndSessionEnabled:     oidcEndSessionEnabled,
	}

	if s.cfg.WorkspaceIsolationEnabled && s.watcher != nil && s.watcher.Ready() {
		if id.IsSiteAdmin {
			resp.AvailableNamespaces = s.watcher.AllNamespaces()
		} else {
			resp.Workspaces = s.watcher.ResolveUserWorkspaces(id.Username, id.Subjects)
			resp.AllowedNamespaces = s.watcher.ResolveAllowedNamespaces(id.Username, id.Subjects)
		}
	} else if s.cfg.WorkspaceIsolationEnabled && !id.IsSiteAdmin {
		writeJSONError(w, http.StatusServiceUnavailable, "workspace watcher not ready")
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}

	trusted := s.trustedProxy != nil && s.trustedProxy.IsTrusted(r.RemoteAddr)
	if creds, err := perses.ExtractCallerCredentials(r, trusted); err == nil && creds != nil {
		if creds.CredHash != "" {
			s.persesClient.InvalidateCredential(creds.CredHash)
		}
		if creds.CandidateActor != "" {
			audit.SetRequestActor(r, creds.CandidateActor)
		}
	}

	// Best-effort upstream logout so Perses clears server-side session cookies.
	upReq, err := http.NewRequestWithContext(r.Context(), http.MethodGet, s.cfg.PersesUpstream.String()+"/api/auth/logout", nil)
	if err == nil {
		if ck := r.Header.Get("Cookie"); ck != "" {
			upReq.Header.Set("Cookie", ck)
		}
		if auth := r.Header.Get("Authorization"); auth != "" {
			upReq.Header.Set("Authorization", auth)
		}
		logoutClient := &http.Client{Timeout: 10 * time.Second}
		if resp, doErr := logoutClient.Do(upReq); doErr == nil {
			for _, ck := range resp.Cookies() {
				if ck.Name == "jwtPayload" || ck.Name == "jwtSignature" || ck.Name == "jwtRefreshToken" {
					continue
				}
				http.SetCookie(w, ck)
			}
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
		}
	}

	// Explicitly expire Perses JWT cookies on client.
	isSecure := isHTTPSRequest(r)
	for _, name := range []string{"jwtPayload", "jwtSignature", "jwtRefreshToken"} {
		http.SetCookie(w, &http.Cookie{
			Name:     name,
			Value:    "",
			Path:     "/",
			MaxAge:   -1,
			HttpOnly: name != "jwtPayload",
			Secure:   isSecure,
			SameSite: http.SameSiteLaxMode,
		})
	}

	out := map[string]any{
		"loggedOut": true,
	}
	if endSession := s.buildOIDCEndSessionURL(r); endSession != "" {
		out["endSessionUrl"] = endSession
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) buildOIDCEndSessionURL(r *http.Request) string {
	rawBase := strings.TrimSpace(s.cfg.OIDCEndSessionURL)
	if rawBase == "" {
		return ""
	}
	u, err := url.Parse(rawBase)
	if err != nil {
		return rawBase
	}
	q := u.Query()
	if s.cfg.OIDCClientID != "" {
		q.Set("client_id", s.cfg.OIDCClientID)
	}
	redirectURI := strings.TrimSpace(s.cfg.OIDCPostLogoutRedirectURI)
	if redirectURI == "" {
		redirectURI = deriveRequestOrigin(r)
	}
	if redirectURI != "" {
		q.Set("post_logout_redirect_uri", redirectURI)
	}
	u.RawQuery = q.Encode()
	return u.String()
}

func deriveRequestOrigin(r *http.Request) string {
	scheme := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto"))
	if idx := strings.IndexByte(scheme, ','); idx >= 0 {
		scheme = strings.TrimSpace(scheme[:idx])
	}
	if scheme == "" {
		if r.TLS != nil {
			scheme = "https"
		} else {
			scheme = "http"
		}
	}
	host := strings.TrimSpace(r.Header.Get("X-Forwarded-Host"))
	if idx := strings.IndexByte(host, ','); idx >= 0 {
		host = strings.TrimSpace(host[:idx])
	}
	if host == "" {
		host = strings.TrimSpace(r.Host)
	}
	if host == "" {
		return ""
	}
	return scheme + "://" + host
}

func (s *Server) requireAdmin(w http.ResponseWriter, r *http.Request) (*perses.Identity, bool) {
	trusted := s.trustedProxy != nil && s.trustedProxy.IsTrusted(r.RemoteAddr)
	id, err := s.persesClient.VerifyCaller(r.Context(), r, trusted)
	if err != nil {
		switch {
		case errors.Is(err, perses.ErrConflictingCredentials):
			writeJSONError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, perses.ErrUnauthenticated):
			writeJSONError(w, http.StatusUnauthorized, "unauthorized")
		case errors.Is(err, perses.ErrForbidden):
			writeJSONError(w, http.StatusForbidden, "forbidden")
		default:
			writeJSONError(w, http.StatusServiceUnavailable, "perses upstream unavailable")
		}
		return nil, false
	}
	audit.SetRequestActor(r, id.Username)
	if !id.IsSiteAdmin {
		writeJSONError(w, http.StatusForbidden, "admin privileges required")
		return nil, false
	}
	return id, true
}

func (s *Server) handleSharesCollection(w http.ResponseWriter, r *http.Request) {
	if s.shareStore == nil {
		writeJSONError(w, http.StatusServiceUnavailable, "public shares store not configured")
		return
	}
	id, ok := s.requireAdmin(w, r)
	if !ok {
		return
	}

	switch r.Method {
	case http.MethodGet:
		views, err := s.shareStore.List(r.Context())
		if err != nil {
			writeJSONError(w, http.StatusServiceUnavailable, "failed to load shares")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"shares": views})

	case http.MethodPost:
		var input shares.CreateInput
		dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
		if err := dec.Decode(&input); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		input.CreatedBy = id.Username
		view, token, err := s.shareStore.Create(r.Context(), input)
		if err != nil {
			if errors.Is(err, shares.ErrInvalidShareInput) || errors.Is(err, shares.ErrInvalidShareNamespaces) {
				writeJSONError(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSONError(w, http.StatusServiceUnavailable, "failed to save share")
			return
		}
		s.emitShareAudit(r, "share_create", id.Username, http.StatusCreated, view.ID, "")
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusCreated, map[string]any{
			"share": view,
			"token": token,
		})

	default:
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleShareItem(w http.ResponseWriter, r *http.Request, idParam string) {
	if s.shareStore == nil {
		writeJSONError(w, http.StatusServiceUnavailable, "public shares store not configured")
		return
	}

	if strings.HasSuffix(idParam, "/rotate") {
		if r.Method != http.MethodPost {
			http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
			return
		}
		id, ok := s.requireAdmin(w, r)
		if !ok {
			return
		}
		shareID := strings.TrimSpace(strings.TrimSuffix(idParam, "/rotate"))
		if shareID == "" || strings.Contains(shareID, "/") {
			writeJSONError(w, http.StatusBadRequest, "invalid share id")
			return
		}
		view, token, err := s.shareStore.Rotate(r.Context(), shareID)
		if err != nil {
			if errors.Is(err, shares.ErrShareNotFound) {
				writeJSONError(w, http.StatusNotFound, "share not found")
				return
			}
			writeJSONError(w, http.StatusServiceUnavailable, "failed to rotate share")
			return
		}
		s.emitShareAudit(r, "share_rotate", id.Username, http.StatusOK, shareID, "")
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, map[string]any{
			"share": view,
			"token": token,
		})
		return
	}

	if r.Method != http.MethodDelete {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}
	id, ok := s.requireAdmin(w, r)
	if !ok {
		return
	}

	shareID := strings.TrimSpace(idParam)
	if shareID == "" || strings.Contains(shareID, "/") {
		writeJSONError(w, http.StatusBadRequest, "invalid share id")
		return
	}
	if err := s.shareStore.Delete(r.Context(), shareID); err != nil {
		if errors.Is(err, shares.ErrShareNotFound) {
			writeJSONError(w, http.StatusNotFound, "share not found")
			return
		}
		writeJSONError(w, http.StatusServiceUnavailable, "failed to delete share")
		return
	}
	s.emitShareAudit(r, "share_revoke", id.Username, http.StatusNoContent, shareID, "")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAPIProxy(w http.ResponseWriter, r *http.Request, rawPath string) {
	trusted := s.trustedProxy != nil && s.trustedProxy.IsTrusted(r.RemoteAddr)
	creds, credErr := perses.ExtractCallerCredentials(r, trusted)
	if credErr != nil {
		writeJSONError(w, http.StatusBadRequest, credErr.Error())
		return
	}

	shareToken := strings.TrimSpace(r.Header.Get("X-Perses-Share-Token"))
	if shareToken != "" && creds.Kind == "" {
		if s.shareStore == nil {
			writeJSONError(w, http.StatusUnauthorized, "public shares not configured")
			return
		}
		shareRec, err := s.shareStore.Resolve(r.Context(), shareToken)
		if err != nil {
			if errors.Is(err, shares.ErrInvalidShareNamespaces) {
				writeJSONError(w, http.StatusForbidden, "share violates workspace isolation policy")
				return
			}
			writeJSONError(w, http.StatusUnauthorized, "invalid or expired share token")
			return
		}
		audit.SetRequestActor(r, "share:"+shareRec.ID)

		if !shares.IsAllowedShareAPIPath(r.Method, rawPath, shareRec) {
			writeJSONError(w, http.StatusForbidden, "endpoint not permitted for public share")
			return
		}

		pathWithQuery := rawPath
		if r.URL.RawQuery != "" {
			pathWithQuery += "?" + r.URL.RawQuery
		}
		resp, err := s.persesClient.DoServiceAccountRequest(r.Context(), http.MethodGet, pathWithQuery, nil, "")
		if err != nil {
			writeJSONError(w, http.StatusBadGateway, "upstream error")
			return
		}
		defer resp.Body.Close()

		for k, vals := range resp.Header {
			for _, v := range vals {
				w.Header().Add(k, v)
			}
		}
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
		return
	}

	s.upstreamProxy.ServeHTTP(w, r)
}

func (s *Server) handleProxy(w http.ResponseWriter, r *http.Request) {
	trusted := s.trustedProxy != nil && s.trustedProxy.IsTrusted(r.RemoteAddr)
	creds, credErr := perses.ExtractCallerCredentials(r, trusted)
	if credErr != nil {
		writeJSONError(w, http.StatusBadRequest, credErr.Error())
		return
	}

	// Unauthenticated public share execution path (strictly scoped to share.AllowedNamespaces)
	shareToken := strings.TrimSpace(r.Header.Get("X-Perses-Share-Token"))
	if shareToken != "" && creds.Kind == "" {
		if s.shareStore == nil {
			writeJSONError(w, http.StatusUnauthorized, "public shares not configured")
			return
		}
		shareRec, err := s.shareStore.Resolve(r.Context(), shareToken)
		if err != nil {
			if errors.Is(err, shares.ErrInvalidShareNamespaces) {
				s.emitShareAudit(r, "share_resolve_denied", "anonymous", http.StatusForbidden, "", "share violates workspace isolation policy")
				writeJSONError(w, http.StatusForbidden, "share violates workspace isolation policy")
				return
			}
			s.emitShareAudit(r, "share_resolve_denied", "anonymous", http.StatusUnauthorized, "", "invalid or expired share token")
			writeJSONError(w, http.StatusUnauthorized, "invalid or expired share token")
			return
		}
		audit.SetRequestActor(r, "share:"+shareRec.ID)

		if !isAllowedShareProxyDatasource(rawRequestPath(r), shareRec) {
			writeJSONError(w, http.StatusForbidden, "datasource not permitted for public share")
			return
		}

		effectiveNS, ok := proxy.IntersectRequestedNamespaces(
			shareRec.AllowedNamespaces,
			r.Header.Get("X-Perses-Workspace-Namespace"),
		)
		if !ok {
			writeJSONError(w, http.StatusForbidden, "requested workspace namespace outside share scope")
			return
		}
		s.proxyHandler.ServeScoped(w, r, effectiveNS, true)
		return
	}

	// Authenticated user execution path
	id, err := s.persesClient.VerifyCaller(r.Context(), r, trusted)
	if err != nil {
		switch {
		case errors.Is(err, perses.ErrConflictingCredentials):
			writeJSONError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, perses.ErrUnauthenticated):
			writeJSONError(w, http.StatusUnauthorized, "unauthorized")
		case errors.Is(err, perses.ErrForbidden):
			writeJSONError(w, http.StatusForbidden, "forbidden")
		default:
			writeJSONError(w, http.StatusServiceUnavailable, "perses upstream unavailable")
		}
		return
	}
	audit.SetRequestActor(r, id.Username)

	if !id.IsSiteAdmin && !hasAllowedViewForProxyPath(id.AllowedViews, rawRequestPath(r)) {
		writeJSONError(w, http.StatusForbidden, "Forbidden: view access denied")
		return
	}

	if !s.cfg.WorkspaceIsolationEnabled || id.IsSiteAdmin {
		s.proxyHandler.ServeUnscoped(w, r)
		return
	}

	if s.watcher == nil || !s.watcher.Ready() {
		writeJSONError(w, http.StatusServiceUnavailable, "workspace watcher not ready")
		return
	}

	allowedNS := s.watcher.ResolveAllowedNamespaces(id.Username, id.Subjects)
	effectiveNS, ok := proxy.IntersectRequestedNamespaces(
		allowedNS,
		r.Header.Get("X-Perses-Workspace-Namespace"),
	)
	if !ok {
		writeJSONError(w, http.StatusForbidden, "requested workspace namespace outside allowed scope")
		return
	}

	s.proxyHandler.ServeScoped(w, r, effectiveNS, false)
}

func hasAllowedViewForProxyPath(allowedViews []string, rawPath string) bool {
	kind, _, ok := proxy.ClassifyTenantProxyPath(rawPath)
	if !ok {
		return false
	}
	switch kind {
	case proxy.KindLogs, proxy.KindLogsTail:
		return hasAnyAllowedView(allowedViews, "logs", "events")
	case proxy.KindTraceSearch, proxy.KindTraceByID, proxy.KindTraceServices, proxy.KindTraceOperations:
		return hasAnyAllowedView(allowedViews, "traces")
	case proxy.KindMetricsRules, proxy.KindMetricsAlerts:
		return hasAnyAllowedView(allowedViews, "alerts")
	case proxy.KindMetrics:
		return hasAnyAllowedView(allowedViews, "metrics", "dashboards", "alerts", "hosts")
	default:
		return false
	}
}

func hasAnyAllowedView(allowedViews []string, required ...string) bool {
	for _, v := range allowedViews {
		for _, req := range required {
			if v == req {
				return true
			}
		}
	}
	return false
}

func (s *Server) handleStaticSPA(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "Method Not Allowed", http.StatusMethodNotAllowed)
		return
	}

	staticRoot := filepath.Clean(s.cfg.StaticDir)
	cleanURLPath := path.Clean("/" + r.URL.Path)
	relPath := strings.TrimPrefix(cleanURLPath, "/")

	isAssets := strings.HasPrefix(cleanURLPath, "/assets/")
	fullPath := filepath.Join(staticRoot, filepath.FromSlash(relPath))

	// Ensure resolved path stays strictly inside staticRoot.
	if fullPath != staticRoot && !strings.HasPrefix(fullPath, staticRoot+string(os.PathSeparator)) {
		http.NotFound(w, r)
		return
	}

	info, err := os.Stat(fullPath)
	if err != nil || info.IsDir() {
		if isAssets {
			http.NotFound(w, r)
			return
		}
		// SPA fallback to index.html
		indexPath := filepath.Join(staticRoot, "index.html")
		indexInfo, idxErr := os.Stat(indexPath)
		if idxErr != nil || indexInfo.IsDir() {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		serveFileWithGzip(w, r, indexPath, indexInfo)
		return
	}

	if isAssets {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else if filepath.Base(fullPath) == "index.html" {
		w.Header().Set("Cache-Control", "no-cache")
	}
	serveFileWithGzip(w, r, fullPath, info)
}

func isCompressibleContentType(ct string) bool {
	lower := strings.ToLower(ct)
	for _, prefix := range []string{
		"text/",
		"application/javascript",
		"application/json",
		"image/svg+xml",
	} {
		if strings.HasPrefix(lower, prefix) {
			return true
		}
	}
	return false
}

func serveFileWithGzip(w http.ResponseWriter, r *http.Request, filePath string, info os.FileInfo) {
	ct := mime.TypeByExtension(filepath.Ext(filePath))
	if ct == "" && filepath.Ext(filePath) == ".js" {
		ct = "application/javascript; charset=utf-8"
	}

	acceptsGzip := strings.Contains(r.Header.Get("Accept-Encoding"), "gzip")
	if acceptsGzip && info.Size() >= 1024 && isCompressibleContentType(ct) && r.Method == http.MethodGet {
		f, err := os.Open(filePath)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()

		if ct != "" {
			w.Header().Set("Content-Type", ct)
		}
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Add("Vary", "Accept-Encoding")
		w.WriteHeader(http.StatusOK)

		gz := gzip.NewWriter(w)
		_, _ = io.Copy(gz, f)
		_ = gz.Close()
		return
	}

	http.ServeFile(w, r, filePath)
}

func rawRequestPath(r *http.Request) string {
	if r.RequestURI != "" {
		raw := r.RequestURI
		if idx := strings.IndexByte(raw, '?'); idx >= 0 {
			raw = raw[:idx]
		}
		if strings.HasPrefix(raw, "/") {
			return raw
		}
	}
	if r.URL.RawPath != "" {
		return r.URL.RawPath
	}
	return r.URL.Path
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

var pluginPublicPathPattern = regexp.MustCompile(`/plugins/(?:[^/"'\\\s` + "`" + `]+/)*[^/"'\\\s` + "`" + `]+/?`)

func isPluginManifestRequest(r *http.Request) bool {
	if r == nil || r.Method != http.MethodGet {
		return false
	}
	p := rawRequestPath(r)
	return strings.HasPrefix(p, "/plugins/") && strings.HasSuffix(p, "/mf-manifest.json")
}

func rewritePluginManifestResponse(resp *http.Response) error {
	if resp == nil || resp.StatusCode != http.StatusOK || !isPluginManifestRequest(resp.Request) {
		return nil
	}

	const maxManifestBytes = 10 << 20
	rawBody, err := io.ReadAll(io.LimitReader(resp.Body, maxManifestBytes+1))
	_ = resp.Body.Close()
	if err != nil {
		return err
	}
	if len(rawBody) > maxManifestBytes {
		resp.Body = io.NopCloser(bytes.NewReader(rawBody))
		return nil
	}

	plainBody := rawBody
	if strings.EqualFold(strings.TrimSpace(resp.Header.Get("Content-Encoding")), "gzip") {
		gz, gzErr := gzip.NewReader(bytes.NewReader(rawBody))
		if gzErr != nil {
			resp.Body = io.NopCloser(bytes.NewReader(rawBody))
			return nil
		}
		decompressed, decErr := io.ReadAll(io.LimitReader(gz, maxManifestBytes+1))
		_ = gz.Close()
		if decErr != nil || len(decompressed) > maxManifestBytes {
			resp.Body = io.NopCloser(bytes.NewReader(rawBody))
			return nil
		}
		plainBody = decompressed
	}

	rewritten, changed := rewriteManifestPublicPath(plainBody, resp.Request.URL.Path)
	if !changed {
		resp.Body = io.NopCloser(bytes.NewReader(rawBody))
		return nil
	}

	resp.Body = io.NopCloser(bytes.NewReader(rewritten))
	resp.ContentLength = int64(len(rewritten))
	resp.Header.Set("Content-Length", strconv.Itoa(len(rewritten)))
	resp.Header.Del("Content-Encoding")
	return nil
}

func rewriteManifestPublicPath(body []byte, reqPath string) ([]byte, bool) {
	var manifest map[string]any
	if err := json.Unmarshal(body, &manifest); err != nil {
		return nil, false
	}

	metaData, ok := manifest["metaData"].(map[string]any)
	if !ok {
		return nil, false
	}

	if _, hasPublicPath := metaData["publicPath"]; hasPublicPath {
		return nil, false
	}

	rawGetPublicPath, hasGetPublicPath := metaData["getPublicPath"]
	if !hasGetPublicPath {
		return nil, false
	}

	publicPath := ""
	if getPublicPathStr, ok := rawGetPublicPath.(string); ok {
		if match := pluginPublicPathPattern.FindString(getPublicPathStr); match != "" {
			if !strings.HasSuffix(match, "/") {
				match += "/"
			}
			publicPath = match
		}
	}
	if publicPath == "" {
		dir := path.Dir(reqPath)
		if !strings.HasSuffix(dir, "/") {
			dir += "/"
		}
		if strings.HasPrefix(dir, "/plugins/") {
			publicPath = dir
		}
	}
	if publicPath == "" {
		return nil, false
	}

	metaData["publicPath"] = publicPath
	delete(metaData, "getPublicPath")

	out, err := json.Marshal(manifest)
	if err != nil {
		return nil, false
	}
	return out, true
}

func firstCommaToken(val string) string {
	trimmed := strings.TrimSpace(val)
	if idx := strings.IndexByte(trimmed, ','); idx >= 0 {
		trimmed = strings.TrimSpace(trimmed[:idx])
	}
	return trimmed
}

func isHTTPSRequest(r *http.Request) bool {
	if r == nil {
		return false
	}
	return r.TLS != nil || strings.EqualFold(firstCommaToken(r.Header.Get("X-Forwarded-Proto")), "https")
}

func isMutatingMethod(method string) bool {
	switch strings.ToUpper(strings.TrimSpace(method)) {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

func (s *Server) validateCSRFCandidate(r *http.Request) bool {
	if origin := strings.TrimSpace(r.Header.Get("Origin")); origin != "" {
		return s.isAllowedOrigin(r, origin)
	}
	if referer := strings.TrimSpace(r.Header.Get("Referer")); referer != "" {
		return s.isAllowedOrigin(r, referer)
	}
	return true
}

func (s *Server) isAllowedOrigin(r *http.Request, rawHeader string) bool {
	u, err := url.Parse(rawHeader)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(strings.TrimSpace(u.Scheme))
	host := strings.ToLower(strings.TrimSpace(u.Host))
	if (scheme != "http" && scheme != "https") || host == "" {
		return false
	}
	cand := scheme + "://" + host
	if _, ok := s.allowedOrigins[cand]; ok {
		return true
	}

	trusted := s.trustedProxy == nil || s.trustedProxy.IsTrusted(r.RemoteAddr)
	reqScheme := "http"
	if r.TLS != nil || (trusted && strings.EqualFold(firstCommaToken(r.Header.Get("X-Forwarded-Proto")), "https")) {
		reqScheme = "https"
	}
	if scheme != reqScheme {
		return false
	}
	if reqHost := strings.ToLower(strings.TrimSpace(r.Host)); reqHost != "" && host == reqHost {
		return true
	}
	if trusted {
		if xfHost := strings.ToLower(firstCommaToken(r.Header.Get("X-Forwarded-Host"))); xfHost != "" && host == xfHost {
			return true
		}
	}
	return false
}

func (s *Server) emitShareAudit(r *http.Request, auditType, actor string, status int, shareID, detail string) {
	if s.auditLogger == nil {
		return
	}
	uri := ""
	method := ""
	remoteAddr := ""
	xff := ""
	ua := ""
	if r != nil {
		uri = r.URL.RequestURI()
		method = r.Method
		remoteAddr = audit.ExtractRemoteIP(r.RemoteAddr)
		xff = r.Header.Get("X-Forwarded-For")
		ua = r.Header.Get("User-Agent")
	}
	s.auditLogger.Log(audit.Record{
		AuditType:     auditType,
		Actor:         actor,
		Method:        method,
		URI:           uri,
		Status:        status,
		RemoteAddr:    remoteAddr,
		XForwardedFor: xff,
		UserAgent:     ua,
		ShareID:       shareID,
		Detail:        detail,
	})
}

func isAllowedShareProxyDatasource(rawPath string, share *shares.ShareRecord) bool {
	if share == nil {
		return false
	}
	var dsName string
	switch {
	case strings.HasPrefix(rawPath, "/proxy/globaldatasources/"):
		rest := strings.TrimPrefix(rawPath, "/proxy/globaldatasources/")
		idx := strings.IndexByte(rest, '/')
		if idx <= 0 {
			return false
		}
		dsName = rest[:idx]
	case strings.HasPrefix(rawPath, "/proxy/projects/"):
		rest := strings.TrimPrefix(rawPath, "/proxy/projects/")
		projEnd := strings.IndexByte(rest, '/')
		if projEnd <= 0 {
			return false
		}
		proj := rest[:projEnd]
		if decoded, err := url.PathUnescape(proj); err == nil {
			proj = decoded
		}
		if proj != share.Project {
			return false
		}
		afterProj := rest[projEnd+1:]
		if !strings.HasPrefix(afterProj, "datasources/") {
			return false
		}
		afterDS := strings.TrimPrefix(afterProj, "datasources/")
		dsEnd := strings.IndexByte(afterDS, '/')
		if dsEnd <= 0 {
			return false
		}
		dsName = afterDS[:dsEnd]
	default:
		return false
	}

	if decoded, err := url.PathUnescape(dsName); err == nil {
		dsName = decoded
	}
	if len(share.AllowedDatasources) == 0 {
		return true
	}
	for _, allowed := range share.AllowedDatasources {
		if allowed == dsName {
			return true
		}
	}
	return false
}
