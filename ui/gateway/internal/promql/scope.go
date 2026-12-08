package promql

import (
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/prometheus/prometheus/model/labels"
	"github.com/prometheus/prometheus/promql/parser"

	"observability/bff/internal/workspace"
)

// NamespaceMatcher builds a Prometheus label matcher for the allowed namespaces.
// If namespaces is empty, it fails closed to workspace.NoWorkspaceSentinel.
func NamespaceMatcher(namespaces []string) (*labels.Matcher, error) {
	cleaned := normalizeNamespaces(namespaces)
	if len(cleaned) == 1 {
		return labels.NewMatcher(labels.MatchEqual, "namespace", cleaned[0])
	}
	escaped := make([]string, len(cleaned))
	for i, ns := range cleaned {
		escaped[i] = regexp.QuoteMeta(ns)
	}
	pattern := "^(" + strings.Join(escaped, "|") + ")$"
	return labels.NewMatcher(labels.MatchRegexp, "namespace", pattern)
}

// NamespaceMatcherString returns the textual matcher snippet, e.g. `namespace="team-a"` or `namespace=~"^(team-a|team-b)$"`.
func NamespaceMatcherString(namespaces []string) (string, error) {
	m, err := NamespaceMatcher(namespaces)
	if err != nil {
		return "", err
	}
	return m.String(), nil
}

// ScopeQuery parses a PromQL expression using the official Prometheus PromQL AST parser
// and injects the namespace label matcher into EVERY VectorSelector in the AST.
// Fails closed on any empty or syntactically invalid PromQL expression.
func ScopeQuery(expr string, namespaces []string) (string, error) {
	trimmed := strings.TrimSpace(expr)
	if trimmed == "" {
		return "", errors.New("empty PromQL expression")
	}

	nsMatcher, err := NamespaceMatcher(namespaces)
	if err != nil {
		return "", fmt.Errorf("build namespace matcher: %w", err)
	}

	parsed, err := parser.NewParser(parser.Options{}).ParseExpr(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid PromQL expression: %w", err)
	}

	parser.Inspect(parsed, func(node parser.Node, _ []parser.Node) error {
		if vs, ok := node.(*parser.VectorSelector); ok {
			if !hasExactMatcher(vs.LabelMatchers, nsMatcher) {
				vs.LabelMatchers = append(vs.LabelMatchers, nsMatcher)
			}
		}
		return nil
	})

	return parsed.String(), nil
}

// ScopeMatchSelector parses a PromQL series selector (as used in `match[]`) and injects the namespace matcher.
// Fails closed on empty or invalid selectors.
func ScopeMatchSelector(selector string, namespaces []string) (string, error) {
	trimmed := strings.TrimSpace(selector)
	if trimmed == "" {
		return "", errors.New("empty match[] selector")
	}

	nsMatcher, err := NamespaceMatcher(namespaces)
	if err != nil {
		return "", fmt.Errorf("build namespace matcher: %w", err)
	}

	matchers, err := parser.NewParser(parser.Options{}).ParseMetricSelector(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid match[] selector: %w", err)
	}

	if !hasExactMatcher(matchers, nsMatcher) {
		matchers = append(matchers, nsMatcher)
	}

	// Render cleanly using VectorSelector formatting (e.g. `up{namespace="team-a"}` or `{__name__=~".+",namespace="team-a"}`).
	var metricName string
	for _, m := range matchers {
		if m.Name == labels.MetricName && m.Type == labels.MatchEqual {
			metricName = m.Value
			break
		}
	}
	vs := &parser.VectorSelector{
		Name:          metricName,
		LabelMatchers: matchers,
	}
	return vs.String(), nil
}

func hasExactMatcher(matchers []*labels.Matcher, target *labels.Matcher) bool {
	for _, m := range matchers {
		if m.Type == target.Type && m.Name == target.Name && m.Value == target.Value {
			return true
		}
	}
	return false
}

func normalizeNamespaces(namespaces []string) []string {
	seen := make(map[string]struct{}, len(namespaces))
	out := make([]string, 0, len(namespaces))
	for _, ns := range namespaces {
		trimmed := strings.TrimSpace(ns)
		if trimmed == "" {
			continue
		}
		if _, ok := seen[trimmed]; !ok {
			seen[trimmed] = struct{}{}
			out = append(out, trimmed)
		}
	}
	if len(out) == 0 {
		return []string{workspace.NoWorkspaceSentinel}
	}
	return out
}
