package proxy

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"observability/bff/internal/perses"
	"observability/bff/internal/promql"
	"observability/bff/internal/workspace"
)

const (
	DefaultKeepaliveInterval = 15 * time.Second
	maxRequestBodyBytes      = 4 << 20  // 4 MiB for form-encoded query bodies
	maxInspectResponseBytes  = 32 << 20 // 32 MiB cap for rules/alerts/trace verification
)

var (
	proxyPrefixRe         = regexp.MustCompile(`^/proxy/(?:globaldatasources/[^/]+|projects/[^/]+/datasources/[^/]+)(/.*)$`)
	promLabelValuesRe     = regexp.MustCompile(`^/api/v1/label/[^/]+/values$`)
	jaegerServiceOpsRe    = regexp.MustCompile(`^/api/services/[^/]+/operations$`)
	jaegerTraceByIDRe     = regexp.MustCompile(`^/api/traces/[^/]+$`)
	jaegerV3TraceByIDRe   = regexp.MustCompile(`^/api/v3/traces/[^/]+$`)
	tempoTagValuesRe      = regexp.MustCompile(`^/api/(?:v2/)?search/tag/[^/]+/values$`)
	numericLiteralRe      = regexp.MustCompile(`^-?\d+(\.\d+)?$`)
)

var forbiddenClientScopeKeys = map[string]struct{}{
	"extra_filters":          {},
	"extra_filters[]":        {},
	"extra_stream_filters":   {},
	"extra_stream_filters[]": {},
	"extra_label":            {},
	"extra_label[]":          {},
}

var traceNamespaceAttrKeys = map[string]struct{}{
	"k8s.namespace.name":        {},
	"namespace":                 {},
	"kubernetes.namespace_name": {},
	"kubernetes.pod_namespace":  {},
}

// RewriteResult holds the rewritten target URI and optional form body for a scoped proxy request.
type RewriteResult struct {
	Path         string
	RawQuery     string
	Body         []byte
	BodyModified bool
	Kind         EndpointKind
}

// EndpointKind classifies the matched /proxy/* subpath for request/response handling.
type EndpointKind int

const (
	KindUnknown EndpointKind = iota
	KindMetrics
	KindMetricsRules
	KindMetricsAlerts
	KindLogs
	KindLogsTail
	KindTraceSearch
	KindTraceByID
	KindTraceServices
	KindTraceOperations
)

// Options configures the /proxy/* Handler.
type Options struct {
	UpstreamURL       *url.URL
	PersesClient      *perses.Client
	HTTPClient        *http.Client
	StreamHTTPClient  *http.Client
	KeepaliveInterval time.Duration
}

// Handler executes scoped and unscoped /proxy/* requests against Perses upstream.
type Handler struct {
	upstreamURL       *url.URL
	persesClient      *perses.Client
	httpClient        *http.Client
	streamClient      *http.Client
	keepaliveInterval time.Duration
}

// NewHandler creates a /proxy/* Handler with dedicated regular and streaming HTTP clients.
func NewHandler(opts Options) *Handler {
	hc := opts.HTTPClient
	if hc == nil {
		hc = &http.Client{
			Timeout: 120 * time.Second,
			Transport: &http.Transport{
				DialContext: (&net.Dialer{
					Timeout:   10 * time.Second,
					KeepAlive: 30 * time.Second,
				}).DialContext,
				MaxIdleConns:          100,
				IdleConnTimeout:       90 * time.Second,
				TLSHandshakeTimeout:   10 * time.Second,
				ExpectContinueTimeout: 1 * time.Second,
			},
		}
	}
	sc := opts.StreamHTTPClient
	if sc == nil {
		sc = &http.Client{
			Timeout: 0, // Must be 0 for long-lived SSE live tail streams
			Transport: &http.Transport{
				DialContext: (&net.Dialer{
					Timeout:   10 * time.Second,
					KeepAlive: 30 * time.Second,
				}).DialContext,
				DisableCompression:    true,
				MaxIdleConns:          100,
				IdleConnTimeout:       90 * time.Second,
				TLSHandshakeTimeout:   10 * time.Second,
				ResponseHeaderTimeout: 30 * time.Second,
			},
		}
	}
	ka := opts.KeepaliveInterval
	if ka <= 0 {
		ka = DefaultKeepaliveInterval
	}
	return &Handler{
		upstreamURL:       opts.UpstreamURL,
		persesClient:      opts.PersesClient,
		httpClient:        hc,
		streamClient:      sc,
		keepaliveInterval: ka,
	}
}

// ClassifyTenantProxyPath checks default-deny allowlist and returns (kind, subpath, allowed).
func ClassifyTenantProxyPath(rawPath string) (EndpointKind, string, bool) {
	if rawPath == "" {
		return KindUnknown, "", false
	}
	lower := strings.ToLower(rawPath)
	if strings.Contains(rawPath, "..") ||
		strings.Contains(lower, "%2e") ||
		strings.Contains(rawPath, "\\") ||
		strings.Contains(rawPath, "//") ||
		strings.Contains(rawPath, ";") ||
		strings.ContainsRune(rawPath, 0) {
		return KindUnknown, "", false
	}

	m := proxyPrefixRe.FindStringSubmatch(rawPath)
	if len(m) != 2 {
		return KindUnknown, "", false
	}
	sub := m[1]

	// Metrics
	switch sub {
	case "/api/v1/query", "/api/v1/query_range", "/api/v1/series", "/api/v1/labels", "/api/v1/metadata", "/api/v1/status/buildinfo":
		return KindMetrics, sub, true
	case "/api/v1/rules":
		return KindMetricsRules, sub, true
	case "/api/v1/alerts":
		return KindMetricsAlerts, sub, true
	}
	if promLabelValuesRe.MatchString(sub) {
		return KindMetrics, sub, true
	}

	// Logs
	switch sub {
	case "/select/logsql/query",
		"/select/logsql/hits",
		"/select/logsql/stats_query",
		"/select/logsql/stats_query_range",
		"/select/logsql/field_names",
		"/select/logsql/field_values",
		"/select/logsql/streams",
		"/select/logsql/stream_ids":
		return KindLogs, sub, true
	case "/select/logsql/tail":
		return KindLogsTail, sub, true
	}

	// Traces
	switch sub {
	case "/api/services", "/api/v3/services":
		return KindTraceServices, sub, true
	case "/api/v3/operations":
		return KindTraceOperations, sub, true
	case "/api/traces", "/api/v3/traces", "/api/search":
		return KindTraceSearch, sub, true
	}
	if jaegerServiceOpsRe.MatchString(sub) {
		return KindTraceOperations, sub, true
	}
	if jaegerTraceByIDRe.MatchString(sub) || jaegerV3TraceByIDRe.MatchString(sub) {
		return KindTraceByID, sub, true
	}
	if tempoTagValuesRe.MatchString(sub) {
		return KindTraceSearch, sub, true
	}

	return KindUnknown, "", false
}

