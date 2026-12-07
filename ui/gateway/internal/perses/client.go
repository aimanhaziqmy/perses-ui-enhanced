package perses

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"
)

var (
	ErrConflictingCredentials = errors.New("conflicting authentication credentials: provide either Cookie or Authorization Bearer, not both")
	ErrUnauthenticated        = errors.New("unauthenticated")
	ErrForbidden              = errors.New("forbidden")
	ErrUpstreamUnavailable    = errors.New("perses upstream unavailable")
)

// AllAppViewKeys matches ui/src/lib/api/viewPermissions.ts ALL_APP_VIEW_KEYS.
var AllAppViewKeys = []string{
	"dashboards",
	"metrics",
	"logs",
	"traces",
	"alerts",
	"events",
	"hosts",
	"datasources",
	"users",
	"roles",
	"settings",
	"about",
}

var validViewKeySet = func() map[string]struct{} {
	m := make(map[string]struct{}, len(AllAppViewKeys))
	for _, k := range AllAppViewKeys {
		m[k] = struct{}{}
	}
	return m
}()

// DefaultRoleViewPermissions matches ui/src/lib/api/viewPermissions.ts.
func DefaultRoleViewPermissions() RoleViewPermissionsConfig {
	return RoleViewPermissionsConfig{
		Roles: map[string][]string{
			"admin":    append([]string(nil), AllAppViewKeys...),
			"editor":   {"dashboards", "metrics", "logs", "traces", "alerts", "events", "hosts", "datasources", "about"},
			"operator": {"dashboards", "metrics", "logs", "traces", "alerts", "events", "hosts", "datasources", "about"},
			"viewer":   {"dashboards", "metrics", "logs", "traces", "alerts", "events", "about"},
			"guest":    {},
		},
	}
}

// SiteBrandingConfig matches ui/src/lib/api/branding.ts.
type SiteBrandingConfig struct {
	AppName     string `json:"appName"`
	AppSubtitle string `json:"appSubtitle"`
	OrgName     string `json:"orgName"`
	LogoURL     string `json:"logoUrl"`
	LogoText    string `json:"logoText"`
}

// DefaultSiteBranding matches ui/src/lib/api/branding.ts DEFAULT_SITE_BRANDING.
var DefaultSiteBranding = SiteBrandingConfig{
	AppName:     "Perses",
	AppSubtitle: "Observability · Metrics, Traces & Logs",
	OrgName:     "Observability",
	LogoURL:     "",
	LogoText:    "P",
}

// RoleViewPermissionsConfig matches ui/src/lib/api/viewPermissions.ts.
type RoleViewPermissionsConfig struct {
	Roles map[string][]string `json:"roles"`
}

// FrontendConfig represents the relevant subset of Perses GET /api/config.
type FrontendConfig struct {
	Security struct {
		EnableAuth bool `json:"enable_auth"`
		Readonly   bool `json:"readonly"`
	} `json:"security"`
}

// PermissionRule represents a single Perses permission rule entry.
type PermissionRule struct {
	Scopes  []string `json:"scopes"`
	Actions []string `json:"actions"`
}

// PermissionsMap maps project name (or "*") to permission rules.
type PermissionsMap map[string][]PermissionRule

// GlobalRoleBinding matches Perses /api/v1/globalrolebindings entries.
type GlobalRoleBinding struct {
	Metadata struct {
		Name string `json:"name"`
	} `json:"metadata"`
	Spec struct {
		Role     string `json:"role"`
		Subjects []struct {
			Kind string `json:"kind"`
			Name string `json:"name"`
		} `json:"subjects"`
	} `json:"spec"`
}

type globalVariableResource struct {
	Spec struct {
		Kind string `json:"kind"`
		Spec struct {
			Value string `json:"value"`
		} `json:"spec"`
	} `json:"spec"`
}

type persesUserResource struct {
	Spec struct {
		FirstName      string `json:"firstName"`
		LastName       string `json:"lastName"`
		OAuthProviders []struct {
			Issuer  string `json:"issuer"`
			Email   string `json:"email"`
			Subject string `json:"subject"`
		} `json:"oauthProviders"`
	} `json:"spec"`
}

// Identity holds the server-verified caller identity, roles, views, and workspace aliases.
type Identity struct {
	Authenticated bool     `json:"authenticated"`
	AuthEnabled   bool     `json:"authEnabled"`
	Username      string   `json:"username"`
	Sub           string   `json:"sub"`
	IsSiteAdmin   bool     `json:"isSiteAdmin"`
	Roles         []string `json:"roles"`
	AllowedViews  []string `json:"allowedViews"`
	Subjects      []string `json:"-"`
	CredHash      string   `json:"-"`
}

