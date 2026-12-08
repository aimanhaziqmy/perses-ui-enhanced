package proxy

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"observability/bff/internal/workspace"
)

func parseQ(t *testing.T, raw string) url.Values {
	t.Helper()
	v, err := url.ParseQuery(raw)
	if err != nil {
		t.Fatalf("ParseQuery(%q): %v", raw, err)
	}
	return v
}

func statusOf(t *testing.T, err error) int {
	t.Helper()
	var he *HTTPError
	if !errors.As(err, &he) {
		t.Fatalf("expected *HTTPError, got %T: %v", err, err)
	}
	return he.Status
}

const (
	vmQuery  = "/proxy/globaldatasources/vm/api/v1/query"
	vmSeries = "/proxy/globaldatasources/vm/api/v1/series"
	vlQuery  = "/proxy/globaldatasources/vl/select/logsql/query"
	vlTail   = "/proxy/globaldatasources/vl/select/logsql/tail"
	formCT   = "application/x-www-form-urlencoded"
)

func TestClassifyTenantProxyPath(t *testing.T) {
	allowed := map[string]EndpointKind{
		vmQuery: KindMetrics,
		"/proxy/globaldatasources/vm/api/v1/query_range":            KindMetrics,
		vmSeries: KindMetrics,
		"/proxy/globaldatasources/vm/api/v1/labels":                 KindMetrics,
		"/proxy/globaldatasources/vm/api/v1/label/job/values":       KindMetrics,
		"/proxy/globaldatasources/vm/api/v1/metadata":               KindMetrics,
		"/proxy/globaldatasources/vm/api/v1/status/buildinfo":       KindMetrics,
		"/proxy/globaldatasources/vm/api/v1/rules":                  KindMetricsRules,
		"/proxy/globaldatasources/vm/api/v1/alerts":                 KindMetricsAlerts,
		vlQuery: KindLogs,
		"/proxy/globaldatasources/vl/select/logsql/hits":            KindLogs,
		"/proxy/globaldatasources/vl/select/logsql/stats_query":     KindLogs,
		"/proxy/globaldatasources/vl/select/logsql/field_values":    KindLogs,
		vlTail: KindLogsTail,
		"/proxy/globaldatasources/vt/api/services":                  KindTraceServices,
		"/proxy/globaldatasources/vt/api/v3/services":               KindTraceServices,
		"/proxy/globaldatasources/vt/api/services/frontend/operations": KindTraceOperations,
		"/proxy/globaldatasources/vt/api/v3/operations":             KindTraceOperations,
		"/proxy/globaldatasources/vt/api/traces":                    KindTraceSearch,
		"/proxy/globaldatasources/vt/api/v3/traces":                 KindTraceSearch,
		"/proxy/globaldatasources/tempo/api/search":                 KindTraceSearch,
		"/proxy/globaldatasources/tempo/api/search/tag/service.name/values":    KindTraceSearch,
		"/proxy/globaldatasources/tempo/api/v2/search/tag/service.name/values": KindTraceSearch,
		"/proxy/globaldatasources/vt/api/traces/abc123":             KindTraceByID,
		"/proxy/globaldatasources/vt/api/v3/traces/abc123":          KindTraceByID,
		"/proxy/projects/p1/datasources/ds1/api/v1/query":           KindMetrics,
	}
	for path, want := range allowed {
		kind, _, ok := ClassifyTenantProxyPath(path)
		if !ok || kind != want {
			t.Errorf("ClassifyTenantProxyPath(%q) = (%v, %v), want (%v, true)", path, kind, ok, want)
		}
	}

	denied := []string{
		"",
		"/api/v1/query",
		"/proxy/globaldatasources/vm/api/v1/admin/tsdb/delete_series",
		"/proxy/globaldatasources/vm/api/v1/write",
		"/proxy/globaldatasources/vm/api/v1/query_exemplars",
		"/proxy/globaldatasources/vl/insert/jsonline",
		"/proxy/globaldatasources/vl/select/logsql/delete",
		"/proxy/globaldatasources/vm/api/v1/query/../../admin",
		"/proxy/globaldatasources/vm/api/v1/%2e%2e/admin",
		"/proxy/globaldatasources/vm/api/v1//query",
		"/proxy/globaldatasources/vm/api/v1/query;x=1",
		"/proxy/globaldatasources/vm/api/v1/query\\evil",
		"/proxy/globaldatasources/vm/api/v1/label//values",
	}
	for _, path := range denied {
		if IsAllowedTenantProxyPath(path) {
			t.Errorf("IsAllowedTenantProxyPath(%q) = true, want false", path)
		}
	}
}