// IsAllowedTenantProxyPath reports whether rawPath is permitted for namespace-scoped tenants.
func IsAllowedTenantProxyPath(rawPath string) bool {
	_, _, ok := ClassifyTenantProxyPath(rawPath)
	return ok
}

// IntersectRequestedNamespaces intersects optional X-Perses-Workspace-Namespace header values
// with server-resolved allowedNamespaces. It NEVER widens access.
// Returns (effectiveNamespaces, true) or (nil, false) if the requested header has no overlap.
func IntersectRequestedNamespaces(allowed []string, headerVal string) ([]string, bool) {
	trimmedHeader := strings.TrimSpace(headerVal)
	if trimmedHeader == "" {
		return allowed, true
	}

	allowedSet := make(map[string]struct{}, len(allowed))
	for _, ns := range allowed {
		n := strings.TrimSpace(ns)
		if n != "" && n != workspace.NoWorkspaceSentinel {
			allowedSet[n] = struct{}{}
		}
	}

	seen := make(map[string]struct{})
	out := make([]string, 0)
	for _, part := range strings.Split(trimmedHeader, ",") {
		reqNS := strings.TrimSpace(part)
		if reqNS == "" {
			continue
		}
		if _, ok := allowedSet[reqNS]; ok {
			if _, dup := seen[reqNS]; !dup {
				seen[reqNS] = struct{}{}
				out = append(out, reqNS)
			}
		}
	}

	if len(out) == 0 {
		return nil, false
	}
	return out, true
}

// StripClientScopeParams removes all forbidden client-supplied scope override keys (case-insensitive).
func StripClientScopeParams(vals url.Values) bool {
	removed := false
	for k := range vals {
		if _, forbidden := forbiddenClientScopeKeys[strings.ToLower(strings.TrimSpace(k))]; forbidden {
			vals.Del(k)
			removed = true
		}
	}
	return removed
}

type HTTPError struct {
	Status  int
	Message string
}

func (e *HTTPError) Error() string {
	return e.Message
}

// RewriteScopedRequest validates and rewrites a /proxy/* request for the given allowedNamespaces.
func RewriteScopedRequest(rawPath, rawQuery, method, contentType string, body []byte, allowedNamespaces []string) (*RewriteResult, error) {
	kind, sub, allowed := ClassifyTenantProxyPath(rawPath)
	if !allowed {
		return nil, &HTTPError{Status: http.StatusForbidden, Message: "Forbidden: proxy path not allowed"}
	}

	if method != http.MethodGet && method != http.MethodPost {
		return nil, &HTTPError{Status: http.StatusForbidden, Message: "Forbidden: HTTP method not allowed"}
	}
	if kind == KindTraceByID && method != http.MethodGet {
		return nil, &HTTPError{Status: http.StatusForbidden, Message: "Forbidden: trace lookup requires GET"}
	}

	if method == http.MethodPost && len(body) > 0 {
		ctLower := strings.ToLower(strings.TrimSpace(contentType))
		if !strings.HasPrefix(ctLower, "application/x-www-form-urlencoded") {
			return nil, &HTTPError{Status: http.StatusForbidden, Message: "Forbidden: POST body must be application/x-www-form-urlencoded"}
		}
	}

	params, err := url.ParseQuery(rawQuery)
	if err != nil {
		return nil, &HTTPError{Status: http.StatusBadRequest, Message: "Bad Request: invalid query string"}
	}
	StripClientScopeParams(params)

	var bodyParams url.Values
	bodyModified := false
	if method == http.MethodPost && len(body) > 0 {
		bodyParams, err = url.ParseQuery(string(body))
		if err != nil {
			return nil, &HTTPError{Status: http.StatusBadRequest, Message: "Bad Request: invalid form body"}
		}
		if StripClientScopeParams(bodyParams) {
			bodyModified = true
		}
	}

	nsList := normalizeNamespaceList(allowedNamespaces)

	switch kind {
	case KindLogs, KindLogsTail:
		vlNsExpr := BuildLogsQLNamespaceFilterExpr(nsList)
		params.Set("extra_filters", vlNsExpr)

		hasBodyQuery := bodyParams != nil && bodyParams.Has("query")
		if params.Has("query") {
			params.Set("query", InjectLogsQLNamespaceFilter(params.Get("query"), nsList))
		} else if !hasBodyQuery {
			params.Set("query", InjectLogsQLNamespaceFilter("*", nsList))
		}
		if hasBodyQuery {
			bodyParams.Set("query", InjectLogsQLNamespaceFilter(bodyParams.Get("query"), nsList))
			bodyModified = true
		}

	case KindMetrics, KindMetricsRules, KindMetricsAlerts:
		promMatcherStr, err := promql.NamespaceMatcherString(nsList)
		if err != nil {
			return nil, &HTTPError{Status: http.StatusInternalServerError, Message: "Internal error building namespace matcher"}
		}
		params.Set("extra_filters[]", "{"+promMatcherStr+"}")

		if params.Has("query") {
			scoped, err := promql.ScopeQuery(params.Get("query"), nsList)
			if err != nil {
				return nil, &HTTPError{Status: http.StatusBadRequest, Message: "Bad Request: " + err.Error()}
			}
			params.Set("query", scoped)
		}

		isLabelOrSeries := sub == "/api/v1/series" || sub == "/api/v1/labels" || promLabelValuesRe.MatchString(sub)
		if params.Has("match[]") {
			existing := params["match[]"]
			rewritten := make([]string, len(existing))
			for i, sel := range existing {
				scopedSel, err := promql.ScopeMatchSelector(sel, nsList)
				if err != nil {
					return nil, &HTTPError{Status: http.StatusBadRequest, Message: "Bad Request: " + err.Error()}
				}
				rewritten[i] = scopedSel
			}
			params["match[]"] = rewritten
		} else if isLabelOrSeries && (bodyParams == nil || !bodyParams.Has("match[]")) {
			params.Set("match[]", "{"+promMatcherStr+"}")
		}

		if bodyParams != nil {
			if bodyParams.Has("query") {
				scoped, err := promql.ScopeQuery(bodyParams.Get("query"), nsList)
				if err != nil {
					return nil, &HTTPError{Status: http.StatusBadRequest, Message: "Bad Request: " + err.Error()}
				}
				bodyParams.Set("query", scoped)
				bodyModified = true
			}
			if bodyParams.Has("match[]") {
				existing := bodyParams["match[]"]
				rewritten := make([]string, len(existing))
				for i, sel := range existing {
					scopedSel, err := promql.ScopeMatchSelector(sel, nsList)
					if err != nil {
						return nil, &HTTPError{Status: http.StatusBadRequest, Message: "Bad Request: " + err.Error()}
					}
					rewritten[i] = scopedSel
				}
				bodyParams["match[]"] = rewritten
				bodyModified = true
			}
		}

	case KindTraceSearch:
		switch {
		case sub == "/api/traces":
			rewriteJaegerV2Tags(params, nsList)
		case sub == "/api/v3/traces":
			rewriteJaegerV3Attributes(params, nsList)
		case sub == "/api/search":
			if err := rewriteTempoSearch(params, nsList); err != nil {
				return nil, err
			}
		case tempoTagValuesRe.MatchString(sub):
			rawQ := "{}"
			if params.Has("q") {
				rawQ = params.Get("q")
			}
			if !HasBalancedTraceQLSyntax(rawQ) {
				return nil, &HTTPError{Status: http.StatusForbidden, Message: "Forbidden: invalid TraceQL syntax"}
			}
			params.Set("q", InjectTraceQLNamespaceFilter(rawQ, nsList))
		}

	case KindTraceServices:
		existing := params.Get("namespace")
		if len(nsList) == 1 || !containsString(nsList, existing) {
			params.Set("namespace", nsList[0])
		}
	}

	nextBody := body
	if bodyModified && bodyParams != nil {
		nextBody = []byte(bodyParams.Encode())
	}

	return &RewriteResult{
		Path:         rawPath,
		RawQuery:     params.Encode(),
		Body:         nextBody,
		BodyModified: bodyModified,
		Kind:         kind,
	}, nil
}