// CallerCredentials represents the single unambiguous auth credential extracted from a request.
type CallerCredentials struct {
	Kind           string // "bearer", "cookie", "trusted-proxy", ""
	CandidateActor string
	CandidateSub   string
	BearerHeader   string
	CookieHeader   string
	ProxyUser      string
	ProxyHeaderKey string
	CredHash       string
}

type cacheEntry[T any] struct {
	val       T
	expiresAt time.Time
	valid     bool
}

type identityCacheEntry struct {
	identity  *Identity
	expiresAt time.Time
}

// Options configures the Perses BFF client.
type Options struct {
	UpstreamURL     *url.URL
	HTTPClient      *http.Client
	ServiceUsername string
	ServicePassword string
	IdentityTTL     time.Duration
	MetadataTTL     time.Duration
	Now             func() time.Time
}

// Client handles service-account calls, metadata caching, and authoritative caller verification.
type Client struct {
	baseURL         *url.URL
	httpClient      *http.Client
	serviceUsername string
	servicePassword string
	identityTTL     time.Duration
	metadataTTL     time.Duration
	now             func() time.Time

	saMu           sync.Mutex
	saAccessToken  string
	saRefreshToken string
	saCookies      []*http.Cookie
	saLoggedIn     bool

	metaMu       sync.RWMutex
	cfgCache     cacheEntry[*FrontendConfig]
	rbCache      cacheEntry[[]GlobalRoleBinding]
	brandCache   cacheEntry[SiteBrandingConfig]
	viewsCache   cacheEntry[RoleViewPermissionsConfig]

	idMu    sync.RWMutex
	idCache map[string]identityCacheEntry
}

// NewClient constructs a Perses client.
func NewClient(opts Options) *Client {
	hc := opts.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: 15 * time.Second}
	}
	idTTL := opts.IdentityTTL
	if idTTL <= 0 {
		idTTL = 15 * time.Second
	}
	metaTTL := opts.MetadataTTL
	if metaTTL <= 0 {
		metaTTL = 30 * time.Second
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	return &Client{
		baseURL:         opts.UpstreamURL,
		httpClient:      hc,
		serviceUsername: strings.TrimSpace(opts.ServiceUsername),
		servicePassword: opts.ServicePassword,
		identityTTL:     idTTL,
		metadataTTL:     metaTTL,
		now:             nowFn,
		idCache:         make(map[string]identityCacheEntry),
	}
}

// UpstreamURL returns the configured Perses upstream URL.
func (c *Client) UpstreamURL() *url.URL {
	return c.baseURL
}

// IsAdminPermissions strictly checks for global wildcard scope "*" AND wildcard action "*".
func IsAdminPermissions(perms PermissionsMap) bool {
	if perms == nil {
		return false
	}
	globalRules, ok := perms["*"]
	if !ok {
		return false
	}
	for _, rule := range globalRules {
		hasStarScope := false
		for _, s := range rule.Scopes {
			if s == "*" {
				hasStarScope = true
				break
			}
		}
		if !hasStarScope {
			continue
		}
		for _, a := range rule.Actions {
			if a == "*" {
				return true
			}
		}
	}
	return false
}

// NormalizeBranding matches ui/src/lib/api/branding.ts normalizeBranding.
func NormalizeBranding(raw SiteBrandingConfig) SiteBrandingConfig {
	out := SiteBrandingConfig{
		AppName:     strings.TrimSpace(raw.AppName),
		AppSubtitle: strings.TrimSpace(raw.AppSubtitle),
		OrgName:     strings.TrimSpace(raw.OrgName),
		LogoURL:     strings.TrimSpace(raw.LogoURL),
		LogoText:    strings.TrimSpace(raw.LogoText),
	}
	if out.AppName == "" {
		out.AppName = DefaultSiteBranding.AppName
	}
	if out.AppSubtitle == "" {
		out.AppSubtitle = DefaultSiteBranding.AppSubtitle
	}
	if out.OrgName == "" {
		out.OrgName = DefaultSiteBranding.OrgName
	}
	if out.LogoText == "" {
		out.LogoText = DefaultSiteBranding.LogoText
	}
	runes := []rune(out.LogoText)
	if len(runes) > 2 {
		out.LogoText = string(runes[:2])
	}
	return out
}

