package promql

import (
	"strings"
	"testing"

	"github.com/prometheus/prometheus/promql/parser"
)

func TestScopeQueryAdversarialAndValidCases(t *testing.T) {
	tests := []struct {
		name       string
		expr       string
		namespaces []string
		wantSubstr []string
		wantErr    bool
	}{
		{
			name:       "bare metric single ns",
			expr:       `up`,
			namespaces: []string{"team-a"},
			wantSubstr: []string{`up{namespace="team-a"}`},
		},
		{
			name:       "bare metric multi ns",
			expr:       `up`,
			namespaces: []string{"team-a", "team-b"},
			wantSubstr: []string{`up{namespace=~"^(team-a|team-b)$"}`},
		},
		{
			// Valid PromQL: `(up)` here is the group_left label list and `up` after it is the RHS selector.
			// The old njs regex rewriter skipped the parenthesised token and left the RHS unscoped.
			name:       "group_left (up) AST bypass",
			expr:       `vector(1) * on() group_left (up) up`,
			namespaces: []string{"team-a"},
			wantSubstr: []string{`up{namespace="team-a"}`},
		},
		{
			name:       "parenthesized group_left (up) AST bypass",
			expr:       `(vector(1) * on() group_left (up) up)`,
			namespaces: []string{"team-a"},
			wantSubstr: []string{`up{namespace="team-a"}`},
		},
		{
			name:       "dangling group_left label list without RHS fails closed",
			expr:       `vector(1) + on() group_left (up)`,
			namespaces: []string{"team-a"},
			wantErr:    true,
		},
		{
			name:       "legitimate group_left with label list",
			expr:       `kube_pod_status_phase * on(pod) group_left(node) kube_pod_info`,
			namespaces: []string{"team-a"},
			wantSubstr: []string{
				`kube_pod_status_phase{namespace="team-a"}`,
				`group_left (node)`,
				`kube_pod_info{namespace="team-a"}`,
			},
		},
		{
			// Valid PromQL: a subquery must be wrapped in a *_over_time function before aggregating.
			name:       "subquery and aggregation",
			expr:       `sum by (pod) (max_over_time(rate(http_requests_total{status="200"}[5m])[1h:1m]))`,
			namespaces: []string{"team-a"},
			wantSubstr: []string{`http_requests_total{namespace="team-a",status="200"}`},
		},
		{
			name:       "aggregation over a range vector fails closed",
			expr:       `sum by (pod) (rate(http_requests_total{status="200"}[5m])[1h:1m])`,
			namespaces: []string{"team-a"},
			wantErr:    true,
		},
		{
			name:       "ignoring and binary rhs",
			expr:       `metric_a / ignoring(instance) metric_b`,
			namespaces: []string{"team-a"},
			wantSubstr: []string{`metric_a{namespace="team-a"}`, `metric_b{namespace="team-a"}`},
		},
		{
			name:       "comment and string literal unaffected",
			expr:       "# up\nlabel_replace(up, \"dst\", \"up\", \"src\", \"(.*)\")",
			namespaces: []string{"team-a"},
			wantSubstr: []string{`label_replace(up{namespace="team-a"}`},
		},
		{
			name:       "cross-tenant explicit namespace intersected",
			expr:       `up{namespace="kube-system"}`,
			namespaces: []string{"team-a"},
			wantSubstr: []string{`namespace="kube-system"`, `namespace="team-a"`},
		},
		{
			name:       "empty namespace fails closed to sentinel",
			expr:       `up`,
			namespaces: nil,
			wantSubstr: []string{`up{namespace="__no_workspace_assigned__"}`},
		},
		{
			name:       "malformed PromQL fails closed",
			expr:       `sum(rate(up[5m`,
			namespaces: []string{"team-a"},
			wantErr:    true,
		},
		{
			name:       "empty PromQL fails closed",
			expr:       `   `,
			namespaces: []string{"team-a"},
			wantErr:    true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ScopeQuery(tc.expr, tc.namespaces)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error for %q, got %q", tc.expr, got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error for %q: %v", tc.expr, err)
			}
			// Verify rewritten output is still valid PromQL and EVERY VectorSelector carries the namespace matcher.
			parsed, parseErr := parser.NewParser(parser.Options{}).ParseExpr(got)
			if parseErr != nil {
				t.Fatalf("rewritten PromQL %q failed to re-parse: %v", got, parseErr)
			}
			wantMatcher, _ := NamespaceMatcher(tc.namespaces)
			parser.Inspect(parsed, func(n parser.Node, _ []parser.Node) error {
				if vs, ok := n.(*parser.VectorSelector); ok {
					if !hasExactMatcher(vs.LabelMatchers, wantMatcher) {
						t.Errorf("VectorSelector %q missing enforced matcher %s", vs.String(), wantMatcher.String())
					}
				}
				return nil
			})
			for _, sub := range tc.wantSubstr {
				if !strings.Contains(got, sub) {
					t.Errorf("ScopeQuery(%q) = %q, missing substring %q", tc.expr, got, sub)
				}
			}
		})
	}
}

func TestScopeMatchSelector(t *testing.T) {
	cases := []struct {
		in      string
		ns      []string
		want    string
		wantErr bool
	}{
		{in: `up`, ns: []string{"team-a"}, want: `up{namespace="team-a"}`},
		{in: `{__name__=~".+"}`, ns: []string{"team-a"}, want: `{__name__=~".+",namespace="team-a"}`},
		{in: `{__name__=~".*"}`, ns: []string{"team-a", "team-b"}, want: `{__name__=~".*",namespace=~"^(team-a|team-b)$"}`},
		{in: `http_requests_total{job="api"}`, ns: []string{"team-a"}, want: `http_requests_total{job="api",namespace="team-a"}`},
		{in: `bad{selector`, ns: []string{"team-a"}, wantErr: true},
		{in: ``, ns: []string{"team-a"}, wantErr: true},
	}

	for _, tc := range cases {
		got, err := ScopeMatchSelector(tc.in, tc.ns)
		if tc.wantErr {
			if err == nil {
				t.Errorf("ScopeMatchSelector(%q): expected error, got %q", tc.in, got)
			}
			continue
		}
		if err != nil {
			t.Errorf("ScopeMatchSelector(%q): unexpected error: %v", tc.in, err)
			continue
		}
		if got != tc.want {
			t.Errorf("ScopeMatchSelector(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