// ServeScoped enforces all tenant scoping, rewriting, SSE live tailing, and response verification.
func (h *Handler) ServeScoped(w http.ResponseWriter, r *http.Request, allowedNamespaces []string, useServiceAccount bool) {
	rawPath := extractRawPath(r)
	bodyBytes, err := readLimitedBody(r, maxRequestBodyBytes)
	if err != nil {
		http.Error(w, "Request entity too large", http.StatusRequestEntityTooLarge)
		return
	}

	rewritten, err := RewriteScopedRequest(
		rawPath,
		r.URL.RawQuery,
		r.Method,
		r.Header.Get("Content-Type"),
		bodyBytes,
		allowedNamespaces,
	)
	if err != nil {
		var he *HTTPError
		if errors.As(err, &he) {
			http.Error(w, he.Message, he.Status)
			return
		}
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}

	nsList := normalizeNamespaceList(allowedNamespaces)

	// SSE Live Tail streaming path
	if rewritten.Kind == KindLogsTail {
		h.serveLiveTail(w, r, rewritten.Path, rewritten.RawQuery, rewritten.Body, useServiceAccount)
		return
	}

	// Endpoints requiring server-side JSON response filtering/verification
	needsResponseInspect := rewritten.Kind == KindMetricsRules ||
		rewritten.Kind == KindMetricsAlerts ||
		rewritten.Kind == KindTraceByID

	resp, err := h.doUpstreamRequest(r, rewritten.Path, rewritten.RawQuery, rewritten.Body, useServiceAccount, needsResponseInspect)
	if err != nil {
		http.Error(w, "Bad Gateway", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	if !needsResponseInspect {
		copyResponseHeaders(w.Header(), resp.Header)
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
		return
	}

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, maxInspectResponseBytes+1))
	if err != nil {
		http.Error(w, "Bad Gateway", http.StatusBadGateway)
		return
	}
	if len(respBytes) > maxInspectResponseBytes {
		http.Error(w, "Upstream response too large to verify", http.StatusBadGateway)
		return
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		copyResponseHeaders(w.Header(), resp.Header)
		w.WriteHeader(resp.StatusCode)
		_, _ = w.Write(respBytes)
		return
	}

	switch rewritten.Kind {
	case KindMetricsAlerts:
		filtered, fErr := FilterPrometheusAlertsJSON(respBytes, nsList)
		if fErr != nil {
			http.Error(w, "Bad Gateway: invalid alerts payload", http.StatusBadGateway)
			return
		}
		copyFilteredJSONResponse(w, resp.Header, resp.StatusCode, filtered)

	case KindMetricsRules:
		filtered, fErr := FilterPrometheusRulesJSON(respBytes, nsList)
		if fErr != nil {
			http.Error(w, "Bad Gateway: invalid rules payload", http.StatusBadGateway)
			return
		}
		copyFilteredJSONResponse(w, resp.Header, resp.StatusCode, filtered)

	case KindTraceByID:
		if !TraceResponseMatchesNamespaces(respBytes, nsList) {
			http.Error(w, "Forbidden: trace is outside allowed workspace namespaces", http.StatusForbidden)
			return
		}
		copyFilteredJSONResponse(w, resp.Header, resp.StatusCode, respBytes)
	}
}