// NormalizeRoleViewPermissions matches ui/src/lib/api/viewPermissions.ts normalizeRoleViewPermissions.
func NormalizeRoleViewPermissions(raw *RoleViewPermissionsConfig) RoleViewPermissionsConfig {
	defaults := DefaultRoleViewPermissions()
	nextRoles := make(map[string][]string, len(defaults.Roles))

	if raw != nil && raw.Roles != nil {
		for roleName, viewList := range raw.Roles {
			trimmed := strings.TrimSpace(roleName)
			if trimmed == "" {
				continue
			}
			nextRoles[trimmed] = sanitizeViewList(viewList)
		}
	}

	for defRole, defViews := range defaults.Roles {
		if _, exists := nextRoles[defRole]; !exists {
			nextRoles[defRole] = append([]string(nil), defViews...)
		}
	}

	// Enforce: admin always retains Site Settings to prevent lockout.
	adminViews := nextRoles["admin"]
	hasSettings := false
	for _, v := range adminViews {
		if v == "settings" {
			hasSettings = true
			break
		}
	}
	if !hasSettings {
		adminViews = append(adminViews, "settings")
	}
	nextRoles["admin"] = adminViews

	return RoleViewPermissionsConfig{Roles: nextRoles}
}

func sanitizeViewList(views []string) []string {
	seen := make(map[string]struct{}, len(views))
	out := make([]string, 0, len(views))
	for _, v := range views {
		if _, valid := validViewKeySet[v]; !valid {
			continue
		}
		if _, dup := seen[v]; !dup {
			seen[v] = struct{}{}
			out = append(out, v)
		}
	}
	return out
}

// ResolveUserRolesFromBindings matches ui/src/lib/api/viewPermissions.ts resolveUserRolesFromBindings.
func ResolveUserRolesFromBindings(username, sub string, bindings []GlobalRoleBinding, isSiteAdmin bool) []string {
	roleSet := make(map[string]struct{})
	roles := make([]string, 0)
	addRole := func(r string) {
		if r == "" {
			return
		}
		if _, exists := roleSet[r]; !exists {
			roleSet[r] = struct{}{}
			roles = append(roles, r)
		}
	}

	lowerUser := strings.ToLower(strings.TrimSpace(username))
	lowerSub := strings.ToLower(strings.TrimSpace(sub))

	for _, b := range bindings {
		matched := false
		for _, subj := range b.Spec.Subjects {
			if subj.Kind != "User" {
				continue
			}
			sName := strings.ToLower(strings.TrimSpace(subj.Name))
			if (lowerUser != "" && sName == lowerUser) || (lowerSub != "" && sName == lowerSub) {
				matched = true
				break
			}
		}
		if matched && strings.TrimSpace(b.Spec.Role) != "" {
			addRole(strings.TrimSpace(b.Spec.Role))
		}
	}

	if isSiteAdmin {
		addRole("admin")
	}
	if len(roles) == 0 {
		addRole("viewer")
	}
	return roles
}

// GetAllowedViewsForUser matches ui/src/lib/api/viewPermissions.ts getAllowedViewsForUser.
func GetAllowedViewsForUser(cfg RoleViewPermissionsConfig, userRoles []string, isSiteAdmin bool) []string {
	allowedSet := make(map[string]struct{})
	matchedAny := false

	// Build deterministic case-insensitive lookup.
	lowerKeys := make(map[string]string, len(cfg.Roles))
	sortedRoleKeys := make([]string, 0, len(cfg.Roles))
	for k := range cfg.Roles {
		sortedRoleKeys = append(sortedRoleKeys, k)
	}
	sort.Strings(sortedRoleKeys)
	for _, k := range sortedRoleKeys {
		lk := strings.ToLower(k)
		if _, exists := lowerKeys[lk]; !exists {
			lowerKeys[lk] = k
		}
	}

	for _, role := range userRoles {
		if views, ok := cfg.Roles[role]; ok {
			matchedAny = true
			for _, v := range views {
				allowedSet[v] = struct{}{}
			}
			continue
		}
		if mappedKey, ok := lowerKeys[strings.ToLower(role)]; ok {
			matchedAny = true
			for _, v := range cfg.Roles[mappedKey] {
				allowedSet[v] = struct{}{}
			}
		}
	}

	if !matchedAny {
		var fallback []string
		if isSiteAdmin {
			fallback = AllAppViewKeys
		} else if v, ok := cfg.Roles["viewer"]; ok {
			fallback = v
		} else {
			fallback = DefaultRoleViewPermissions().Roles["viewer"]
		}
		for _, v := range fallback {
			allowedSet[v] = struct{}{}
		}
	}

	hasAdminRole := isSiteAdmin
	for _, r := range userRoles {
		if strings.EqualFold(r, "admin") {
			hasAdminRole = true
			break
		}
	}
	if hasAdminRole {
		allowedSet["settings"] = struct{}{}
	}

	// Preserve canonical AllAppViewKeys order.
	out := make([]string, 0, len(allowedSet))
	for _, k := range AllAppViewKeys {
		if _, ok := allowedSet[k]; ok {
			out = append(out, k)
		}
	}
	return out
}

