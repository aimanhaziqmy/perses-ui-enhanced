package config

import (
	"errors"
	"fmt"
	"math"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	DefaultListenAddr            = ":8080"
	DefaultStaticDir             = "/usr/share/nginx/html"
	DefaultPersesUpstream        = "http://perses:8080"
	DefaultTrustedProxyCIDRs     = "127.0.0.1/32,::1/128"
	DefaultWorkspaceAPIPath      = "/api/v1/namespaces"
	DefaultWorkspaceSyncInterval = 30 * time.Second
	DefaultSharesSecretName      = "perses-ui-public-shares"
	DefaultRateLimitRPS          = 10.0
	defaultK8sNamespaceFile      = "/var/run/secrets/kubernetes.io/serviceaccount/namespace"
)

// Config holds all runtime settings for the Perses UI BFF gateway.
type Config struct {
	ListenAddr string
	StaticDir  string

	PersesUpstream    *url.URL
	TrustedProxyCIDRs []netip.Prefix

	WorkspaceIsolationEnabled bool
	WorkspaceAPIPath          string
	WorkspaceSyncInterval     time.Duration

	BFFPersesUsername string
	BFFPersesPassword string

	SharesSecretName string
	SharesNamespace  string
	SharesFilePath   string

	OIDCEndSessionURL         string
	OIDCClientID              string
	OIDCPostLogoutRedirectURI string

	AllowedOrigins      []string
	RateLimitResolveRPS float64
	RateLimitAuthRPS    float64
	AuditLogPath        string
}

// Load reads configuration from process environment variables.
func Load() (*Config, error) {
	return LoadFromLookup(os.LookupEnv, defaultK8sNamespaceFile)
}

// LoadFromLookup loads configuration using an injectable env lookup and K8s namespace path for testability.
func LoadFromLookup(lookup func(string) (string, bool), k8sNamespaceFile string) (*Config, error) {
	getEnv := func(key, fallback string) string {
		if v, ok := lookup(key); ok {
			trimmed := strings.TrimSpace(v)
			if trimmed != "" {
				return trimmed
			}
		}
		return fallback
	}

	upstreamRaw := getEnv("PERSES_UPSTREAM", DefaultPersesUpstream)
	upstreamURL, err := NormalizeUpstreamURL(upstreamRaw)
	if err != nil {
		return nil, fmt.Errorf("invalid PERSES_UPSTREAM %q: %w", upstreamRaw, err)
	}

	cidrsRaw := getEnv("TRUSTED_PROXY_CIDRS", DefaultTrustedProxyCIDRs)
	trustedCIDRs, err := ParseCIDRs(cidrsRaw)
	if err != nil {
		return nil, fmt.Errorf("invalid TRUSTED_PROXY_CIDRS %q: %w", cidrsRaw, err)
	}

	isolationEnabled := false
	if raw, ok := lookup("WORKSPACE_ISOLATION_ENABLED"); ok && strings.TrimSpace(raw) != "" {
		parsed, parseErr := strconv.ParseBool(strings.TrimSpace(raw))
		if parseErr != nil {
			return nil, fmt.Errorf("invalid WORKSPACE_ISOLATION_ENABLED %q: %w", raw, parseErr)
		}
		isolationEnabled = parsed
	}

	syncInterval := DefaultWorkspaceSyncInterval
	if raw, ok := lookup("WORKSPACE_SYNC_INTERVAL"); ok && strings.TrimSpace(raw) != "" {
		parsed, parseErr := time.ParseDuration(strings.TrimSpace(raw))
		if parseErr != nil || parsed <= 0 {
			return nil, fmt.Errorf("invalid WORKSPACE_SYNC_INTERVAL %q: must be positive duration", raw)
		}
		syncInterval = parsed
	}

	workspaceAPIPath := getEnv("WORKSPACE_API_PATH", DefaultWorkspaceAPIPath)
	if !strings.HasPrefix(workspaceAPIPath, "/") {
		workspaceAPIPath = "/" + workspaceAPIPath
	}

	bffPassword := ""
	if raw, ok := lookup("BFF_PERSES_PASSWORD"); ok && raw != "" {
		bffPassword = raw
	} else if filePath, ok := lookup("BFF_PERSES_PASSWORD_FILE"); ok && strings.TrimSpace(filePath) != "" {
		data, readErr := os.ReadFile(strings.TrimSpace(filePath))
		if readErr != nil {
			return nil, fmt.Errorf("read BFF_PERSES_PASSWORD_FILE %q: %w", filePath, readErr)
		}
		bffPassword = strings.TrimRight(string(data), "\r\n")
	}

	sharesNamespace := getEnv("SHARES_NAMESPACE", "")
	if sharesNamespace == "" && k8sNamespaceFile != "" {
		if nsBytes, readErr := os.ReadFile(k8sNamespaceFile); readErr == nil {
			sharesNamespace = strings.TrimSpace(string(nsBytes))
		}
	}

	allowedOrigins, err := ParseOrigins(getEnv("ALLOWED_ORIGINS", ""))
	if err != nil {
		return nil, fmt.Errorf("invalid ALLOWED_ORIGINS: %w", err)
	}

	resolveRPS, err := parseNonNegFloat(lookup, "RATE_LIMIT_RESOLVE_RPS", DefaultRateLimitRPS)
	if err != nil {
		return nil, err
	}
	authRPS, err := parseNonNegFloat(lookup, "RATE_LIMIT_AUTH_RPS", DefaultRateLimitRPS)
	if err != nil {
		return nil, err
	}

	return &Config{
		ListenAddr:                getEnv("LISTEN_ADDR", DefaultListenAddr),
		StaticDir:                 getEnv("STATIC_DIR", DefaultStaticDir),
		PersesUpstream:            upstreamURL,
		TrustedProxyCIDRs:         trustedCIDRs,
		WorkspaceIsolationEnabled: isolationEnabled,
		WorkspaceAPIPath:          workspaceAPIPath,
		WorkspaceSyncInterval:     syncInterval,
		BFFPersesUsername:         getEnv("BFF_PERSES_USERNAME", ""),
		BFFPersesPassword:         bffPassword,
		SharesSecretName:          getEnv("SHARES_SECRET_NAME", DefaultSharesSecretName),
		SharesNamespace:           sharesNamespace,
		SharesFilePath:            getEnv("SHARES_FILE_PATH", ""),
		OIDCEndSessionURL:         getEnv("OIDC_END_SESSION_URL", ""),
		OIDCClientID:              getEnv("OIDC_CLIENT_ID", ""),
		OIDCPostLogoutRedirectURI: getEnv("OIDC_POST_LOGOUT_REDIRECT_URI", ""),
		AllowedOrigins:            allowedOrigins,
		RateLimitResolveRPS:       resolveRPS,
		RateLimitAuthRPS:          authRPS,
		AuditLogPath:              getEnv("AUDIT_LOG_PATH", ""),
	}, nil
}