// ServeUnscoped proxies /proxy/* requests for site admins or when workspace isolation is disabled,
// while still providing unbuffered SSE streaming for /select/logsql/tail.
func (h *Handler) ServeUnscoped(w http.ResponseWriter, r *http.Request) {
	rawPath := extractRawPath(r)
	if strings.HasSuffix(rawPath, "/select/logsql/tail") {
		bodyBytes, err := readLimitedBody(r, maxRequestBodyBytes)
		if err != nil {
			http.Error(w, "Request entity too large", http.StatusRequestEntityTooLarge)
			return
		}
		h.serveLiveTail(w, r, rawPath, r.URL.RawQuery, bodyBytes, false)
		return
	}

	bodyBytes, err := readLimitedBody(r, maxRequestBodyBytes)
	if err != nil {
		http.Error(w, "Request entity too large", http.StatusRequestEntityTooLarge)
		return
	}
	resp, err := h.doUpstreamRequest(r, rawPath, r.URL.RawQuery, bodyBytes, false, false)
	if err != nil {
		http.Error(w, "Bad Gateway", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	copyResponseHeaders(w.Header(), resp.Header)
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

func (h *Handler) serveLiveTail(w http.ResponseWriter, r *http.Request, rawPath, rawQuery string, body []byte, useServiceAccount bool) {
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	targetURL := h.buildTargetURL(rawPath, rawQuery)
	execStream := func(forceRefresh bool) (*http.Response, error) {
		var bodyReader io.Reader
		if len(body) > 0 {
			bodyReader = bytes.NewReader(body)
		}
		upReq, err := http.NewRequestWithContext(ctx, r.Method, targetURL, bodyReader)
		if err != nil {
			return nil, err
		}
		copyRequestHeaders(upReq.Header, r.Header, true)
		upReq.Header.Del("Accept-Encoding")
		if useServiceAccount && h.persesClient != nil {
			if err := h.persesClient.InjectServiceAccountAuth(ctx, upReq, forceRefresh); err != nil {
				return nil, err
			}
		}
		return h.streamClient.Do(upReq)
	}

	resp, err := execStream(false)
	if err != nil {
		http.Error(w, "Bad Gateway", http.StatusBadGateway)
		return
	}
	if resp.StatusCode == http.StatusUnauthorized && useServiceAccount && h.persesClient != nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
		resp, err = execStream(true)
		if err != nil {
			http.Error(w, "Bad Gateway", http.StatusBadGateway)
			return
		}
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		copyResponseHeaders(w.Header(), resp.Header)
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
		return
	}

	flusher, _ := w.(http.Flusher)
	wantsSSE := strings.Contains(strings.ToLower(r.Header.Get("Accept")), "text/event-stream")

	if !wantsSSE {
		copyResponseHeaders(w.Header(), resp.Header)
		w.Header().Set("X-Accel-Buffering", "no")
		w.WriteHeader(resp.StatusCode)
		if flusher != nil {
			flusher.Flush()
		}
		buf := make([]byte, 4096)
		for {
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				if _, wErr := w.Write(buf[:n]); wErr != nil {
					cancel()
					return
				}
				if flusher != nil {
					flusher.Flush()
				}
			}
			if readErr != nil {
				return
			}
		}
	}

	// SSE mode: wrap VictoriaLogs NDJSON lines as `data: <line>\n\n` with `: keepalive\n\n` ticks.
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	if flusher != nil {
		flusher.Flush()
	}

	type readResult struct {
		line string
		err  error
	}
	lineCh := make(chan readResult, 16)

	go func() {
		defer close(lineCh)
		reader := bufio.NewReaderSize(resp.Body, 64*1024)
		for {
			line, readErr := reader.ReadString('\n')
			if line != "" {
				trimmed := strings.TrimRight(line, "\r\n")
				if trimmed != "" {
					select {
					case lineCh <- readResult{line: trimmed}:
					case <-ctx.Done():
						return
					}
				}
			}
			if readErr != nil {
				select {
				case lineCh <- readResult{err: readErr}:
				case <-ctx.Done():
				}
				return
			}
		}
	}()

	ticker := time.NewTicker(h.keepaliveInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			_ = resp.Body.Close()
			return
		case <-ticker.C:
			if _, wErr := io.WriteString(w, ": keepalive\n\n"); wErr != nil {
				cancel()
				_ = resp.Body.Close()
				return
			}
			if flusher != nil {
				flusher.Flush()
			}
		case res, ok := <-lineCh:
			if !ok {
				return
			}
			if res.line != "" {
				if _, wErr := io.WriteString(w, "data: "+res.line+"\n\n"); wErr != nil {
					cancel()
					_ = resp.Body.Close()
					return
				}
				if flusher != nil {
					flusher.Flush()
				}
			}
			if res.err != nil {
				return
			}
		}
	}
}

func (h *Handler) doUpstreamRequest(r *http.Request, rawPath, rawQuery string, body []byte, useServiceAccount, stripAcceptEncoding bool) (*http.Response, error) {
	targetURL := h.buildTargetURL(rawPath, rawQuery)

	execOnce := func(forceRefresh bool) (*http.Response, error) {
		var bodyReader io.Reader
		if len(body) > 0 {
			bodyReader = bytes.NewReader(body)
		}
		upReq, err := http.NewRequestWithContext(r.Context(), r.Method, targetURL, bodyReader)
		if err != nil {
			return nil, err
		}
		copyRequestHeaders(upReq.Header, r.Header, stripAcceptEncoding)
		if len(body) > 0 {
			upReq.ContentLength = int64(len(body))
			upReq.Header.Set("Content-Length", fmt.Sprintf("%d", len(body)))
		}
		if useServiceAccount && h.persesClient != nil {
			if err := h.persesClient.InjectServiceAccountAuth(r.Context(), upReq, forceRefresh); err != nil {
				return nil, err
			}
		}
		return h.httpClient.Do(upReq)
	}

	resp, err := execOnce(false)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusUnauthorized && useServiceAccount && h.persesClient != nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
		return execOnce(true)
	}
	return resp, nil
}

func (h *Handler) buildTargetURL(rawPath, rawQuery string) string {
	base := strings.TrimRight(h.upstreamURL.String(), "/")
	if rawQuery != "" {
		return base + rawPath + "?" + rawQuery
	}
	return base + rawPath
}