// ExtractCallerCredentials parses auth credentials and rejects conflicting Cookie + Bearer combinations.
func ExtractCallerCredentials(r *http.Request, trustedProxy bool) (*CallerCredentials, error) {
	if r == nil {
		return &CallerCredentials{}, nil
	}

	authValues := r.Header.Values("Authorization")
	if len(authValues) > 1 {
		return nil, ErrConflictingCredentials
	}
	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	hasBearer := len(authHeader) > 7 && strings.EqualFold(authHeader[:7], "Bearer ")
	bearerToken := ""
	if hasBearer {
		bearerToken = strings.TrimSpace(authHeader[7:])
		if bearerToken == "" {
			hasBearer = false
		}
	}

	var jwtPayloadCookie, jwtSigCookie, jwtRefreshCookie string
	var payloadCount, sigCount, refreshCount int
	for _, c := range r.Cookies() {
		switch c.Name {
		case "jwtPayload":
			payloadCount++
			jwtPayloadCookie = c.Value
		case "jwtSignature":
			sigCount++
			jwtSigCookie = c.Value
		case "jwtRefreshToken":
			refreshCount++
			jwtRefreshCookie = c.Value
		}
	}
	if payloadCount > 1 || sigCount > 1 || refreshCount > 1 {
		return nil, ErrConflictingCredentials
	}
	hasAuthCookie := jwtPayloadCookie != "" || jwtSigCookie != "" || jwtRefreshCookie != ""

	if hasBearer && hasAuthCookie {
		return nil, ErrConflictingCredentials
	}

	var proxyUser, proxyHeaderKey string
	if trustedProxy {
		for _, hk := range []string{"X-Forwarded-User", "X-Auth-Request-Preferred-Username", "X-Auth-Request-User"} {
			if v := strings.TrimSpace(r.Header.Get(hk)); v != "" {
				proxyUser = v
				proxyHeaderKey = hk
				break
			}
		}
	}

	if hasBearer {
		actor, sub := parseJWTActorAndSub(bearerToken)
		if !isValidActorName(actor) {
			return nil, ErrUnauthenticated
		}
		if proxyUser != "" && !strings.EqualFold(actor, proxyUser) && (sub == "" || !strings.EqualFold(sub, proxyUser)) {
			return nil, ErrConflictingCredentials
		}
		credHash := hashCredential("bearer", bearerToken)
		return &CallerCredentials{
			Kind:           "bearer",
			CandidateActor: actor,
			CandidateSub:   sub,
			BearerHeader:   "Bearer " + bearerToken,
			CredHash:       credHash,
		}, nil
	}

	if hasAuthCookie {
		actor, sub := parseJWTActorAndSub(jwtPayloadCookie)
		if !isValidActorName(actor) {
			return nil, ErrUnauthenticated
		}
		if proxyUser != "" && !strings.EqualFold(actor, proxyUser) && (sub == "" || !strings.EqualFold(sub, proxyUser)) {
			return nil, ErrConflictingCredentials
		}
		rawCookie := r.Header.Get("Cookie")
		credHash := hashCredential("cookie", jwtPayloadCookie+"."+jwtSigCookie)
		return &CallerCredentials{
			Kind:           "cookie",
			CandidateActor: actor,
			CandidateSub:   sub,
			CookieHeader:   rawCookie,
			CredHash:       credHash,
		}, nil
	}

	if proxyUser != "" {
		if !isValidActorName(proxyUser) {
			return nil, ErrUnauthenticated
		}
		credHash := hashCredential("proxy", proxyUser, proxyHeaderKey)
		return &CallerCredentials{
			Kind:           "trusted-proxy",
			CandidateActor: proxyUser,
			CandidateSub:   proxyUser,
			ProxyUser:      proxyUser,
			ProxyHeaderKey: proxyHeaderKey,
			CredHash:       credHash,
		}, nil
	}

	return &CallerCredentials{}, nil
}

// ExtractUnverifiedActor extracts a best-effort actor label for audit logging only.
// Never use this for authorization decisions.
func ExtractUnverifiedActor(r *http.Request, trustedProxy bool) string {
	creds, err := ExtractCallerCredentials(r, trustedProxy)
	if err != nil || creds == nil {
		return "anonymous"
	}
	if creds.CandidateActor != "" {
		return creds.CandidateActor
	}
	if creds.Kind == "bearer" {
		return "bearer-token"
	}
	return "anonymous"
}