func TestIntersectRequestedNamespacesNeverWidens(t *testing.T) {
	allowed := []string{"team-a", "team-b", workspace.NoWorkspaceSentinel}
	cases := []struct {
		name   string
		header string
		want   []string
		wantOK bool
	}{
		{"empty header keeps allowed", "", allowed, true},
		{"narrow to one", "team-a", []string{"team-a"}, true},
		{"narrow to two preserves order of header", "team-b, team-a", []string{"team-b", "team-a"}, true},
		{"duplicates collapsed", "team-a,team-a", []string{"team-a"}, true},
		{"unknown namespace rejected", "kube-system", nil, false},
		{"wildcard rejected", "*", nil, false},
		{"sentinel cannot be requested", workspace.NoWorkspaceSentinel, nil, false},
		{"mixed keeps only allowed", "kube-system,team-b", []string{"team-b"}, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := IntersectRequestedNamespaces(allowed, tc.header)
			if ok != tc.wantOK {
				t.Fatalf("ok = %v, want %v (got %v)", ok, tc.wantOK, got)
			}
			if tc.header == "" {
				return
			}
			if strings.Join(got, ",") != strings.Join(tc.want, ",") {
				t.Fatalf("got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestStripClientScopeParamsIsCaseInsensitive(t *testing.T) {
	v := url.Values{
		"extra_filters":        {"a"},
		"EXTRA_FILTERS":        {"b"},
		"Extra_Label":          {"c"},
		"extra_filters[]":      {"d"},
		"extra_stream_filters": {"e"},
		"query":                {"up"},
	}
	if !StripClientScopeParams(v) {
		t.Fatal("expected params to be removed")
	}
	if len(v) != 1 || v.Get("query") != "up" {
		t.Fatalf("only query should survive, got %v", v)
	}
	if StripClientScopeParams(url.Values{"query": {"up"}}) {
		t.Fatal("must report false when nothing was stripped")
	}
}

func TestRewriteMetricsStripsSmuggledScopeAndScopesQuery(t *testing.T) {
	raw := url.Values{
		"query":           {"up"},
		"extra_filters[]": {`{__name__=~".+"}`},
		"extra_label":     {"namespace=victim"},
		"EXTRA_FILTERS":   {"x"},
	}.Encode()
	res, err := RewriteScopedRequest(vmQuery, raw, http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	p := parseQ(t, res.RawQuery)
	if got := p["extra_filters[]"]; len(got) != 1 || got[0] != `{namespace="team-a"}` {
		t.Fatalf("extra_filters[] must be exactly the server value, got %v", got)
	}
	if p.Has("extra_label") || p.Has("EXTRA_FILTERS") {
		t.Fatalf("client scope params survived: %v", p)
	}
	if got := p.Get("query"); got != `up{namespace="team-a"}` {
		t.Fatalf("query = %q", got)
	}
}

func TestRewriteMetricsMultiNamespaceUsesRegex(t *testing.T) {
	res, err := RewriteScopedRequest(vmQuery, "query=up", http.MethodGet, "", nil, []string{"team-a", "team-b"})
	if err != nil {
		t.Fatal(err)
	}
	p := parseQ(t, res.RawQuery)
	if got := p.Get("query"); got != `up{namespace=~"^(team-a|team-b)$"}` {
		t.Fatalf("query = %q", got)
	}
}

func TestRewritePostSeriesScopesBodyMatchAndStripsBodySmuggling(t *testing.T) {
	body := "match[]=up&extra_filters[]=" + url.QueryEscape(`{__name__=~".+"}`)
	res, err := RewriteScopedRequest(vmSeries, "", http.MethodPost, formCT, []byte(body), []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	if !res.BodyModified {
		t.Fatal("body must be marked modified")
	}
	b := parseQ(t, string(res.Body))
	if b.Has("extra_filters[]") {
		t.Fatalf("body smuggled extra_filters[] survived: %v", b)
	}
	if got := b["match[]"]; len(got) != 1 || got[0] != `up{namespace="team-a"}` {
		t.Fatalf("body match[] = %v", got)
	}
	u := parseQ(t, res.RawQuery)
	if got := u["extra_filters[]"]; len(got) != 1 || got[0] != `{namespace="team-a"}` {
		t.Fatalf("URL extra_filters[] = %v", got)
	}
	if u.Has("match[]") {
		t.Fatalf("URL must not gain match[] when the body already carries one: %v", u)
	}
}

func TestRewriteUnencodedPostMatchCannotOrBypassURLScope(t *testing.T) {
	// URL scoped, body brings an unscoped selector: both must end up scoped.
	res, err := RewriteScopedRequest(vmSeries, "match[]=up", http.MethodPost, formCT, []byte("match[]=node_cpu_seconds_total"), []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	if got := parseQ(t, res.RawQuery)["match[]"]; len(got) != 1 || got[0] != `up{namespace="team-a"}` {
		t.Fatalf("URL match[] = %v", got)
	}
	if got := parseQ(t, string(res.Body))["match[]"]; len(got) != 1 || got[0] != `node_cpu_seconds_total{namespace="team-a"}` {
		t.Fatalf("body match[] = %v", got)
	}
}

func TestRewriteSeriesWithoutMatchGetsScopedSelector(t *testing.T) {
	res, err := RewriteScopedRequest(vmSeries, "", http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	if got := parseQ(t, res.RawQuery)["match[]"]; len(got) != 1 || got[0] != `{namespace="team-a"}` {
		t.Fatalf("match[] = %v", got)
	}
}

func TestRewriteMalformedPromQLFailsClosedWith400(t *testing.T) {
	_, err := RewriteScopedRequest(vmQuery, "query="+url.QueryEscape("sum(rate(up[5m"), http.MethodGet, "", nil, []string{"team-a"})
	if err == nil || statusOf(t, err) != http.StatusBadRequest {
		t.Fatalf("want 400, got %v", err)
	}
}

func TestRewriteRejectsUnsafeMethodsAndBodies(t *testing.T) {
	if _, err := RewriteScopedRequest(vmQuery, "query=up", http.MethodPut, "", nil, []string{"team-a"}); err == nil || statusOf(t, err) != 403 {
		t.Fatalf("PUT must be 403, got %v", err)
	}
	if _, err := RewriteScopedRequest(vmQuery, "query=up", http.MethodDelete, "", nil, []string{"team-a"}); err == nil || statusOf(t, err) != 403 {
		t.Fatalf("DELETE must be 403, got %v", err)
	}
	if _, err := RewriteScopedRequest(vmQuery, "", http.MethodPost, "application/json", []byte(`{"query":"up"}`), []string{"team-a"}); err == nil || statusOf(t, err) != 403 {
		t.Fatalf("JSON POST body must be 403, got %v", err)
	}
	if _, err := RewriteScopedRequest("/proxy/globaldatasources/vt/api/traces/abc", "", http.MethodPost, "", nil, []string{"team-a"}); err == nil || statusOf(t, err) != 403 {
		t.Fatalf("POST trace-by-id must be 403, got %v", err)
	}
	if _, err := RewriteScopedRequest("/proxy/globaldatasources/vm/api/v1/admin/tsdb/delete_series", "", http.MethodGet, "", nil, []string{"team-a"}); err == nil || statusOf(t, err) != 403 {
		t.Fatalf("unlisted path must be 403, got %v", err)
	}
}

func TestRewriteEmptyAllowedFailsClosedToSentinel(t *testing.T) {
	res, err := RewriteScopedRequest(vmQuery, "query=up", http.MethodGet, "", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	p := parseQ(t, res.RawQuery)
	if !strings.Contains(p.Get("query"), workspace.NoWorkspaceSentinel) {
		t.Fatalf("query must carry the no-workspace sentinel: %q", p.Get("query"))
	}
	res, err = RewriteScopedRequest(vlQuery, "query=error", http.MethodGet, "", nil, []string{"  ", ""})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(parseQ(t, res.RawQuery).Get("extra_filters"), workspace.NoWorkspaceSentinel) {
		t.Fatalf("logs extra_filters must carry the sentinel: %q", res.RawQuery)
	}
}

func TestRewriteLogsUnionPipeIsCoveredByServerExtraFilters(t *testing.T) {
	raw := url.Values{
		"query":                {"* | union (*)"},
		"extra_filters":        {"*"},
		"extra_stream_filters": {`{namespace="victim"}`},
	}.Encode()
	res, err := RewriteScopedRequest(vlQuery, raw, http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	p := parseQ(t, res.RawQuery)
	expr := BuildLogsQLNamespaceFilterExpr([]string{"team-a"})
	if p.Get("extra_filters") != expr {
		t.Fatalf("extra_filters = %q, want server expr %q", p.Get("extra_filters"), expr)
	}
	if p.Has("extra_stream_filters") {
		t.Fatalf("client extra_stream_filters survived: %v", p)
	}
	for _, field := range []string{"kubernetes.pod_namespace", "kubernetes.namespace_name", "namespace", "objectRef.namespace"} {
		if !strings.Contains(expr, field+`:~"^(team-a)$"`) {
			t.Errorf("namespace filter is missing field %s: %s", field, expr)
		}
	}
	q := p.Get("query")
	if !strings.HasPrefix(q, expr) || !strings.HasSuffix(q, "| union (*)") {
		t.Fatalf("query must be scoped before the pipe and keep it: %q", q)
	}
}

func TestRewriteLogsWithoutQueryGetsNamespaceQuery(t *testing.T) {
	res, err := RewriteScopedRequest(vlQuery, "", http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	expr := BuildLogsQLNamespaceFilterExpr([]string{"team-a"})
	if got := parseQ(t, res.RawQuery).Get("query"); got != expr {
		t.Fatalf("query = %q, want %q", got, expr)
	}
}

func TestRewriteLogsPostBodyQueryIsScoped(t *testing.T) {
	body := "query=error&extra_filters=*"
	res, err := RewriteScopedRequest(vlQuery, "", http.MethodPost, formCT, []byte(body), []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	b := parseQ(t, string(res.Body))
	if b.Has("extra_filters") {
		t.Fatalf("body extra_filters survived: %v", b)
	}
	if got := b.Get("query"); !strings.HasPrefix(got, "(error) AND (kubernetes.pod_namespace:") {
		t.Fatalf("body query = %q", got)
	}
	if parseQ(t, res.RawQuery).Has("query") {
		t.Fatal("URL must not gain a query when the body supplies it")
	}
	if !res.BodyModified {
		t.Fatal("body must be marked modified")
	}
}

func TestRewriteLogsTailIsClassified(t *testing.T) {
	res, err := RewriteScopedRequest(vlTail, "query=*", http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Kind != KindLogsTail {
		t.Fatalf("kind = %v", res.Kind)
	}
	if !strings.Contains(parseQ(t, res.RawQuery).Get("extra_filters"), "team-a") {
		t.Fatalf("tail must carry the server filter: %s", res.RawQuery)
	}
}

func TestInjectLogsQLNamespaceFilter(t *testing.T) {
	expr := BuildLogsQLNamespaceFilterExpr([]string{"team-a"})
	cases := []struct{ name, in, want string }{
		{"star", "*", expr},
		{"plain filter", "error", "(error) AND " + expr},
		{"pipe preserved", "error | stats count()", "(error) AND " + expr + " | stats count()"},
		{"pipe inside quotes is not a split point", `"a|b"`, `("a|b") AND ` + expr},
		{"leading pipe only", "* | limit 5", expr + " | limit 5"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := InjectLogsQLNamespaceFilter(tc.in, []string{"team-a"}); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
	if got := BuildLogsQLNamespaceFilterExpr([]string{"team.a"}); !strings.Contains(got, `^(team\.a)$`) {
		t.Fatalf("namespace regex metacharacters must be escaped: %s", got)
	}
}

func TestHasBalancedTraceQLSyntax(t *testing.T) {
	good := []string{
		`{}`,
		`{ .http.status_code = 500 }`,
		`{ a = "x)" }`,
		`{ a } >> { b }`,
		`{ (a || b) && c }`,
		`{ a = "{" }`,
	}
	bad := []string{
		`{true) || (true}`,
		`{ a ) }`,
		`{ ( a }`,
		`{ a = "unterminated }`,
		`}{`,
		`{ a }}`,
		`{{ a }`,
	}
	for _, q := range good {
		if !HasBalancedTraceQLSyntax(q) {
			t.Errorf("expected balanced: %q", q)
		}
	}
	for _, q := range bad {
		if HasBalancedTraceQLSyntax(q) {
			t.Errorf("expected rejected: %q", q)
		}
	}
}

func TestInjectTraceQLNamespaceFilter(t *testing.T) {
	m := `k8s.namespace.name="team-a"`
	cases := []struct{ name, in, want string }{
		{"empty", ``, `{` + m + `}`},
		{"empty braces", `{}`, `{` + m + `}`},
		{"adds matcher", `{ .http.status_code = 500 }`, `{.http.status_code = 500 && ` + m + `}`},
		{"already scoped is untouched", `{ ` + m + ` }`, `{ ` + m + ` }`},
		{"or-branch is wrapped", `{ ` + m + ` || true }`, `{(` + m + ` || true) && ` + m + `}`},
		{"negation is wrapped", `{ !(` + m + `) }`, `{(!(` + m + `)) && ` + m + `}`},
		{"every block after || is scoped", `{ .a = 1 } || {}`, `{.a = 1 && ` + m + `} || {` + m + `}`},
		{"every block across >>", `{ .a = 1 } >> { .b = 2 }`, `{.a = 1 && ` + m + `} >> {.b = 2 && ` + m + `}`},
		{"other namespace is still constrained", `{ k8s.namespace.name="victim" }`, `{k8s.namespace.name="victim" && ` + m + `}`},
		{"brace inside string literal", `{ .a = "}" }`, `{.a = "}" && ` + m + `}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := InjectTraceQLNamespaceFilter(tc.in, []string{"team-a"}); got != tc.want {
				t.Fatalf("got  %q\nwant %q", got, tc.want)
			}
		})
	}
}

func TestRewriteTempoSearch(t *testing.T) {
	const tempo = "/proxy/globaldatasources/tempo/api/search"
	m := `k8s.namespace.name="team-a"`

	if _, err := RewriteScopedRequest(tempo, url.Values{"q": {`{true) || (true}`}}.Encode(), http.MethodGet, "", nil, []string{"team-a"}); err == nil || statusOf(t, err) != 403 {
		t.Fatalf("paren breakout must be 403, got %v", err)
	}

	res, err := RewriteScopedRequest(tempo, url.Values{"q": {`{ .a = 1 } || {}`}, "tags": {`k8s.namespace.name="victim"`}}.Encode(), http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	p := parseQ(t, res.RawQuery)
	if p.Has("tags") {
		t.Fatalf("tags must be dropped when q is present: %v", p)
	}
	if got := p.Get("q"); strings.Count(got, m) != 2 {
		t.Fatalf("both blocks must be scoped: %q", got)
	}

	res, err = RewriteScopedRequest(tempo, "", http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	if got := parseQ(t, res.RawQuery).Get("tags"); got != m {
		t.Fatalf("single-namespace default tags = %q", got)
	}

	res, err = RewriteScopedRequest(tempo, "", http.MethodGet, "", nil, []string{"team-a", "team-b"})
	if err != nil {
		t.Fatal(err)
	}
	p = parseQ(t, res.RawQuery)
	if got := p.Get("q"); got != `{k8s.namespace.name=~"^(team-a|team-b)$"}` || p.Has("tags") {
		t.Fatalf("multi-namespace q = %q (tags present: %v)", got, p.Has("tags"))
	}
}

func TestRewriteTempoTagValuesRejectsBreakout(t *testing.T) {
	path := "/proxy/globaldatasources/tempo/api/search/tag/service.name/values"
	if _, err := RewriteScopedRequest(path, url.Values{"q": {`{true) || (true}`}}.Encode(), http.MethodGet, "", nil, []string{"team-a"}); err == nil || statusOf(t, err) != 403 {
		t.Fatalf("want 403, got %v", err)
	}
	res, err := RewriteScopedRequest(path, "", http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	if got := parseQ(t, res.RawQuery).Get("q"); got != `{k8s.namespace.name="team-a"}` {
		t.Fatalf("q = %q", got)
	}
}

func TestRewriteJaegerSearchOverridesForeignNamespace(t *testing.T) {
	const jaeger = "/proxy/globaldatasources/vt/api/traces"

	res, err := RewriteScopedRequest(jaeger, url.Values{"tags": {`{"k8s.namespace.name":"victim","http.method":"GET"}`}, "service": {"frontend"}}.Encode(), http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	var tags map[string]any
	if err := json.Unmarshal([]byte(parseQ(t, res.RawQuery).Get("tags")), &tags); err != nil {
		t.Fatal(err)
	}
	if tags["k8s.namespace.name"] != "team-a" || tags["http.method"] != "GET" {
		t.Fatalf("tags = %v", tags)
	}

	// Multi-namespace: a requested namespace inside the allowed set is kept (no fanout),
	// while a foreign or omitted namespace triggers fanout across all allowed namespaces (never dropping to nsList[0]).
	res, err = RewriteScopedRequest(jaeger, url.Values{"tags": {`{"k8s.namespace.name":"team-b"}`}}.Encode(), http.MethodGet, "", nil, []string{"team-a", "team-b"})
	if err != nil {
		t.Fatal(err)
	}
	tags = nil
	if err := json.Unmarshal([]byte(parseQ(t, res.RawQuery).Get("tags")), &tags); err != nil {
		t.Fatal(err)
	}
	if tags["k8s.namespace.name"] != "team-b" || len(res.FanoutNamespaces) != 0 {
		t.Errorf("requested team-b: tags=%v fanout=%v", tags, res.FanoutNamespaces)
	}

	res, err = RewriteScopedRequest(jaeger, url.Values{"tags": {`{"k8s.namespace.name":"victim","http.method":"GET"}`}}.Encode(), http.MethodGet, "", nil, []string{"team-a", "team-b"})
	if err != nil {
		t.Fatal(err)
	}
	tags = nil
	if err := json.Unmarshal([]byte(parseQ(t, res.RawQuery).Get("tags")), &tags); err != nil {
		t.Fatal(err)
	}
	if _, hasNS := tags["k8s.namespace.name"]; hasNS || tags["http.method"] != "GET" {
		t.Errorf("foreign namespace should be stripped for fanout, got tags=%v", tags)
	}
	if len(res.FanoutNamespaces) != 2 || res.FanoutNamespaces[0] != "team-a" || res.FanoutNamespaces[1] != "team-b" {
		t.Errorf("expected FanoutNamespaces=[team-a team-b], got %v", res.FanoutNamespaces)
	}
}

func TestRewriteJaegerV3AndServicesOverrideNamespace(t *testing.T) {
	res, err := RewriteScopedRequest("/proxy/globaldatasources/vt/api/v3/traces", url.Values{"query.attributes[k8s.namespace.name]": {"victim"}}.Encode(), http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	if got := parseQ(t, res.RawQuery).Get("query.attributes[k8s.namespace.name]"); got != "team-a" {
		t.Fatalf("v3 attribute = %q", got)
	}

	res, err = RewriteScopedRequest("/proxy/globaldatasources/vt/api/services", "namespace=victim", http.MethodGet, "", nil, []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	if got := parseQ(t, res.RawQuery).Get("namespace"); got != "team-a" {
		t.Fatalf("services namespace = %q", got)
	}

	// Multi-namespace must fanout across all allowed namespaces instead of dropping to nsList[0].
	res, err = RewriteScopedRequest("/proxy/globaldatasources/vt/api/v3/traces", url.Values{"query.attributes[k8s.namespace.name]": {"victim"}}.Encode(), http.MethodGet, "", nil, []string{"team-a", "team-b"})
	if err != nil {
		t.Fatal(err)
	}
	if got := parseQ(t, res.RawQuery).Get("query.attributes[k8s.namespace.name]"); got != "" {
		t.Fatalf("expected foreign v3 attribute stripped, got %q", got)
	}
	if len(res.FanoutNamespaces) != 2 {
		t.Fatalf("expected 2 fanout namespaces, got %v", res.FanoutNamespaces)
	}

	res, err = RewriteScopedRequest("/proxy/globaldatasources/vt/api/services", "", http.MethodGet, "", nil, []string{"team-a", "team-b"})
	if err != nil {
		t.Fatal(err)
	}
	if got := parseQ(t, res.RawQuery).Get("namespace"); got != "" || len(res.FanoutNamespaces) != 2 {
		t.Fatalf("expected services fanout across [team-a team-b], got ns=%q fanout=%v", got, res.FanoutNamespaces)
	}
}

func TestTraceResponseMatchesNamespaces(t *testing.T) {
	jaeger := `{"data":[{"traceID":"1","spans":[{"spanID":"s1","processID":"p1","tags":[]}],"processes":{"p1":{"tags":[{"key":"k8s.namespace.name","type":"string","value":"team-a"}]}}}]}`
	spanLevel := `{"data":[{"traceID":"1","spans":[{"spanID":"s1","tags":[{"key":"namespace","value":"team-a"}]}],"processes":{}}]}`
	tempo := `{"batches":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-a"}}]},"scopeSpans":[{"spans":[{"spanId":"s1"}]}]}]}`
	otlpSpan := `{"resourceSpans":[{"resource":{"attributes":[]},"scopeSpans":[{"spans":[{"spanId":"s1","attributes":[{"key":"kubernetes.namespace_name","value":{"stringValue":"team-a"}}]}]}]}]}`
	wrapped := `{"result":{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-a"}}]},"scopeSpans":[{"spans":[{"spanId":"s1"}]}]}]}}`
	foreignLine := `{"result":{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"victim"}}]},"scopeSpans":[{"spans":[{"spanId":"s-victim"}]}]}]}}`

	matching := map[string]string{
		"jaeger process tag": jaeger,
		"jaeger span tag":    spanLevel,
		"tempo batches":      tempo,
		"otlp span attr":     otlpSpan,
		"v3 wrapped result":  wrapped,
		"ndjson second line": foreignLine + "\n" + wrapped + "\n",
	}
	for name, body := range matching {
		if !TraceResponseMatchesNamespaces([]byte(body), []string{"team-a"}) {
			t.Errorf("%s: expected match", name)
		}
		if TraceResponseMatchesNamespaces([]byte(body), []string{"team-b"}) {
			t.Errorf("%s: must NOT match a different namespace", name)
		}
	}

	nonMatching := map[string]string{
		"empty body":          "",
		"garbage":             "not json",
		"no data":             `{"data":[]}`,
		"zero spans":          `{"batches":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-a"}}]},"scopeSpans":[]}]}`,
		"only foreign ndjson": foreignLine + "\n" + foreignLine + "\n",
		"non-string value":    `{"data":[{"spans":[{"tags":[{"key":"namespace","value":42}]}],"processes":{}}]}`,
		"foreign tempo":       strings.ReplaceAll(tempo, "team-a", "victim"),
	}
	for name, body := range nonMatching {
		if TraceResponseMatchesNamespaces([]byte(body), []string{"team-a"}) {
			t.Errorf("%s: must fail closed", name)
		}
	}

	if TraceResponseMatchesNamespaces([]byte(jaeger), nil) {
		t.Error("no allowed namespaces must fail closed")
	}
	if TraceResponseMatchesNamespaces([]byte(jaeger), []string{workspace.NoWorkspaceSentinel}) {
		t.Error("the sentinel must never match")
	}
}

func TestFilterTraceResponseByNamespacesStripsForeignSpansAndProcesses(t *testing.T) {
	// 1. Mixed Jaeger trace: s1 belongs to team-a (p1), s2 belongs to victim (p2), s3 overrides process p1 with foreign tag.
	mixedJaeger := `{
		"data": [{
			"traceID": "trace-mixed-1",
			"spans": [
				{"spanID": "s1-team-a", "processID": "p1", "operationName": "GET /ok", "tags": []},
				{"spanID": "s2-victim", "processID": "p2", "operationName": "GET /secret", "tags": []},
				{"spanID": "s3-foreign-tag", "processID": "p1", "operationName": "GET /override", "tags": [{"key": "k8s.namespace.name", "value": "victim"}]}
			],
			"processes": {
				"p1": {"serviceName": "svc-a", "tags": [{"key": "k8s.namespace.name", "value": "team-a"}]},
				"p2": {"serviceName": "svc-victim", "tags": [{"key": "k8s.namespace.name", "value": "victim"}]}
			}
		}]
	}`
	filtered, ok := FilterTraceResponseByNamespaces([]byte(mixedJaeger), []string{"team-a"})
	if !ok {
		t.Fatal("expected mixed Jaeger trace to keep team-a span")
	}
	gotStr := string(filtered)
	if !strings.Contains(gotStr, "s1-team-a") || !strings.Contains(gotStr, "GET /ok") {
		t.Fatalf("expected s1-team-a preserved, got %s", gotStr)
	}
	if strings.Contains(gotStr, "s2-victim") || strings.Contains(gotStr, "s3-foreign-tag") || strings.Contains(gotStr, "svc-victim") || strings.Contains(gotStr, `"p2"`) {
		t.Fatalf("foreign spans or unused processes leaked: %s", gotStr)
	}

	// 2. Mixed NDJSON: foreign line must be stripped completely.
	foreignLine := `{"result":{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"victim"}}]},"scopeSpans":[{"spans":[{"spanId":"s-victim","name":"secret-op"}]}]}]}}`
	allowedLine := `{"result":{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-a"}}]},"scopeSpans":[{"spans":[{"spanId":"s-allowed","name":"ok-op"}]}]}]}}`
	ndjsonFiltered, ok := FilterTraceResponseByNamespaces([]byte(foreignLine+"\n"+allowedLine+"\n"), []string{"team-a"})
	if !ok {
		t.Fatal("expected NDJSON allowed line kept")
	}
	if strings.Contains(string(ndjsonFiltered), "s-victim") || !strings.Contains(string(ndjsonFiltered), "s-allowed") {
		t.Fatalf("NDJSON filtering failed: %s", ndjsonFiltered)
	}

	// 3. Mixed OTLP resourceSpans: foreign span removed, allowed span kept with fields intact.
	mixedOTLP := `{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-a"}}]},"scopeSpans":[{"spans":[{"spanId":"s-ok","name":"ok"},{"spanId":"s-bad","name":"bad","attributes":[{"key":"namespace","value":{"stringValue":"victim"}}]}]}]}]}`
	otlpFiltered, ok := FilterTraceResponseByNamespaces([]byte(mixedOTLP), []string{"team-a"})
	if !ok {
		t.Fatal("expected OTLP allowed span kept")
	}
	if strings.Contains(string(otlpFiltered), "s-bad") || !strings.Contains(string(otlpFiltered), "s-ok") {
		t.Fatalf("OTLP filtering failed: %s", otlpFiltered)
	}
}

func TestFilterPrometheusAlertsJSON(t *testing.T) {
	in := `{"status":"success","data":{"alerts":[` +
		`{"labels":{"alertname":"A","namespace":"team-a"}},` +
		`{"labels":{"alertname":"B","namespace":"team-b"}},` +
		`{"labels":{"alertname":"C"}}]}}`
	out, err := FilterPrometheusAlertsJSON([]byte(in), []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Status string `json:"status"`
		Data   struct {
			Alerts []struct {
				Labels map[string]string `json:"labels"`
			} `json:"alerts"`
		} `json:"data"`
	}
	if err := json.Unmarshal(out, &doc); err != nil {
		t.Fatal(err)
	}
	if doc.Status != "success" || len(doc.Data.Alerts) != 1 || doc.Data.Alerts[0].Labels["alertname"] != "A" {
		t.Fatalf("unexpected result: %s", out)
	}

	out, err = FilterPrometheusAlertsJSON([]byte(in), nil)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(out), `"alertname":"A"`) || strings.Contains(string(out), `"alertname":"B"`) {
		t.Fatalf("no allowed namespaces must expose nothing: %s", out)
	}
	if _, err := FilterPrometheusAlertsJSON([]byte("not json"), []string{"team-a"}); err == nil {
		t.Fatal("invalid JSON must be an error, not a pass-through")
	}
}

func TestFilterPrometheusRulesJSON(t *testing.T) {
	in := `{"status":"success","data":{"groups":[` +
		`{"name":"g1","rules":[` +
		`{"name":"r1","labels":{"namespace":"team-a"},"alerts":[{"labels":{"namespace":"team-a"}},{"labels":{"namespace":"team-b"}}]},` +
		`{"name":"r2","labels":{"namespace":"team-b"},"alerts":[]},` +
		`{"name":"r4","labels":{},"alerts":[{"labels":{"namespace":"team-a"}}]}]},` +
		`{"name":"g2","rules":[{"name":"r3","labels":{"namespace":"team-b"}}]}]}}`
	out, err := FilterPrometheusRulesJSON([]byte(in), []string{"team-a"})
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Data struct {
			Groups []struct {
				Name  string `json:"name"`
				Rules []struct {
					Name   string `json:"name"`
					Alerts []struct {
						Labels map[string]string `json:"labels"`
					} `json:"alerts"`
				} `json:"rules"`
			} `json:"groups"`
		} `json:"data"`
	}
	if err := json.Unmarshal(out, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Data.Groups) != 1 || doc.Data.Groups[0].Name != "g1" {
		t.Fatalf("only g1 should remain: %s", out)
	}
	rules := doc.Data.Groups[0].Rules
	if len(rules) != 2 || rules[0].Name != "r1" || rules[1].Name != "r4" {
		t.Fatalf("rules = %+v", rules)
	}
	for _, r := range rules {
		for _, a := range r.Alerts {
			if a.Labels["namespace"] != "team-a" {
				t.Fatalf("foreign alert leaked through rule %s: %s", r.Name, out)
			}
		}
	}
}

// ---- handler level tests (fake upstream) ----

type captured struct {
	method string
	uri    string
	body   string
	header http.Header
}

func newHandlerForUpstream(t *testing.T, up http.Handler, ka time.Duration) (*Handler, *httptest.Server) {
	t.Helper()
	srv := httptest.NewServer(up)
	t.Cleanup(srv.Close)
	u, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	return NewHandler(Options{UpstreamURL: u, KeepaliveInterval: ka}), srv
}

func TestServeScopedForwardsOnlyRewrittenRequest(t *testing.T) {
	var got captured
	var hits int32
	h, _ := newHandlerForUpstream(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		b, _ := io.ReadAll(r.Body)
		got = captured{r.Method, r.URL.RequestURI(), string(b), r.Header.Clone()}
		_, _ = io.WriteString(w, `{"status":"success"}`)
	}), 0)

	req := httptest.NewRequest(http.MethodGet, vmQuery+"?query=up&extra_filters%5B%5D=evil&extra_label=namespace%3Dvictim", nil)
	rec := httptest.NewRecorder()
	h.ServeScoped(rec, req, []string{"team-a"}, false)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(got.uri, "evil") || strings.Contains(got.uri, "victim") {
		t.Fatalf("client scope params reached upstream: %s", got.uri)
	}
	p := parseQ(t, strings.SplitN(got.uri, "?", 2)[1])
	if p.Get("query") != `up{namespace="team-a"}` || p.Get("extra_filters[]") != `{namespace="team-a"}` {
		t.Fatalf("upstream query = %s", got.uri)
	}

	// A denied path must never reach the upstream.
	atomic.StoreInt32(&hits, 0)
	req = httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vm/api/v1/admin/tsdb/delete_series?match[]=up", nil)
	rec = httptest.NewRecorder()
	h.ServeScoped(rec, req, []string{"team-a"}, false)
	if rec.Code != http.StatusForbidden || atomic.LoadInt32(&hits) != 0 {
		t.Fatalf("denied path: status=%d upstream hits=%d", rec.Code, atomic.LoadInt32(&hits))
	}
}

func TestServeScopedPostBodyIsRewrittenBeforeForwarding(t *testing.T) {
	var got captured
	h, _ := newHandlerForUpstream(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = captured{r.Method, r.URL.RequestURI(), string(b), r.Header.Clone()}
		_, _ = io.WriteString(w, `{"status":"success"}`)
	}), 0)

	req := httptest.NewRequest(http.MethodPost, vmSeries, strings.NewReader("match[]=up&extra_filters[]=evil"))
	req.Header.Set("Content-Type", formCT)
	rec := httptest.NewRecorder()
	h.ServeScoped(rec, req, []string{"team-a"}, false)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(got.body, "evil") {
		t.Fatalf("smuggled body param reached upstream: %s", got.body)
	}
	if v := parseQ(t, got.body)["match[]"]; len(v) != 1 || v[0] != `up{namespace="team-a"}` {
		t.Fatalf("upstream body match[] = %v", v)
	}
}

func TestServeScopedFiltersAlertsFromUpstream(t *testing.T) {
	h, _ := newHandlerForUpstream(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"status":"success","data":{"alerts":[{"labels":{"alertname":"A","namespace":"team-a"}},{"labels":{"alertname":"B","namespace":"team-b"}}]}}`)
	}), 0)
	req := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vm/api/v1/alerts", nil)
	rec := httptest.NewRecorder()
	h.ServeScoped(rec, req, []string{"team-a"}, false)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	body := rec.Body.String()
	if !strings.Contains(body, `"A"`) || strings.Contains(body, `"B"`) {
		t.Fatalf("alerts not filtered: %s", body)
	}
}

func TestServeScopedTraceByIDVerifiesNamespaceServerSide(t *testing.T) {
	const own = `{"data":[{"traceID":"abc","spans":[{"spanID":"s1","processID":"p1","tags":[]}],"processes":{"p1":{"tags":[{"key":"k8s.namespace.name","value":"team-a"}]}}}]}`
	const foreign = `{"data":[{"traceID":"abc","spans":[{"spanID":"s1","processID":"p1","tags":[]}],"processes":{"p1":{"tags":[{"key":"k8s.namespace.name","value":"victim"}]}}}]}`

	for _, tc := range []struct {
		name     string
		upstream string
		status   int
		want     int
	}{
		{"own namespace passes", own, 200, 200},
		{"foreign namespace is blocked", foreign, 200, 403},
		{"upstream 404 is passed through, not masked as 403", `{"errors":[{"code":404}]}`, 404, 404},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, _ := newHandlerForUpstream(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.upstream)
			}), 0)
			req := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vt/api/traces/abc", nil)
			rec := httptest.NewRecorder()
			h.ServeScoped(rec, req, []string{"team-a"}, false)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d (body=%s)", rec.Code, tc.want, rec.Body.String())
			}
			if tc.want == 403 && strings.Contains(rec.Body.String(), "victim") {
				t.Fatalf("blocked response leaked the foreign trace: %s", rec.Body.String())
			}
		})
	}
}

func TestLiveTailSSEWrapsLinesSendsKeepaliveAndStopsOnDisconnect(t *testing.T) {
	var gotURI string
	upstreamDone := make(chan struct{})
	h, _ := newHandlerForUpstream(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotURI = r.URL.RequestURI()
		w.Header().Set("Content-Type", "application/x-ndjson")
		_, _ = io.WriteString(w, `{"_msg":"hello"}`+"\n")
		w.(http.Flusher).Flush()
		<-r.Context().Done() // hold the stream open until the proxy tears it down
		close(upstreamDone)
	}), 30*time.Millisecond)

	bff := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.ServeScoped(w, r, []string{"team-a"}, false)
	}))
	t.Cleanup(bff.Close)

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, bff.URL+vlTail+"?query=*&extra_filters=*", nil)
	req.Header.Set("Accept", "text/event-stream")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("Content-Type = %q", ct)
	}

	lines := make(chan string, 32)
	go func() {
		sc := bufio.NewScanner(resp.Body)
		for sc.Scan() {
			lines <- sc.Text()
		}
		close(lines)
	}()
	var sawData, sawKeepalive bool
	deadline := time.After(5 * time.Second)
	for !(sawData && sawKeepalive) {
		select {
		case l, ok := <-lines:
			if !ok {
				t.Fatalf("stream ended early (data=%v keepalive=%v)", sawData, sawKeepalive)
			}
			if l == `data: {"_msg":"hello"}` {
				sawData = true
			}
			if l == ": keepalive" {
				sawKeepalive = true
			}
		case <-deadline:
			t.Fatalf("timed out (data=%v keepalive=%v)", sawData, sawKeepalive)
		}
	}

	if strings.Contains(gotURI, "extra_filters=%2A") || !strings.Contains(gotURI, "kubernetes.pod_namespace") {
		t.Fatalf("upstream tail request was not scoped: %s", gotURI)
	}

	cancel() // client disconnects
	select {
	case <-upstreamDone:
	case <-time.After(5 * time.Second):
		t.Fatal("upstream stream was not closed after the client disconnected")
	}
}

func TestLiveTailWithoutSSEAcceptStreamsRawNDJSON(t *testing.T) {
	h, _ := newHandlerForUpstream(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/x-ndjson")
		_, _ = io.WriteString(w, `{"_msg":"raw"}`+"\n")
	}), 0)
	req := httptest.NewRequest(http.MethodGet, vlTail+"?query=*", nil)
	rec := httptest.NewRecorder()
	h.ServeScoped(rec, req, []string{"team-a"}, false)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `{"_msg":"raw"}`) {
		t.Fatalf("status=%d body=%q", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "data:") {
		t.Fatalf("raw mode must not SSE-wrap: %q", rec.Body.String())
	}
}

func TestAdversarialLogsQLPipesAndExtraFiltersAreBlockedOrScoped(t *testing.T) {
	var got captured
	h, _ := newHandlerForUpstream(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = captured{r.Method, r.URL.RequestURI(), string(b), r.Header.Clone()}
		_, _ = io.WriteString(w, `{}`)
	}), 0)

	// Cross-stream union / join pipes must still receive enforced extra_filters and query scoping
	for _, q := range []string{
		`* | union (*)`,
		`error | join by (pod) (*)`,
	} {
		req := httptest.NewRequest(http.MethodGet, vlQuery+"?query="+url.QueryEscape(q), nil)
		rec := httptest.NewRecorder()
		h.ServeScoped(rec, req, []string{"team-a"}, false)
		if rec.Code != http.StatusOK {
			t.Fatalf("query %q: expected 200 with scoping, got %d (%s)", q, rec.Code, rec.Body.String())
		}
		qp := parseQ(t, strings.SplitN(got.uri, "?", 2)[1])
		if !strings.Contains(qp.Get("extra_filters"), "team-a") {
			t.Fatalf("query %q: expected team-a extra_filters, got %q", q, qp.Get("extra_filters"))
		}
	}

	// extra_filters / extra_label smuggling in URL query must be stripped and replaced with workspace scope
	req := httptest.NewRequest(
		http.MethodGet,
		vlQuery+"?query=*&extra_filters="+url.QueryEscape(`kubernetes.pod_namespace:="kube-system"`)+"&extra_label=foo=bar",
		nil,
	)
	rec := httptest.NewRecorder()
	h.ServeScoped(rec, req, []string{"team-a"}, false)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if strings.Contains(got.uri, "kube-system") || strings.Contains(got.uri, "extra_label") {
		t.Fatalf("smuggled extra_filters/extra_label survived in query: %s", got.uri)
	}
	if !strings.Contains(got.uri, "team-a") {
		t.Fatalf("expected team-a scope in query: %s", got.uri)
	}

	// Same smuggling via POST form body
	form := url.Values{
		"query":         {"*"},
		"extra_filters": {`kubernetes.pod_namespace:="kube-system"`},
		"extra_label":   {"foo=bar"},
	}
	postReq := httptest.NewRequest(http.MethodPost, vlQuery, strings.NewReader(form.Encode()))
	postReq.Header.Set("Content-Type", formCT)
	postRec := httptest.NewRecorder()
	h.ServeScoped(postRec, postReq, []string{"team-a"}, false)
	if postRec.Code != http.StatusOK {
		t.Fatalf("expected 200 POST, got %d (%s)", postRec.Code, postRec.Body.String())
	}
	if strings.Contains(got.body, "kube-system") || strings.Contains(got.body, "extra_label") {
		t.Fatalf("smuggled POST form params survived: %s", got.body)
	}
	if !strings.Contains(got.body, "team-a") {
		t.Fatalf("expected team-a scope in POST body: %s", got.body)
	}
}

func TestAdversarialTraceQLSyntaxAndPromQLGroupLeftAreScopedOrBlocked(t *testing.T) {
	var got captured
	h, _ := newHandlerForUpstream(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = captured{r.Method, r.URL.RequestURI(), string(b), r.Header.Clone()}
		_, _ = io.WriteString(w, `{"traces":[]}`)
	}), 0)

	// Unbalanced TraceQL syntax must fail closed with 403
	badTraceReq := httptest.NewRequest(
		http.MethodGet,
		"/proxy/globaldatasources/tempo/api/search?q="+url.QueryEscape(`{true) || (true}`),
		nil,
	)
	badRec := httptest.NewRecorder()
	h.ServeScoped(badRec, badTraceReq, []string{"team-a"}, false)
	if badRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for unbalanced TraceQL, got %d (%s)", badRec.Code, badRec.Body.String())
	}

	// TraceQL union with empty {} clause must have namespace filter injected
	unionTraceReq := httptest.NewRequest(
		http.MethodGet,
		"/proxy/globaldatasources/tempo/api/search?q="+url.QueryEscape(`{resource.k8s.namespace.name="other"} || {}`),
		nil,
	)
	unionRec := httptest.NewRecorder()
	h.ServeScoped(unionRec, unionTraceReq, []string{"team-a"}, false)
	if unionRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for TraceQL union, got %d (%s)", unionRec.Code, unionRec.Body.String())
	}
	q := parseQ(t, strings.SplitN(got.uri, "?", 2)[1]).Get("q")
	if !strings.Contains(q, "team-a") {
		t.Fatalf("TraceQL query missing team-a scope: %s", q)
	}

	// PromQL vector(1) * on() group_left (up) up must scope every selector in the expression
	promExpr := `vector(1) * on() group_left (up) up`
	promReq := httptest.NewRequest(http.MethodGet, vmQuery+"?query="+url.QueryEscape(promExpr), nil)
	promRec := httptest.NewRecorder()
	h.ServeScoped(promRec, promReq, []string{"team-a"}, false)
	if promRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for PromQL, got %d (%s)", promRec.Code, promRec.Body.String())
	}
	pq := parseQ(t, strings.SplitN(got.uri, "?", 2)[1]).Get("query")
	if !strings.Contains(pq, `namespace=~"team-a"`) && !strings.Contains(pq, `namespace="team-a"`) {
		t.Fatalf("PromQL query missing namespace scope: %s", pq)
	}
}

func TestServeScopedMultiNamespaceJaegerFanoutAndMixedTraceByID(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/proxy/globaldatasources/vt/api/services":
			ns := r.URL.Query().Get("namespace")
			switch ns {
			case "team-a":
				_, _ = w.Write([]byte(`{"data":["shared-gw","svc-a"]}`))
			case "team-b":
				_, _ = w.Write([]byte(`{"data":["shared-gw","svc-b"]}`))
			default:
				http.Error(w, "unexpected namespace: "+ns, http.StatusBadRequest)
			}
		case "/proxy/globaldatasources/vt/api/v3/services":
			ns := r.URL.Query().Get("namespace")
			switch ns {
			case "team-a":
				_, _ = w.Write([]byte(`{"services":["v3-a"]}`))
			case "team-b":
				_, _ = w.Write([]byte(`{"services":["v3-b"]}`))
			default:
				http.Error(w, "unexpected namespace: "+ns, http.StatusBadRequest)
			}
		case "/proxy/globaldatasources/vt/api/traces":
			var tags map[string]string
			_ = json.Unmarshal([]byte(r.URL.Query().Get("tags")), &tags)
			switch tags["k8s.namespace.name"] {
			case "team-a":
				_, _ = w.Write([]byte(`{"data":[{"traceID":"t1","spans":[{"spanID":"s1","processID":"p1","tags":[]}],"processes":{"p1":{"tags":[{"key":"k8s.namespace.name","value":"team-a"}]}}}]}`))
			case "team-b":
				_, _ = w.Write([]byte(`{"data":[{"traceID":"t2","spans":[{"spanID":"s2","processID":"p1","tags":[]}],"processes":{"p1":{"tags":[{"key":"k8s.namespace.name","value":"team-b"}]}}}]}`))
			default:
				http.Error(w, "unexpected tags: "+r.URL.Query().Get("tags"), http.StatusBadRequest)
			}
		case "/proxy/globaldatasources/vt/api/v3/traces":
			ns := r.URL.Query().Get("query.attributes[k8s.namespace.name]")
			switch ns {
			case "team-a":
				_, _ = w.Write([]byte(`{"result":{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-a"}}]},"scopeSpans":[{"spans":[{"spanId":"v3-s1","name":"op-a"}]}]}]}}`))
			case "team-b":
				// Multi-chunk NDJSON response for team-b
				_, _ = w.Write([]byte(`{"result":{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-b"}}]},"scopeSpans":[{"spans":[{"spanId":"v3-s2","name":"op-b1"}]}]}]}}` + "\n" +
					`{"result":{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-b"}}]},"scopeSpans":[{"spans":[{"spanId":"v3-s3","name":"op-b2"}]}]}]}}` + "\n"))
			default:
				http.Error(w, "unexpected v3 attr: "+ns, http.StatusBadRequest)
			}
		case "/proxy/globaldatasources/vt/api/traces/mixed-trace":
			_, _ = w.Write([]byte(`{"data":[{"traceID":"mixed-trace","spans":[{"spanID":"s-a","processID":"p1","tags":[]},{"spanID":"s-victim","processID":"p2","tags":[]}],"processes":{"p1":{"tags":[{"key":"k8s.namespace.name","value":"team-a"}]},"p2":{"tags":[{"key":"k8s.namespace.name","value":"victim"}]}}}]}`))
		case "/proxy/globaldatasources/vt/api/traces/foreign-only":
			_, _ = w.Write([]byte(`{"data":[{"traceID":"foreign-only","spans":[{"spanID":"s-victim","processID":"p2","tags":[]}],"processes":{"p2":{"tags":[{"key":"k8s.namespace.name","value":"victim"}]}}}]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	u, _ := url.Parse(srv.URL)
	h := NewHandler(Options{UpstreamURL: u, HTTPClient: srv.Client()})

	// 1. Multi-namespace /api/services fans out to both team-a and team-b and merges.
	svcReq := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vt/api/services", nil)
	svcRec := httptest.NewRecorder()
	h.ServeScoped(svcRec, svcReq, []string{"team-a", "team-b"}, false)
	if svcRec.Code != http.StatusOK {
		t.Fatalf("services fanout status=%d body=%s", svcRec.Code, svcRec.Body.String())
	}
	var svcResp struct {
		Data []string `json:"data"`
	}
	if err := json.Unmarshal(svcRec.Body.Bytes(), &svcResp); err != nil {
		t.Fatal(err)
	}
	if len(svcResp.Data) != 3 || svcResp.Data[0] != "shared-gw" || svcResp.Data[1] != "svc-a" || svcResp.Data[2] != "svc-b" {
		t.Fatalf("merged services = %v", svcResp.Data)
	}

	// 2. Multi-namespace /api/v3/services fans out to both team-a and team-b.
	v3SvcReq := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vt/api/v3/services", nil)
	v3SvcRec := httptest.NewRecorder()
	h.ServeScoped(v3SvcRec, v3SvcReq, []string{"team-a", "team-b"}, false)
	if v3SvcRec.Code != http.StatusOK || !strings.Contains(v3SvcRec.Body.String(), "v3-a") || !strings.Contains(v3SvcRec.Body.String(), "v3-b") {
		t.Fatalf("v3 services fanout failed: %d %s", v3SvcRec.Code, v3SvcRec.Body.String())
	}

	// 3. Multi-namespace /api/traces fans out to both team-a and team-b and merges traces.
	trReq := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vt/api/traces", nil)
	trRec := httptest.NewRecorder()
	h.ServeScoped(trRec, trReq, []string{"team-a", "team-b"}, false)
	if trRec.Code != http.StatusOK || !strings.Contains(trRec.Body.String(), `"t1"`) || !strings.Contains(trRec.Body.String(), `"t2"`) {
		t.Fatalf("traces fanout failed: %d %s", trRec.Code, trRec.Body.String())
	}

	// 4. KindTraceByID on mixed trace strips victim span & process, returning only team-a.
	mixedReq := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vt/api/traces/mixed-trace", nil)
	mixedRec := httptest.NewRecorder()
	h.ServeScoped(mixedRec, mixedReq, []string{"team-a"}, false)
	if mixedRec.Code != http.StatusOK {
		t.Fatalf("mixed trace status=%d body=%s", mixedRec.Code, mixedRec.Body.String())
	}
	if strings.Contains(mixedRec.Body.String(), "s-victim") || strings.Contains(mixedRec.Body.String(), "victim") || !strings.Contains(mixedRec.Body.String(), "s-a") {
		t.Fatalf("mixed trace leaked foreign span/process: %s", mixedRec.Body.String())
	}

	// 5. KindTraceByID on foreign-only trace fails closed with 403 Forbidden.
	forReq := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vt/api/traces/foreign-only", nil)
	forRec := httptest.NewRecorder()
	h.ServeScoped(forRec, forReq, []string{"team-a"}, false)
	if forRec.Code != http.StatusForbidden {
		t.Fatalf("foreign-only trace status=%d, want 403", forRec.Code)
	}

	// 6. Multi-namespace /api/v3/traces merges single-JSON and multi-chunk NDJSON responses without dropping NDJSON.
	v3TrReq := httptest.NewRequest(http.MethodGet, "/proxy/globaldatasources/vt/api/v3/traces", nil)
	v3TrRec := httptest.NewRecorder()
	h.ServeScoped(v3TrRec, v3TrReq, []string{"team-a", "team-b"}, false)
	if v3TrRec.Code != http.StatusOK {
		t.Fatalf("v3 traces fanout status=%d body=%s", v3TrRec.Code, v3TrRec.Body.String())
	}
	v3Body := v3TrRec.Body.String()
	if !strings.Contains(v3Body, "v3-s1") || !strings.Contains(v3Body, "v3-s2") || !strings.Contains(v3Body, "v3-s3") {
		t.Fatalf("v3 traces fanout dropped spans: %s", v3Body)
	}
}

func TestFilterTraceResponseByNamespacesRejectsConflictingSpoofedAttributes(t *testing.T) {
	cases := []struct {
		name    string
		payload string
		wantOK  bool
	}{
		{
			name:    "jaeger span with spoofed namespace alongside foreign k8s.namespace.name",
			payload: `{"data":[{"traceID":"t1","spans":[{"spanID":"s1","processID":"p1","tags":[{"key":"k8s.namespace.name","value":"team-b"},{"key":"namespace","value":"team-a"}]}],"processes":{"p1":{"tags":[]}}}]}`,
			wantOK:  false,
		},
		{
			name:    "jaeger process with spoofed namespace alongside foreign kubernetes.pod_namespace",
			payload: `{"data":[{"traceID":"t2","spans":[{"spanID":"s1","processID":"p1","tags":[]}],"processes":{"p1":{"tags":[{"key":"namespace","value":"team-a"},{"key":"kubernetes.pod_namespace","value":"team-b"}]}}}]}`,
			wantOK:  false,
		},
		{
			name:    "jaeger span with non-string namespace attribute fails closed",
			payload: `{"data":[{"traceID":"t3","spans":[{"spanID":"s1","processID":"p1","tags":[{"key":"k8s.namespace.name","value":123},{"key":"namespace","value":"team-a"}]}],"processes":{"p1":{"tags":[]}}}]}`,
			wantOK:  false,
		},
		{
			name:    "jaeger span with consistent allowed namespace attributes succeeds",
			payload: `{"data":[{"traceID":"t4","spans":[{"spanID":"s1","processID":"p1","tags":[{"key":"k8s.namespace.name","value":"team-a"},{"key":"namespace","value":"team-a"}]}],"processes":{"p1":{"tags":[]}}}]}`,
			wantOK:  true,
		},
		{
			name:    "jaeger process foreign k8s.namespace.name with spoofed span namespace fails closed",
			payload: `{"data":[{"traceID":"t5","spans":[{"spanID":"s1","processID":"p1","tags":[{"key":"namespace","value":"team-a"}]}],"processes":{"p1":{"tags":[{"key":"k8s.namespace.name","value":"team-b"}]}}}]}`,
			wantOK:  false,
		},
		{
			name:    "otlp span with spoofed namespace alongside foreign k8s.namespace.name",
			payload: `{"resourceSpans":[{"resource":{"attributes":[]},"scopeSpans":[{"spans":[{"spanId":"s1","attributes":[{"key":"namespace","value":{"stringValue":"team-a"}},{"key":"k8s.namespace.name","value":{"stringValue":"team-b"}}]}]}]}]}`,
			wantOK:  false,
		},
		{
			name:    "otlp resource foreign k8s.namespace.name with spoofed span namespace fails closed",
			payload: `{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-b"}}]},"scopeSpans":[{"spans":[{"spanId":"s1","attributes":[{"key":"namespace","value":{"stringValue":"team-a"}}]}]}]}]}`,
			wantOK:  false,
		},
		{
			name:    "otlp resource with spoofed namespace alongside foreign kubernetes.namespace_name",
			payload: `{"resourceSpans":[{"resource":{"attributes":[{"key":"namespace","value":{"stringValue":"team-a"}},{"key":"kubernetes.namespace_name","value":{"stringValue":"team-b"}}]},"scopeSpans":[{"spans":[{"spanId":"s1","attributes":[]}]}]}]}`,
			wantOK:  false,
		},
		{
			name:    "otlp span with non-string namespace attribute fails closed",
			payload: `{"resourceSpans":[{"resource":{"attributes":[]},"scopeSpans":[{"spans":[{"spanId":"s1","attributes":[{"key":"namespace","value":{"stringValue":"team-a"}},{"key":"kubernetes.pod_namespace","value":{"intValue":"42"}}]}]}]}]}`,
			wantOK:  false,
		},
		{
			name:    "otlp span with consistent allowed attributes succeeds",
			payload: `{"resourceSpans":[{"resource":{"attributes":[{"key":"k8s.namespace.name","value":{"stringValue":"team-a"}},{"key":"namespace","value":{"stringValue":"team-a"}}]},"scopeSpans":[{"spans":[{"spanId":"s1","attributes":[]}]}]}]}`,
			wantOK:  true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, gotOK := FilterTraceResponseByNamespaces([]byte(tc.payload), []string{"team-a"})
			if gotOK != tc.wantOK {
				t.Errorf("FilterTraceResponseByNamespaces() ok = %v, want %v (payload=%s)", gotOK, tc.wantOK, tc.payload)
			}
		})
	}
}

func TestBuildLogsQLNamespaceFilterExprAntiSpoofing(t *testing.T) {
	expr := BuildLogsQLNamespaceFilterExpr([]string{"team-a", "team-b"})
	pat := `^(team-a|team-b)$`
	for _, field := range []string{"kubernetes.pod_namespace", "kubernetes.namespace_name", "namespace", "objectRef.namespace"} {
		wantPos := field + `:~"` + pat + `"`
		wantExcl := `(NOT ` + field + `:* OR ` + field + `:~"` + pat + `")`
		if !strings.Contains(expr, wantPos) {
			t.Errorf("missing positive clause %q in %s", wantPos, expr)
		}
		if !strings.Contains(expr, wantExcl) {
			t.Errorf("missing anti-spoofing exclusion clause %q in %s", wantExcl, expr)
		}
	}
}