func extractRawPath(r *http.Request) string {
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

func readLimitedBody(r *http.Request, limit int64) ([]byte, error) {
	if r.Body == nil || r.Method == http.MethodGet || r.Method == http.MethodHead {
		return nil, nil
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("body exceeds limit")
	}
	return data, nil
}

var hopByHopHeaders = map[string]struct{}{
	"Connection":          {},
	"Keep-Alive":          {},
	"Proxy-Authenticate":  {},
	"Proxy-Authorization": {},
	"Te":                  {},
	"Trailer":             {},
	"Transfer-Encoding":   {},
	"Upgrade":             {},
}

func copyRequestHeaders(dst, src http.Header, stripAcceptEncoding bool) {
	for k, vals := range src {
		ck := http.CanonicalHeaderKey(k)
		if _, hop := hopByHopHeaders[ck]; hop {
			continue
		}
		if ck == "Host" || ck == "Content-Length" || ck == "X-Perses-Share-Token" || ck == "X-Perses-Workspace-Namespace" {
			continue
		}
		if stripAcceptEncoding && ck == "Accept-Encoding" {
			continue
		}
		for _, v := range vals {
			dst.Add(k, v)
		}
	}
}

func copyResponseHeaders(dst, src http.Header) {
	for k, vals := range src {
		ck := http.CanonicalHeaderKey(k)
		if _, hop := hopByHopHeaders[ck]; hop {
			continue
		}
		for _, v := range vals {
			dst.Add(k, v)
		}
	}
}

func copyFilteredJSONResponse(w http.ResponseWriter, srcHeader http.Header, status int, body []byte) {
	for k, vals := range srcHeader {
		ck := http.CanonicalHeaderKey(k)
		if _, hop := hopByHopHeaders[ck]; hop {
			continue
		}
		if ck == "Content-Length" || ck == "Content-Encoding" {
			continue
		}
		for _, v := range vals {
			w.Header().Add(k, v)
		}
	}
	if w.Header().Get("Content-Type") == "" {
		w.Header().Set("Content-Type", "application/json")
	}
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func normalizeNamespaceList(namespaces []string) []string {
	seen := make(map[string]struct{}, len(namespaces))
	out := make([]string, 0, len(namespaces))
	for _, ns := range namespaces {
		trimmed := strings.TrimSpace(ns)
		if trimmed == "" {
			continue
		}
		if _, dup := seen[trimmed]; !dup {
			seen[trimmed] = struct{}{}
			out = append(out, trimmed)
		}
	}
	if len(out) == 0 {
		return []string{workspace.NoWorkspaceSentinel}
	}
	return out
}

func containsString(list []string, target string) bool {
	for _, v := range list {
		if v == target {
			return true
		}
	}
	return false
}

// --- VictoriaLogs LogsQL helpers ---

// BuildLogsQLNamespaceFilterExpr builds the 4-field VictoriaLogs namespace filter expression.
func BuildLogsQLNamespaceFilterExpr(namespaces []string) string {
	nsList := normalizeNamespaceList(namespaces)
	escaped := make([]string, len(nsList))
	for i, ns := range nsList {
		escaped[i] = regexp.QuoteMeta(ns)
	}
	pat := "^(" + strings.Join(escaped, "|") + ")$"
	return fmt.Sprintf(
		`(kubernetes.pod_namespace:~"%s" OR kubernetes.namespace_name:~"%s" OR namespace:~"%s" OR objectRef.namespace:~"%s")`,
		pat, pat, pat, pat,
	)
}

// SplitFirstUnquotedPipe splits a LogsQL query at the first unquoted `|`.
func SplitFirstUnquotedPipe(query string) (filterPart, pipePart string) {
	trimmed := strings.TrimSpace(query)
	inSingle := false
	inDouble := false
	escaped := false
	for i := 0; i < len(trimmed); i++ {
		ch := trimmed[i]
		if escaped {
			escaped = false
			continue
		}
		if ch == '\\' {
			escaped = true
			continue
		}
		if ch == '\'' && !inDouble {
			inSingle = !inSingle
			continue
		}
		if ch == '"' && !inSingle {
			inDouble = !inDouble
			continue
		}
		if ch == '|' && !inSingle && !inDouble {
			return strings.TrimSpace(trimmed[:i]), strings.TrimSpace(trimmed[i:])
		}
	}
	return trimmed, ""
}

// InjectLogsQLNamespaceFilter prepends the 4-field namespace clause before any LogsQL pipes.
func InjectLogsQLNamespaceFilter(query string, namespaces []string) string {
	nsFilter := BuildLogsQLNamespaceFilterExpr(namespaces)
	filterPart, pipePart := SplitFirstUnquotedPipe(query)
	scopedFilter := nsFilter
	if filterPart != "" && filterPart != "*" {
		scopedFilter = "(" + filterPart + ") AND " + nsFilter
	}
	if pipePart != "" {
		return scopedFilter + " " + pipePart
	}
	return scopedFilter
}

// --- Prometheus /api/v1/alerts & /api/v1/rules response filtering ---

// FilterPrometheusAlertsJSON filters a Prometheus /api/v1/alerts JSON payload to allowedNamespaces.
func FilterPrometheusAlertsJSON(raw []byte, allowedNamespaces []string) ([]byte, error) {
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, err
	}
	dataRaw, ok := envelope["data"]
	if !ok {
		return raw, nil
	}
	var dataObj map[string]json.RawMessage
	if err := json.Unmarshal(dataRaw, &dataObj); err != nil {
		return nil, err
	}
	alertsRaw, ok := dataObj["alerts"]
	if !ok {
		return raw, nil
	}
	var alerts []json.RawMessage
	if err := json.Unmarshal(alertsRaw, &alerts); err != nil {
		return nil, err
	}

	allowedSet := buildAllowedSet(allowedNamespaces)
	filtered := make([]json.RawMessage, 0, len(alerts))
	for _, aRaw := range alerts {
		var meta struct {
			Labels map[string]string `json:"labels"`
		}
		if err := json.Unmarshal(aRaw, &meta); err != nil {
			continue
		}
		if nsAllowed(meta.Labels["namespace"], allowedSet) {
			filtered = append(filtered, aRaw)
		}
	}

	nextAlerts, err := json.Marshal(filtered)
	if err != nil {
		return nil, err
	}
	dataObj["alerts"] = nextAlerts
	nextData, err := json.Marshal(dataObj)
	if err != nil {
		return nil, err
	}
	envelope["data"] = nextData
	return json.Marshal(envelope)
}

// FilterPrometheusRulesJSON filters a Prometheus /api/v1/rules JSON payload to allowedNamespaces.
func FilterPrometheusRulesJSON(raw []byte, allowedNamespaces []string) ([]byte, error) {
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(raw, &envelope); err != nil {
		return nil, err
	}
	dataRaw, ok := envelope["data"]
	if !ok {
		return raw, nil
	}
	var dataObj map[string]json.RawMessage
	if err := json.Unmarshal(dataRaw, &dataObj); err != nil {
		return nil, err
	}
	groupsRaw, ok := dataObj["groups"]
	if !ok {
		return raw, nil
	}
	var groups []map[string]json.RawMessage
	if err := json.Unmarshal(groupsRaw, &groups); err != nil {
		return nil, err
	}

	allowedSet := buildAllowedSet(allowedNamespaces)
	filteredGroups := make([]map[string]json.RawMessage, 0, len(groups))

	for _, grp := range groups {
		rulesRaw, hasRules := grp["rules"]
		if !hasRules {
			continue
		}
		var rules []map[string]json.RawMessage
		if err := json.Unmarshal(rulesRaw, &rules); err != nil {
			continue
		}
		keptRules := make([]map[string]json.RawMessage, 0, len(rules))
		for _, rule := range rules {
			var labels map[string]string
			if lRaw, ok := rule["labels"]; ok {
				_ = json.Unmarshal(lRaw, &labels)
			}
			ruleNSAllowed := nsAllowed(labels["namespace"], allowedSet)

			keptAlerts := make([]json.RawMessage, 0)
			if aRaw, ok := rule["alerts"]; ok {
				var ruleAlerts []json.RawMessage
				if err := json.Unmarshal(aRaw, &ruleAlerts); err == nil {
					for _, alertEntry := range ruleAlerts {
						var am struct {
							Labels map[string]string `json:"labels"`
						}
						if err := json.Unmarshal(alertEntry, &am); err == nil && nsAllowed(am.Labels["namespace"], allowedSet) {
							keptAlerts = append(keptAlerts, alertEntry)
						}
					}
				}
			}

			if ruleNSAllowed || len(keptAlerts) > 0 {
				if _, hasAlerts := rule["alerts"]; hasAlerts {
					encodedAlerts, err := json.Marshal(keptAlerts)
					if err != nil {
						return nil, err
					}
					rule["alerts"] = encodedAlerts
				}
				keptRules = append(keptRules, rule)
			}
		}

		if len(keptRules) > 0 {
			encodedRules, err := json.Marshal(keptRules)
			if err != nil {
				return nil, err
			}
			grp["rules"] = encodedRules
			filteredGroups = append(filteredGroups, grp)
		}
	}

	nextGroups, err := json.Marshal(filteredGroups)
	if err != nil {
		return nil, err
	}
	dataObj["groups"] = nextGroups
	nextData, err := json.Marshal(dataObj)
	if err != nil {
		return nil, err
	}
	envelope["data"] = nextData
	return json.Marshal(envelope)
}

func buildAllowedSet(namespaces []string) map[string]struct{} {
	set := make(map[string]struct{}, len(namespaces))
	for _, ns := range namespaces {
		trimmed := strings.TrimSpace(ns)
		if trimmed != "" && trimmed != workspace.NoWorkspaceSentinel {
			set[trimmed] = struct{}{}
		}
	}
	return set
}

func nsAllowed(ns string, allowedSet map[string]struct{}) bool {
	if ns == "" || len(allowedSet) == 0 {
		return false
	}
	_, ok := allowedSet[ns]
	return ok
}

// --- Trace Query Rewriting (Jaeger v2, Jaeger v3, Tempo TraceQL) ---

func rewriteJaegerV2Tags(params url.Values, nsList []string) {
	tagMap := make(map[string]any)
	if raw := params.Get("tags"); raw != "" {
		var parsed map[string]any
		if err := json.Unmarshal([]byte(raw), &parsed); err == nil && parsed != nil {
			tagMap = parsed
		}
	}
	existing, _ := tagMap["k8s.namespace.name"].(string)
	if len(nsList) == 1 || !containsString(nsList, existing) {
		tagMap["k8s.namespace.name"] = nsList[0]
	}
	encoded, _ := json.Marshal(tagMap)
	params.Set("tags", string(encoded))
}

func rewriteJaegerV3Attributes(params url.Values, nsList []string) {
	const key = "query.attributes[k8s.namespace.name]"
	existing := params.Get(key)
	if len(nsList) == 1 || !containsString(nsList, existing) {
		params.Set(key, nsList[0])
	}
}

func escapeTempoString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	return s
}