func hashCredential(parts ...string) string {
	h := sha256.New()
	for i, p := range parts {
		if i > 0 {
			_, _ = h.Write([]byte{0})
		}
		_, _ = h.Write([]byte(p))
	}
	return hex.EncodeToString(h.Sum(nil))
}

func parseJWTActorAndSub(raw string) (string, string) {
	claims := parseJWTClaims(raw)
	if claims == nil {
		return "", ""
	}
	getStr := func(key string) string {
		if v, ok := claims[key].(string); ok {
			return strings.TrimSpace(v)
		}
		return ""
	}
	sub := getStr("sub")
	for _, key := range []string{"usr", "preferred_username", "username", "sub", "email", "name"} {
		if v := getStr(key); v != "" {
			return v, sub
		}
	}
	return "", sub
}

func parseJWTClaims(raw string) map[string]any {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	cleaned := raw
	if unescaped, err := url.QueryUnescape(raw); err == nil {
		cleaned = unescaped
	}
	cleaned = strings.Trim(strings.TrimSpace(cleaned), `"`)
	segment := cleaned
	if strings.Contains(cleaned, ".") {
		parts := strings.Split(cleaned, ".")
		if len(parts) >= 2 {
			segment = parts[1]
		}
	}
	decoded, err := base64.RawURLEncoding.DecodeString(segment)
	if err != nil {
		decoded, err = base64.URLEncoding.DecodeString(segment)
		if err != nil {
			return nil
		}
	}
	var claims map[string]any
	if err := json.Unmarshal(decoded, &claims); err != nil {
		return nil
	}
	return claims
}

// GetConfig fetches and caches Perses GET /api/config.
func (c *Client) GetConfig(ctx context.Context) (*FrontendConfig, error) {
	now := c.now()
	c.metaMu.RLock()
	if c.cfgCache.valid && now.Before(c.cfgCache.expiresAt) {
		val := c.cfgCache.val
		c.metaMu.RUnlock()
		return val, nil
	}
	c.metaMu.RUnlock()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL.String()+"/api/config", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrUpstreamUnavailable, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("%w: /api/config returned %d", ErrUpstreamUnavailable, resp.StatusCode)
	}

	var cfg FrontendConfig
	if err := json.NewDecoder(resp.Body).Decode(&cfg); err != nil {
		return nil, fmt.Errorf("%w: decode /api/config: %v", ErrUpstreamUnavailable, err)
	}

	c.metaMu.Lock()
	c.cfgCache = cacheEntry[*FrontendConfig]{val: &cfg, expiresAt: now.Add(c.metadataTTL), valid: true}
	c.metaMu.Unlock()
	return &cfg, nil
}

// GetBranding fetches site_branding_config via the perses-bff-reader service account and caches it.
func (c *Client) GetBranding(ctx context.Context) (SiteBrandingConfig, error) {
	now := c.now()
	c.metaMu.RLock()
	if c.brandCache.valid && now.Before(c.brandCache.expiresAt) {
		val := c.brandCache.val
		c.metaMu.RUnlock()
		return val, nil
	}
	c.metaMu.RUnlock()

	resp, err := c.DoServiceAccountGET(ctx, "/api/v1/globalvariables/site_branding_config")
	if err != nil {
		return DefaultSiteBranding, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		c.metaMu.Lock()
		c.brandCache = cacheEntry[SiteBrandingConfig]{val: DefaultSiteBranding, expiresAt: now.Add(c.metadataTTL), valid: true}
		c.metaMu.Unlock()
		return DefaultSiteBranding, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return DefaultSiteBranding, fmt.Errorf("%w: site_branding_config returned %d", ErrUpstreamUnavailable, resp.StatusCode)
	}

	var gv globalVariableResource
	if err := json.NewDecoder(resp.Body).Decode(&gv); err != nil {
		return DefaultSiteBranding, nil
	}
	rawVal := strings.TrimSpace(gv.Spec.Spec.Value)
	if rawVal == "" {
		c.metaMu.Lock()
		c.brandCache = cacheEntry[SiteBrandingConfig]{val: DefaultSiteBranding, expiresAt: now.Add(c.metadataTTL), valid: true}
		c.metaMu.Unlock()
		return DefaultSiteBranding, nil
	}

	var parsed SiteBrandingConfig
	if err := json.Unmarshal([]byte(rawVal), &parsed); err != nil {
		return DefaultSiteBranding, nil
	}
	normalized := NormalizeBranding(parsed)
	c.metaMu.Lock()
	c.brandCache = cacheEntry[SiteBrandingConfig]{val: normalized, expiresAt: now.Add(c.metadataTTL), valid: true}
	c.metaMu.Unlock()
	return normalized, nil
}