// NormalizeUpstreamURL ensures scheme-less hosts (e.g. "perses:8080") are normalized to "http://perses:8080".
func NormalizeUpstreamURL(raw string) (*url.URL, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, errors.New("upstream URL is empty")
	}
	if !strings.Contains(trimmed, "://") {
		trimmed = "http://" + trimmed
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return nil, err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, fmt.Errorf("unsupported scheme %q", u.Scheme)
	}
	if u.Host == "" {
		return nil, errors.New("upstream host is empty")
	}
	u.Path = strings.TrimRight(u.Path, "/")
	return u, nil
}

// ParseCIDRs parses a comma-separated list of CIDRs or bare IP addresses into netip.Prefix entries.
func ParseCIDRs(csv string) ([]netip.Prefix, error) {
	var prefixes []netip.Prefix
	for _, part := range strings.Split(csv, ",") {
		item := strings.TrimSpace(part)
		if item == "" {
			continue
		}
		if strings.Contains(item, "/") {
			p, err := netip.ParsePrefix(item)
			if err != nil {
				return nil, fmt.Errorf("parse CIDR %q: %w", item, err)
			}
			prefixes = append(prefixes, p)
			continue
		}
		addr, err := netip.ParseAddr(item)
		if err != nil {
			return nil, fmt.Errorf("parse IP %q: %w", item, err)
		}
		prefixes = append(prefixes, netip.PrefixFrom(addr.Unmap(), addr.Unmap().BitLen()))
	}
	return prefixes, nil
}

// ParseOrigins parses a comma-separated list of allowed origins (scheme://host[:port]).
func ParseOrigins(csv string) ([]string, error) {
	if strings.TrimSpace(csv) == "" {
		return nil, nil
	}
	seen := make(map[string]struct{})
	var out []string
	for _, part := range strings.Split(csv, ",") {
		item := strings.TrimSpace(part)
		if item == "" {
			continue
		}
		u, err := url.Parse(item)
		if err != nil {
			return nil, fmt.Errorf("parse origin %q: %w", item, err)
		}
		scheme := strings.ToLower(u.Scheme)
		host := strings.ToLower(u.Host)
		if (scheme != "http" && scheme != "https") || host == "" {
			return nil, fmt.Errorf("origin %q must have http/https scheme and host", item)
		}
		norm := scheme + "://" + host
		if _, dup := seen[norm]; !dup {
			seen[norm] = struct{}{}
			out = append(out, norm)
		}
	}
	return out, nil
}

func parseNonNegFloat(lookup func(string) (string, bool), key string, fallback float64) (float64, error) {
	raw, ok := lookup(key)
	if !ok || strings.TrimSpace(raw) == "" {
		return fallback, nil
	}
	v, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
		return 0, fmt.Errorf("invalid %s %q: must be non-negative number", key, raw)
	}
	return v, nil
}