func buildTempoNamespaceTraceQLMatcher(nsList []string) string {
	if len(nsList) == 1 {
		return fmt.Sprintf(`k8s.namespace.name="%s"`, escapeTempoString(nsList[0]))
	}
	escaped := make([]string, len(nsList))
	for i, ns := range nsList {
		escaped[i] = regexp.QuoteMeta(ns)
	}
	return fmt.Sprintf(`k8s.namespace.name=~"^(%s)$"`, strings.Join(escaped, "|"))
}

type tempoTagEntry struct {
	raw       string
	key       string
	value     string
	wasQuoted bool
}

func parseTempoTags(rawTags string) []tempoTagEntry {
	trimmed := strings.TrimSpace(rawTags)
	if trimmed == "" {
		return nil
	}
	var tokens []string
	var cur strings.Builder
	var quote byte
	escaped := false

	for i := 0; i < len(trimmed); i++ {
		ch := trimmed[i]
		if escaped {
			cur.WriteByte(ch)
			escaped = false
			continue
		}
		if ch == '\\' {
			cur.WriteByte(ch)
			escaped = true
			continue
		}
		if quote != 0 {
			cur.WriteByte(ch)
			if ch == quote {
				quote = 0
			}
			continue
		}
		if ch == '"' || ch == '\'' {
			quote = ch
			cur.WriteByte(ch)
			continue
		}
		if ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' {
			if cur.Len() > 0 {
				tokens = append(tokens, cur.String())
				cur.Reset()
			}
			continue
		}
		cur.WriteByte(ch)
	}
	if cur.Len() > 0 {
		tokens = append(tokens, cur.String())
	}

	out := make([]tempoTagEntry, 0, len(tokens))
	for _, tok := range tokens {
		eqIdx := strings.IndexByte(tok, '=')
		if eqIdx <= 0 {
			out = append(out, tempoTagEntry{raw: tok})
			continue
		}
		key := strings.TrimSpace(tok[:eqIdx])
		rawVal := strings.TrimSpace(tok[eqIdx+1:])
		wasQuoted := false
		val := rawVal
		if len(rawVal) >= 2 && ((rawVal[0] == '"' && rawVal[len(rawVal)-1] == '"') || (rawVal[0] == '\'' && rawVal[len(rawVal)-1] == '\'')) {
			wasQuoted = true
			val = unescapeQuoted(rawVal[1 : len(rawVal)-1])
		}
		out = append(out, tempoTagEntry{raw: tok, key: key, value: val, wasQuoted: wasQuoted})
	}
	return out
}