// GetGlobalRoleBindings fetches GlobalRoleBindings using the perses-bff-reader service account.
func (c *Client) GetGlobalRoleBindings(ctx context.Context) ([]GlobalRoleBinding, error) {
	now := c.now()
	c.metaMu.RLock()
	if c.rbCache.valid && now.Before(c.rbCache.expiresAt) {
		val := c.rbCache.val
		c.metaMu.RUnlock()
		return val, nil
	}
	c.metaMu.RUnlock()

	resp, err := c.DoServiceAccountGET(ctx, "/api/v1/globalrolebindings")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("globalrolebindings returned %d", resp.StatusCode)
	}

	var bindings []GlobalRoleBinding
	if err := json.NewDecoder(resp.Body).Decode(&bindings); err != nil {
		return nil, fmt.Errorf("decode globalrolebindings: %w", err)
	}

	c.metaMu.Lock()
	c.rbCache = cacheEntry[[]GlobalRoleBinding]{val: bindings, expiresAt: now.Add(c.metadataTTL), valid: true}
	c.metaMu.Unlock()
	return bindings, nil
}

// GetRoleViewPermissions fetches role_view_permissions_config GlobalVariable via service account.
func (c *Client) GetRoleViewPermissions(ctx context.Context) (RoleViewPermissionsConfig, error) {
	now := c.now()
	c.metaMu.RLock()
	if c.viewsCache.valid && now.Before(c.viewsCache.expiresAt) {
		val := c.viewsCache.val
		c.metaMu.RUnlock()
		return val, nil
	}
	c.metaMu.RUnlock()

	defaults := DefaultRoleViewPermissions()
	resp, err := c.DoServiceAccountGET(ctx, "/api/v1/globalvariables/role_view_permissions_config")
	if err != nil {
		return defaults, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		c.metaMu.Lock()
		c.viewsCache = cacheEntry[RoleViewPermissionsConfig]{val: defaults, expiresAt: now.Add(c.metadataTTL), valid: true}
		c.metaMu.Unlock()
		return defaults, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return defaults, fmt.Errorf("role_view_permissions_config returned %d", resp.StatusCode)
	}

	var gv globalVariableResource
	if err := json.NewDecoder(resp.Body).Decode(&gv); err != nil {
		return defaults, nil
	}
	rawVal := strings.TrimSpace(gv.Spec.Spec.Value)
	if rawVal == "" {
		c.metaMu.Lock()
		c.viewsCache = cacheEntry[RoleViewPermissionsConfig]{val: defaults, expiresAt: now.Add(c.metadataTTL), valid: true}
		c.metaMu.Unlock()
		return defaults, nil
	}

	var parsed RoleViewPermissionsConfig
	if err := json.Unmarshal([]byte(rawVal), &parsed); err != nil {
		return defaults, nil
	}
	normalized := NormalizeRoleViewPermissions(&parsed)
	c.metaMu.Lock()
	c.viewsCache = cacheEntry[RoleViewPermissionsConfig]{val: normalized, expiresAt: now.Add(c.metadataTTL), valid: true}
	c.metaMu.Unlock()
	return normalized, nil
}