func unescapeQuoted(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			i++
			b.WriteByte(s[i])
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func tempoTagsToTraceQLTerms(entries []tempoTagEntry) []string {
	terms := make([]string, 0, len(entries))
	for _, e := range entries {
		if e.key == "" {
			continue
		}
		if e.wasQuoted {
			terms = append(terms, fmt.Sprintf(`%s="%s"`, e.key, escapeTempoString(e.value)))
		} else if e.value == "true" || e.value == "false" || numericLiteralRe.MatchString(e.value) {
			terms = append(terms, fmt.Sprintf(`%s=%s`, e.key, e.value))
		} else {
			terms = append(terms, fmt.Sprintf(`%s="%s"`, e.key, escapeTempoString(e.value)))
		}
	}
	return terms
}

func rewriteTempoSearch(params url.Values, nsList []string) error {
	if params.Has("q") {
		rawQ := params.Get("q")
		if !HasBalancedTraceQLSyntax(rawQ) {
			return &HTTPError{Status: http.StatusForbidden, Message: "Forbidden: invalid TraceQL syntax"}
		}
		params.Set("q", InjectTraceQLNamespaceFilter(rawQ, nsList))
		params.Del("tags")
		return nil
	}

	existingTags := strings.TrimSpace(strings.Join(params["tags"], " "))
	entries := parseTempoTags(existingTags)
	var nsValues []string
	var otherEntries []tempoTagEntry
	for _, e := range entries {
		if e.key == "k8s.namespace.name" {
			nsValues = append(nsValues, e.value)
		} else {
			otherEntries = append(otherEntries, e)
		}
	}

	allAllowed := len(nsValues) > 0
	for _, v := range nsValues {
		if !containsString(nsList, v) {
			allAllowed = false
			break
		}
	}

	if allAllowed {
		params.Set("tags", existingTags)
		return nil
	}
	if len(nsList) == 1 {
		terms := make([]string, 0, len(otherEntries)+1)
		for _, o := range otherEntries {
			if o.raw != "" {
				terms = append(terms, o.raw)
			}
		}
		terms = append(terms, fmt.Sprintf(`k8s.namespace.name="%s"`, escapeTempoString(nsList[0])))
		params.Set("tags", strings.Join(terms, " "))
		return nil
	}

	terms := tempoTagsToTraceQLTerms(otherEntries)
	terms = append(terms, buildTempoNamespaceTraceQLMatcher(nsList))
	params.Set("q", "{"+strings.Join(terms, " && ")+"}")
	params.Del("tags")
	return nil
}

func readBalancedQuoted(s string, start int) (end int, closed bool) {
	quote := s[start]
	i := start + 1
	for i < len(s) {
		if s[i] == '\\' && quote != '`' {
			i += 2
			continue
		}
		if s[i] == quote {
			return i + 1, true
		}
		i++
	}
	return len(s), false
}

// HasBalancedTraceQLSyntax rejects unbalanced parentheses, braces, or strings (preventing paren breakouts).
func HasBalancedTraceQLSyntax(rawQ string) bool {
	parenDepth := 0
	braceDepth := 0
	blockParenDepth := 0

	for i := 0; i < len(rawQ); {
		ch := rawQ[i]
		if ch == '"' || ch == '\'' || ch == '`' {
			qEnd, closed := readBalancedQuoted(rawQ, i)
			if !closed {
				return false
			}
			i = qEnd
			continue
		}
		switch ch {
		case '{':
			if braceDepth == 0 {
				blockParenDepth = 0
			}
			braceDepth++
		case '}':
			braceDepth--
			if braceDepth < 0 {
				return false
			}
			if braceDepth == 0 && blockParenDepth != 0 {
				return false
			}
		case '(':
			parenDepth++
			if braceDepth > 0 {
				blockParenDepth++
			}
		case ')':
			parenDepth--
			if parenDepth < 0 {
				return false
			}
			if braceDepth > 0 {
				blockParenDepth--
				if blockParenDepth < 0 {
					return false
				}
			}
		}
		i++
	}
	return parenDepth == 0 && braceDepth == 0
}

func hasUnquotedOrOrNegation(inner string) bool {
	var quote byte
	for i := 0; i < len(inner); i++ {
		ch := inner[i]
		if quote != 0 {
			if ch == '\\' && quote != '`' {
				i++
				continue
			}
			if ch == quote {
				quote = 0
			}
			continue
		}
		if ch == '"' || ch == '\'' || ch == '`' {
			quote = ch
			continue
		}
		if ch == '|' && i+1 < len(inner) && inner[i+1] == '|' {
			return true
		}
		if ch == '!' && (i+1 >= len(inner) || (inner[i+1] != '=' && inner[i+1] != '~')) {
			return true
		}
	}
	return false
}

func hasExactTraceMatcher(inner, matcher string) bool {
	var quote byte
	for i := 0; i < len(inner); i++ {
		ch := inner[i]
		if quote != 0 {
			if ch == '\\' && quote != '`' {
				i++
				continue
			}
			if ch == quote {
				quote = 0
			}
			continue
		}
		if ch == '"' || ch == '\'' || ch == '`' {
			quote = ch
			continue
		}
		if strings.HasPrefix(inner[i:], matcher) {
			prevOk := i == 0 || strings.ContainsRune(" \t\r\n,{(", rune(inner[i-1]))
			nextIdx := i + len(matcher)
			nextOk := nextIdx == len(inner) || strings.ContainsRune(" \t\r\n,})", rune(inner[nextIdx]))
			if prevOk && nextOk {
				return true
			}
		}
	}
	return false
}

func isTraceQLBlockAlreadyScoped(inner string, nsList []string, exactMatcher string) bool {
	if hasUnquotedOrOrNegation(inner) {
		return false
	}
	if hasExactTraceMatcher(inner, exactMatcher) {
		return true
	}

	const targetAttr = "k8s.namespace.name"
	var quote byte
	foundAllowedEq := false

	for i := 0; i < len(inner); {
		ch := inner[i]
		if quote != 0 {
			if ch == '\\' && quote != '`' {
				i += 2
				continue
			}
			if ch == quote {
				quote = 0
			}
			i++
			continue
		}
		if ch == '"' || ch == '\'' || ch == '`' {
			quote = ch
			i++
			continue
		}
		if strings.HasPrefix(inner[i:], targetAttr) {
			prevOk := i == 0 || strings.ContainsRune(" \t\r\n(&.", rune(inner[i-1]))
			afterKey := i + len(targetAttr)
			nextOk := afterKey == len(inner) || strings.ContainsRune(" \t\r\n=!~", rune(inner[afterKey]))
			if prevOk && nextOk {
				k := afterKey
				for k < len(inner) && (inner[k] == ' ' || inner[k] == '\t') {
					k++
				}
				if k < len(inner) && inner[k] == '=' && (k+1 >= len(inner) || inner[k+1] != '~') {
					k++
					for k < len(inner) && (inner[k] == ' ' || inner[k] == '\t') {
						k++
					}
					if k < len(inner) && (inner[k] == '"' || inner[k] == '\'') {
						qEnd, closed := readBalancedQuoted(inner, k)
						if closed {
							rawVal := unescapeQuoted(inner[k+1 : qEnd-1])
							if !containsString(nsList, rawVal) {
								return false
							}
							foundAllowedEq = true
							i = qEnd
							continue
						}
					}
				}
				return false
			}
		}
		i++
	}
	return foundAllowedEq
}

// InjectTraceQLNamespaceFilter rewrites EVERY `{...}` block across `||`, `&&`, `>>`, and `|` pipelines.
func InjectTraceQLNamespaceFilter(rawQ string, namespaces []string) string {
	nsList := normalizeNamespaceList(namespaces)
	matcher := buildTempoNamespaceTraceQLMatcher(nsList)
	trimmed := strings.TrimSpace(rawQ)
	if trimmed == "" || trimmed == "{}" {
		return "{" + matcher + "}"
	}

	var out strings.Builder
	blockCount := 0

	for i := 0; i < len(trimmed); {
		ch := trimmed[i]
		if ch == '"' || ch == '\'' || ch == '`' {
			qEnd, _ := readBalancedQuoted(trimmed, i)
			out.WriteString(trimmed[i:qEnd])
			i = qEnd
			continue
		}
		if ch == '{' {
			blockCount++
			j := i + 1
			for j < len(trimmed) && trimmed[j] != '}' {
				if trimmed[j] == '"' || trimmed[j] == '\'' || trimmed[j] == '`' {
					qEnd, _ := readBalancedQuoted(trimmed, j)
					j = qEnd
					continue
				}
				j++
			}
			hasClose := j < len(trimmed) && trimmed[j] == '}'
			inner := trimmed[i+1 : j]
			if isTraceQLBlockAlreadyScoped(inner, nsList, matcher) {
				if hasClose {
					out.WriteString(trimmed[i : j+1])
				} else {
					out.WriteString(trimmed[i:j])
				}
			} else {
				cleanInner := strings.TrimSpace(inner)
				if cleanInner == "" {
					out.WriteString("{" + matcher + "}")
				} else if hasUnquotedOrOrNegation(cleanInner) {
					out.WriteString("{(" + cleanInner + ") && " + matcher + "}")
				} else {
					out.WriteString("{" + cleanInner + " && " + matcher + "}")
				}
			}
			if hasClose {
				i = j + 1
			} else {
				i = j
			}
			continue
		}
		out.WriteByte(ch)
		i++
	}

	if blockCount == 0 {
		if strings.HasPrefix(trimmed, "|") {
			return "{" + matcher + "} " + trimmed
		}
		return "{" + matcher + "}"
	}
	return out.String()
}

// --- Server-side Trace-by-ID Span Namespace Verification ---

type jaegerTag struct {
	Key   string `json:"key"`
	Value any    `json:"value"`
}

type jaegerProcess struct {
	Tags []jaegerTag `json:"tags"`
}

type jaegerSpan struct {
	Tags []jaegerTag `json:"tags"`
}

type jaegerTrace struct {
	Spans     []jaegerSpan             `json:"spans"`
	Processes map[string]jaegerProcess `json:"processes"`
}

type otlpAttrValue struct {
	StringValue *string `json:"stringValue"`
}

type otlpAttr struct {
	Key   string        `json:"key"`
	Value otlpAttrValue `json:"value"`
}

type otlpSpan struct {
	Attributes []otlpAttr `json:"attributes"`
}

type otlpScopeSpans struct {
	Spans []otlpSpan `json:"spans"`
}

type otlpResourceSpans struct {
	Resource struct {
		Attributes []otlpAttr `json:"attributes"`
	} `json:"resource"`
	ScopeSpans []otlpScopeSpans `json:"scopeSpans"`
}

type tracePayloadEnvelope struct {
	Data          []jaegerTrace       `json:"data"`
	Batches       []otlpResourceSpans `json:"batches"`
	ResourceSpans []otlpResourceSpans `json:"resourceSpans"`
	Trace         *struct {
		ResourceSpans []otlpResourceSpans `json:"resourceSpans"`
	} `json:"trace"`
	Result *struct {
		ResourceSpans []otlpResourceSpans `json:"resourceSpans"`
	} `json:"result"`
}

// TraceResponseMatchesNamespaces inspects Jaeger v2, Tempo/OTLP JSON, and Jaeger v3 NDJSON trace payloads
// and verifies that at least one span/resource carries an allowed k8s namespace attribute.
// Fails closed (returns false) on empty namespaces, unparseable bodies, or traces lacking allowed namespaces.
func TraceResponseMatchesNamespaces(body []byte, allowedNamespaces []string) bool {
	allowedSet := buildAllowedSet(allowedNamespaces)
	if len(allowedSet) == 0 || len(bytes.TrimSpace(body)) == 0 {
		return false
	}

	var single tracePayloadEnvelope
	if err := json.Unmarshal(body, &single); err == nil {
		if envelopeMatchesNamespaces(&single, allowedSet) {
			return true
		}
		return false
	}

	// Fallback: Jaeger v3 NDJSON (newline-delimited chunks).
	scanner := bufio.NewScanner(bytes.NewReader(body))
	scanner.Buffer(make([]byte, 0, 64*1024), maxInspectResponseBytes)
	matched := false
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var chunk tracePayloadEnvelope
		if err := json.Unmarshal(line, &chunk); err != nil {
			continue
		}
		if envelopeMatchesNamespaces(&chunk, allowedSet) {
			matched = true
			break
		}
	}
	return matched
}