// VerifyCaller authoritatively verifies the caller against Perses /api/v1/users/{actor}/permissions.
func (c *Client) VerifyCaller(ctx context.Context, r *http.Request, trustedProxy bool) (*Identity, error) {
	creds, err := ExtractCallerCredentials(r, trustedProxy)
	if err != nil {
		return nil, err
	}

	cfg, cfgErr := c.GetConfig(ctx)
	if cfgErr == nil && cfg != nil && !cfg.Security.EnableAuth {
		return &Identity{
			Authenticated: true,
			AuthEnabled:   false,
			Username:      "anonymous",
			Sub:           "anonymous",
			IsSiteAdmin:   true,
			Roles:         []string{"admin"},
			AllowedViews:  append([]string(nil), AllAppViewKeys...),
		}, nil
	}

	if creds.Kind == "" || creds.CandidateActor == "" {
		return nil, ErrUnauthenticated
	}

	// Check short-TTL identity cache.
	now := c.now()
	c.idMu.RLock()
	if entry, ok := c.idCache[creds.CredHash]; ok && now.Before(entry.expiresAt) {
		cp := cloneIdentity(entry.identity)
		c.idMu.RUnlock()
		return cp, nil
	}
	c.idMu.RUnlock()

	// Authoritative verification against Perses /api/v1/users/{actor}/permissions.
	permsURL := c.baseURL.String() + "/api/v1/users/" + url.PathEscape(creds.CandidateActor) + "/permissions"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, permsURL, nil)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrUpstreamUnavailable, err)
	}
	req.Header.Set("Accept", "application/json")
	applyCallerCredentials(req, creds)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrUpstreamUnavailable, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil, ErrUnauthenticated
	}
	if resp.StatusCode == http.StatusForbidden {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil, ErrForbidden
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("%w: permissions returned %d", ErrUpstreamUnavailable, resp.StatusCode)
	}

	var perms PermissionsMap
	if err := json.NewDecoder(resp.Body).Decode(&perms); err != nil {
		return nil, fmt.Errorf("%w: decode permissions: %v", ErrUpstreamUnavailable, err)
	}

	isAdmin := IsAdminPermissions(perms)

	// Collect subjects/aliases for workspace resolution.
	subjects := make([]string, 0, 4)
	if creds.CandidateSub != "" {
		subjects = append(subjects, creds.CandidateSub)
	}
	subjects = append(subjects, creds.CandidateActor)
	if extraSubs := c.lookupUserSubjects(ctx, creds.CandidateActor, creds); len(extraSubs) > 0 {
		subjects = append(subjects, extraSubs...)
	}

	// Resolve roles & allowed views via perses-bff-reader service account.
	bindings, _ := c.GetGlobalRoleBindings(ctx)
	roles := ResolveUserRolesFromBindings(creds.CandidateActor, creds.CandidateSub, bindings, isAdmin)

	viewCfg, _ := c.GetRoleViewPermissions(ctx)
	allowedViews := GetAllowedViewsForUser(viewCfg, roles, isAdmin)

	sub := creds.CandidateSub
	if sub == "" {
		sub = creds.CandidateActor
	}

	id := &Identity{
		Authenticated: true,
		AuthEnabled:   true,
		Username:      creds.CandidateActor,
		Sub:           sub,
		IsSiteAdmin:   isAdmin,
		Roles:         roles,
		AllowedViews:  allowedViews,
		Subjects:      subjects,
		CredHash:      creds.CredHash,
	}

	c.idMu.Lock()
	c.idCache[creds.CredHash] = identityCacheEntry{
		identity:  cloneIdentity(id),
		expiresAt: now.Add(c.identityTTL),
	}
	c.idMu.Unlock()

	return id, nil
}

// InvalidateCredential removes a credential hash from the identity cache immediately (e.g., on logout).
func (c *Client) InvalidateCredential(credHash string) {
	if credHash == "" {
		return
	}
	c.idMu.Lock()
	delete(c.idCache, credHash)
	c.idMu.Unlock()
}

// InvalidateMetadataCaches clears cached branding/roles/config (useful for tests or updates).
func (c *Client) InvalidateMetadataCaches() {
	c.metaMu.Lock()
	c.cfgCache = cacheEntry[*FrontendConfig]{}
	c.rbCache = cacheEntry[[]GlobalRoleBinding]{}
	c.brandCache = cacheEntry[SiteBrandingConfig]{}
	c.viewsCache = cacheEntry[RoleViewPermissionsConfig]{}
	c.metaMu.Unlock()
}

func (c *Client) lookupUserSubjects(ctx context.Context, actor string, creds *CallerCredentials) []string {
	userPath := "/api/v1/users/" + url.PathEscape(actor)

	var resp *http.Response
	var err error
	if c.serviceUsername != "" && c.servicePassword != "" {
		resp, err = c.DoServiceAccountGET(ctx, userPath)
		if err == nil && resp != nil && (resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden) {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
			resp = nil
		}
	}

	if resp == nil && creds != nil {
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL.String()+userPath, nil)
		if reqErr != nil {
			return nil
		}
		req.Header.Set("Accept", "application/json")
		applyCallerCredentials(req, creds)
		resp, err = c.httpClient.Do(req)
	}

	if err != nil || resp == nil {
		return nil
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return nil
	}

	var u persesUserResource
	if err := json.NewDecoder(resp.Body).Decode(&u); err != nil {
		return nil
	}

	out := make([]string, 0, 4)
	for _, op := range u.Spec.OAuthProviders {
		if s := strings.TrimSpace(op.Subject); s != "" {
			out = append(out, s)
		}
		if e := strings.TrimSpace(op.Email); e != "" {
			out = append(out, e)
		}
	}
	fullName := strings.TrimSpace(strings.TrimSpace(u.Spec.FirstName) + " " + strings.TrimSpace(u.Spec.LastName))
	if fullName != "" {
		out = append(out, fullName)
	}
	return out
}

func isValidActorName(actor string) bool {
	if actor == "" || actor == "." || actor == ".." {
		return false
	}
	if strings.ContainsAny(actor, "/\\?#%\r\n\t\x00") || strings.Contains(actor, "..") {
		return false
	}
	return true
}