func envelopeMatchesNamespaces(env *tracePayloadEnvelope, allowedSet map[string]struct{}) bool {
	if env == nil {
		return false
	}
	for _, tr := range env.Data {
		for _, proc := range tr.Processes {
			if jaegerTagsMatch(proc.Tags, allowedSet) {
				return true
			}
		}
		for _, sp := range tr.Spans {
			if jaegerTagsMatch(sp.Tags, allowedSet) {
				return true
			}
		}
	}
	if otlpResourceSpansMatch(env.Batches, allowedSet) {
		return true
	}
	if otlpResourceSpansMatch(env.ResourceSpans, allowedSet) {
		return true
	}
	if env.Trace != nil && otlpResourceSpansMatch(env.Trace.ResourceSpans, allowedSet) {
		return true
	}
	if env.Result != nil && otlpResourceSpansMatch(env.Result.ResourceSpans, allowedSet) {
		return true
	}
	return false
}

func jaegerTagsMatch(tags []jaegerTag, allowedSet map[string]struct{}) bool {
	for _, t := range tags {
		if _, ok := traceNamespaceAttrKeys[t.Key]; !ok {
			continue
		}
		if valStr, ok := t.Value.(string); ok && nsAllowed(strings.TrimSpace(valStr), allowedSet) {
			return true
		}
	}
	return false
}

func otlpResourceSpansMatch(list []otlpResourceSpans, allowedSet map[string]struct{}) bool {
	for _, rs := range list {
		if otlpAttrsMatch(rs.Resource.Attributes, allowedSet) {
			return true
		}
		for _, ss := range rs.ScopeSpans {
			for _, sp := range ss.Spans {
				if otlpAttrsMatch(sp.Attributes, allowedSet) {
					return true
				}
			}
		}
	}
	return false
}

func otlpAttrsMatch(attrs []otlpAttr, allowedSet map[string]struct{}) bool {
	for _, a := range attrs {
		if _, ok := traceNamespaceAttrKeys[a.Key]; !ok {
			continue
		}
		if a.Value.StringValue != nil && nsAllowed(strings.TrimSpace(*a.Value.StringValue), allowedSet) {
			return true
		}
	}
	return false
}