func applyCallerCredentials(req *http.Request, creds *CallerCredentials) {
	req.Header.Del("Authorization")
	req.Header.Del("Cookie")
	req.Header.Del("X-Forwarded-User")
	req.Header.Del("X-Auth-Request-Preferred-Username")
	req.Header.Del("X-Auth-Request-User")
	if creds == nil {
		return
	}
	switch creds.Kind {
	case "bearer":
		req.Header.Set("Authorization", creds.BearerHeader)
	case "cookie":
		req.Header.Set("Cookie", creds.CookieHeader)
	case "trusted-proxy":
		if creds.ProxyUser != "" && creds.ProxyHeaderKey != "" {
			req.Header.Set(creds.ProxyHeaderKey, creds.ProxyUser)
		}
	}
}

// DoServiceAccountGET executes a GET request to Perses authenticated as the perses-bff-reader service account.
func (c *Client) DoServiceAccountGET(ctx context.Context, path string) (*http.Response, error) {
	return c.DoServiceAccountRequest(ctx, http.MethodGet, path, nil, "")
}

// DoServiceAccountRequest executes an HTTP request to Perses with automatic SA login and single 401 retry.
func (c *Client) DoServiceAccountRequest(ctx context.Context, method, pathWithQuery string, bodyBytes []byte, contentType string) (*http.Response, error) {
	if c.serviceUsername != "" && c.servicePassword != "" {
		if err := c.ensureServiceLoggedIn(ctx, false); err != nil {
			return nil, err
		}
	}

	execOnce := func() (*http.Response, error) {
		var bodyReader io.Reader
		if len(bodyBytes) > 0 {
			bodyReader = bytes.NewReader(bodyBytes)
		}
		req, err := http.NewRequestWithContext(ctx, method, c.baseURL.String()+pathWithQuery, bodyReader)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Accept", "application/json")
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		c.applyServiceAccountAuth(req)
		return c.httpClient.Do(req)
	}

	resp, err := execOnce()
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrUpstreamUnavailable, err)
	}

	if resp.StatusCode == http.StatusUnauthorized && c.serviceUsername != "" && c.servicePassword != "" {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()

		if loginErr := c.ensureServiceLoggedIn(ctx, true); loginErr != nil {
			return nil, loginErr
		}
		resp, err = execOnce()
		if err != nil {
			return nil, fmt.Errorf("%w: %v", ErrUpstreamUnavailable, err)
		}
	}

	return resp, nil
}

// InjectServiceAccountAuth ensures the service account is logged in and attaches its credentials to req.
func (c *Client) InjectServiceAccountAuth(ctx context.Context, req *http.Request, forceRefresh bool) error {
	if c.serviceUsername != "" && c.servicePassword != "" {
		if err := c.ensureServiceLoggedIn(ctx, forceRefresh); err != nil {
			return err
		}
	}
	c.applyServiceAccountAuth(req)
	return nil
}

func (c *Client) applyServiceAccountAuth(req *http.Request) {
	req.Header.Del("Authorization")
	req.Header.Del("Cookie")

	c.saMu.Lock()
	token := c.saAccessToken
	cookies := append([]*http.Cookie(nil), c.saCookies...)
	c.saMu.Unlock()

	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
		return
	}
	for _, ck := range cookies {
		req.AddCookie(ck)
	}
}

func (c *Client) ensureServiceLoggedIn(ctx context.Context, force bool) error {
	c.saMu.Lock()
	defer c.saMu.Unlock()

	if c.saLoggedIn && !force {
		return nil
	}

	payload, err := json.Marshal(map[string]string{
		"login":    c.serviceUsername,
		"password": c.servicePassword,
	})
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL.String()+"/api/auth/providers/native/login", bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: service account login: %v", ErrUpstreamUnavailable, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("%w: service account login returned %d: %s", ErrUpstreamUnavailable, resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var loginResp struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
	}
	bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	_ = json.Unmarshal(bodyBytes, &loginResp)

	c.saAccessToken = strings.TrimSpace(loginResp.AccessToken)
	c.saRefreshToken = strings.TrimSpace(loginResp.RefreshToken)
	c.saCookies = resp.Cookies()
	c.saLoggedIn = true
	return nil
}

func cloneIdentity(in *Identity) *Identity {
	if in == nil {
		return nil
	}
	cp := *in
	cp.Roles = append([]string(nil), in.Roles...)
	cp.AllowedViews = append([]string(nil), in.AllowedViews...)
	cp.Subjects = append([]string(nil), in.Subjects...)
	return &cp
}
