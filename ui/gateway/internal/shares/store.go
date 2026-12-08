package shares

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"observability/bff/internal/workspace"
)

const (
	secretDataKey      = "shares.json"
	defaultSATokenPath = "/var/run/secrets/kubernetes.io/serviceaccount/token"
	defaultSACAPath    = "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt"
	DefaultReloadTTL   = 5 * time.Second
)

var (
	ErrShareNotFound          = errors.New("share not found")
	ErrShareExpired           = errors.New("share token expired")
	ErrShareConflict          = errors.New("share store conflict: modified concurrently")
	ErrInvalidShareInput      = errors.New("invalid share input")
	ErrInvalidShareNamespaces = errors.New("allowedNamespaces must be explicit non-empty namespaces without wildcards when workspace isolation is enabled")
)

// ShareRecord is the persisted form stored in Kubernetes Secret or local JSON file.
// Only the SHA-256 token hash is stored; plaintext tokens are never persisted.
type ShareRecord struct {
	ID                 string     `json:"id"`
	TokenHash          string     `json:"tokenHash"`
	Project            string     `json:"project"`
	Dashboard          string     `json:"dashboard"`
	Panel              string     `json:"panel,omitempty"`
	Label              string     `json:"label,omitempty"`
	AllowedNamespaces  []string   `json:"allowedNamespaces"`
	AllowedDatasources []string   `json:"allowedDatasources,omitempty"`
	CreatedBy          string     `json:"createdBy"`
	CreatedAt          time.Time  `json:"createdAt"`
	ExpiresAt          *time.Time `json:"expiresAt,omitempty"`
}

// ShareView is the external API representation omitting TokenHash.
type ShareView struct {
	ID                 string     `json:"id"`
	Project            string     `json:"project"`
	Dashboard          string     `json:"dashboard"`
	Panel              string     `json:"panel,omitempty"`
	Label              string     `json:"label,omitempty"`
	AllowedNamespaces  []string   `json:"allowedNamespaces"`
	AllowedDatasources []string   `json:"allowedDatasources,omitempty"`
	CreatedBy          string     `json:"createdBy"`
	CreatedAt          time.Time  `json:"createdAt"`
	ExpiresAt          *time.Time `json:"expiresAt,omitempty"`
}

// ToView strips TokenHash and returns a safe copy.
func (r ShareRecord) ToView() ShareView {
	ns := make([]string, len(r.AllowedNamespaces))
	copy(ns, r.AllowedNamespaces)
	var ds []string
	if len(r.AllowedDatasources) > 0 {
		ds = make([]string, len(r.AllowedDatasources))
		copy(ds, r.AllowedDatasources)
	}
	var exp *time.Time
	if r.ExpiresAt != nil {
		t := *r.ExpiresAt
		exp = &t
	}
	return ShareView{
		ID:                 r.ID,
		Project:            r.Project,
		Dashboard:          r.Dashboard,
		Panel:              r.Panel,
		Label:              r.Label,
		AllowedNamespaces:  ns,
		AllowedDatasources: ds,
		CreatedBy:          r.CreatedBy,
		CreatedAt:          r.CreatedAt,
		ExpiresAt:          exp,
	}
}

// CreateInput holds validated parameters for creating a new public share.
type CreateInput struct {
	Project            string     `json:"project"`
	Dashboard          string     `json:"dashboard"`
	Panel              string     `json:"panel,omitempty"`
	Label              string     `json:"label,omitempty"`
	AllowedNamespaces  []string   `json:"allowedNamespaces"`
	AllowedDatasources []string   `json:"allowedDatasources,omitempty"`
	CreatedBy          string     `json:"-"`
	ExpiresAt          *time.Time `json:"expiresAt,omitempty"`
}

type storedPayload struct {
	Shares []ShareRecord `json:"shares"`
}

// Backend abstracts persistence of share records (Kubernetes Secret or local JSON file).
type Backend interface {
	Load(ctx context.Context) ([]ShareRecord, error)
	Save(ctx context.Context, records []ShareRecord) error
}

// Store manages public dashboard shares with SHA-256 token hashing and isolation checks.
type Store struct {
	backend          Backend
	isolationEnabled bool
	reloadTTL        time.Duration
	now              func() time.Time

	mu       sync.RWMutex
	records  []ShareRecord
	loaded   bool
	loadedAt time.Time
}

// NewStore creates a Store backed by the provided persistence Backend.
func NewStore(backend Backend, isolationEnabled bool) *Store {
	return &Store{
		backend:          backend,
		isolationEnabled: isolationEnabled,
		reloadTTL:        DefaultReloadTTL,
		now:              time.Now,
	}
}

// HashToken returns the lowercase hex SHA-256 digest of a plaintext share token.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func randomHex(numBytes int) (string, error) {
	b := make([]byte, numBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func isValidPathSegment(s string) bool {
	if s == "" || s == "." || s == ".." {
		return false
	}
	if strings.ContainsAny(s, "/\\?#%\r\n\t ") || strings.Contains(s, "..") {
		return false
	}
	return true
}

func normalizeAndValidateNamespaces(raw []string, isolationEnabled bool) ([]string, error) {
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, ns := range raw {
		trimmed := strings.TrimSpace(ns)
		if trimmed == "" {
			continue
		}
		if isolationEnabled {
			if strings.Contains(trimmed, "*") || trimmed == workspace.NoWorkspaceSentinel {
				return nil, ErrInvalidShareNamespaces
			}
		}
		if _, ok := seen[trimmed]; !ok {
			seen[trimmed] = struct{}{}
			out = append(out, trimmed)
		}
	}
	if isolationEnabled && len(out) == 0 {
		return nil, ErrInvalidShareNamespaces
	}
	return out, nil
}

func normalizeStringList(raw []string) []string {
	if len(raw) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" {
			continue
		}
		if _, ok := seen[trimmed]; !ok {
			seen[trimmed] = struct{}{}
			out = append(out, trimmed)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// Load refreshes the in-memory cache from the persistence backend.
func (s *Store) Load(ctx context.Context) error {
	recs, err := s.backend.Load(ctx)
	if err != nil {
		return err
	}
	now := s.now()
	s.mu.Lock()
	s.records = recs
	s.loaded = true
	s.loadedAt = now
	s.mu.Unlock()
	return nil
}

func (s *Store) ensureLoaded(ctx context.Context) error {
	now := s.now()
	s.mu.RLock()
	fresh := s.loaded && (s.reloadTTL <= 0 || now.Before(s.loadedAt.Add(s.reloadTTL)))
	s.mu.RUnlock()
	if fresh {
		return nil
	}
	return s.Load(ctx)
}

// List returns all public shares without exposing token hashes.
func (s *Store) List(ctx context.Context) ([]ShareView, error) {
	if err := s.ensureLoaded(ctx); err != nil {
		return nil, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	views := make([]ShareView, 0, len(s.records))
	for _, r := range s.records {
		views = append(views, r.ToView())
	}
	return views, nil
}

// Create generates a new cryptographically random token, persists only its SHA-256 hash,
// and returns the ShareView alongside the one-time plaintext token.
func (s *Store) Create(ctx context.Context, input CreateInput) (ShareView, string, error) {
	project := strings.TrimSpace(input.Project)
	dashboard := strings.TrimSpace(input.Dashboard)
	if !isValidPathSegment(project) || !isValidPathSegment(dashboard) {
		return ShareView{}, "", fmt.Errorf("%w: project and dashboard must be valid resource names", ErrInvalidShareInput)
	}

	namespaces, err := normalizeAndValidateNamespaces(input.AllowedNamespaces, s.isolationEnabled)
	if err != nil {
		return ShareView{}, "", err
	}

	now := s.now().UTC()
	var expiresAt *time.Time
	if input.ExpiresAt != nil {
		exp := input.ExpiresAt.UTC()
		if !exp.After(now) {
			return ShareView{}, "", fmt.Errorf("%w: expiresAt must be in the future", ErrInvalidShareInput)
		}
		expiresAt = &exp
	}

	id, err := randomHex(12)
	if err != nil {
		return ShareView{}, "", fmt.Errorf("generate share id: %w", err)
	}
	plaintextToken, err := randomHex(32)
	if err != nil {
		return ShareView{}, "", fmt.Errorf("generate share token: %w", err)
	}

	rec := ShareRecord{
		ID:                 id,
		TokenHash:          HashToken(plaintextToken),
		Project:            project,
		Dashboard:          dashboard,
		Panel:              strings.TrimSpace(input.Panel),
		Label:              strings.TrimSpace(input.Label),
		AllowedNamespaces:  namespaces,
		AllowedDatasources: normalizeStringList(input.AllowedDatasources),
		CreatedBy:          strings.TrimSpace(input.CreatedBy),
		CreatedAt:          now,
		ExpiresAt:          expiresAt,
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	existing, loadErr := s.backend.Load(ctx)
	if loadErr != nil {
		return ShareView{}, "", loadErr
	}
	s.records = existing
	s.loaded = true
	s.loadedAt = s.now()

	next := make([]ShareRecord, len(s.records)+1)
	copy(next, s.records)
	next[len(s.records)] = rec

	if err := s.backend.Save(ctx, next); err != nil {
		return ShareView{}, "", err
	}
	s.records = next
	s.loadedAt = s.now()
	return rec.ToView(), plaintextToken, nil
}

// Delete removes a share by ID.
func (s *Store) Delete(ctx context.Context, id string) error {
	target := strings.TrimSpace(id)
	if target == "" {
		return ErrShareNotFound
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	existing, loadErr := s.backend.Load(ctx)
	if loadErr != nil {
		return loadErr
	}
	s.records = existing
	s.loaded = true
	s.loadedAt = s.now()

	idx := -1
	for i, r := range s.records {
		if r.ID == target {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ErrShareNotFound
	}

	next := make([]ShareRecord, 0, len(s.records)-1)
	next = append(next, s.records[:idx]...)
	next = append(next, s.records[idx+1:]...)

	if err := s.backend.Save(ctx, next); err != nil {
		return err
	}
	s.records = next
	s.loadedAt = s.now()
	return nil
}

// Rotate atomically replaces the token hash on an existing share record while preserving all metadata.
func (s *Store) Rotate(ctx context.Context, id string) (ShareView, string, error) {
	target := strings.TrimSpace(id)
	if target == "" {
		return ShareView{}, "", ErrShareNotFound
	}

	plaintextToken, err := randomHex(32)
	if err != nil {
		return ShareView{}, "", fmt.Errorf("generate share token: %w", err)
	}
	nextHash := HashToken(plaintextToken)

	s.mu.Lock()
	defer s.mu.Unlock()

	existing, loadErr := s.backend.Load(ctx)
	if loadErr != nil {
		return ShareView{}, "", loadErr
	}
	s.records = existing
	s.loaded = true
	s.loadedAt = s.now()

	idx := -1
	for i, r := range s.records {
		if r.ID == target {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ShareView{}, "", ErrShareNotFound
	}

	next := make([]ShareRecord, len(s.records))
	copy(next, s.records)
	updated := next[idx]
	updated.TokenHash = nextHash
	next[idx] = updated

	if err := s.backend.Save(ctx, next); err != nil {
		return ShareView{}, "", err
	}
	s.records = next
	s.loadedAt = s.now()
	return updated.ToView(), plaintextToken, nil
}

// Resolve validates a plaintext share token against stored SHA-256 hashes using constant-time comparison.
func (s *Store) Resolve(ctx context.Context, plaintextToken string) (*ShareRecord, error) {
	trimmed := strings.TrimSpace(plaintextToken)
	if trimmed == "" {
		return nil, ErrShareNotFound
	}
	if err := s.ensureLoaded(ctx); err != nil {
		return nil, err
	}

	candidateHash := []byte(HashToken(trimmed))

	s.mu.RLock()
	var matched *ShareRecord
	for i := range s.records {
		rec := s.records[i]
		if len(rec.TokenHash) == len(candidateHash) &&
			subtle.ConstantTimeCompare([]byte(rec.TokenHash), candidateHash) == 1 {
			cp := rec
			cp.AllowedNamespaces = append([]string(nil), rec.AllowedNamespaces...)
			if len(rec.AllowedDatasources) > 0 {
				cp.AllowedDatasources = append([]string(nil), rec.AllowedDatasources...)
			}
			if rec.ExpiresAt != nil {
				t := *rec.ExpiresAt
				cp.ExpiresAt = &t
			}
			matched = &cp
		}
	}
	s.mu.RUnlock()

	if matched == nil {
		return nil, ErrShareNotFound
	}
	if matched.ExpiresAt != nil && s.now().UTC().After(*matched.ExpiresAt) {
		return nil, ErrShareExpired
	}
	if s.isolationEnabled {
		if _, err := normalizeAndValidateNamespaces(matched.AllowedNamespaces, true); err != nil {
			return nil, ErrInvalidShareNamespaces
		}
	}
	return matched, nil
}

// IsAllowedShareAPIPath checks whether a read-only /api/v1/* path is permitted for a public share.
func IsAllowedShareAPIPath(method, rawPath string, share *ShareRecord) bool {
	if share == nil || method != http.MethodGet {
		return false
	}
	if strings.Contains(rawPath, "..") ||
		strings.Contains(strings.ToLower(rawPath), "%2e") ||
		strings.Contains(rawPath, "\\") ||
		strings.Contains(rawPath, "//") ||
		strings.Contains(rawPath, ";") ||
		strings.ContainsRune(rawPath, 0) {
		return false
	}

	if rawPath == "/api/v1/health" || rawPath == "/api/v1/plugins" {
		return true
	}

	// Exact shared dashboard only
	dashPath := "/api/v1/projects/" + url.PathEscape(share.Project) + "/dashboards/" + url.PathEscape(share.Dashboard)
	if rawPath == dashPath || rawPath == "/api/v1/projects/"+share.Project+"/dashboards/"+share.Dashboard {
		return true
	}

	// Project-scoped read-only datasources & variables for the shared project only
	projPrefix := "/api/v1/projects/" + share.Project + "/"
	if strings.HasPrefix(rawPath, projPrefix) {
		rest := strings.TrimPrefix(rawPath, projPrefix)
		if rest == "datasources" || rest == "variables" {
			return true
		}
		if strings.HasPrefix(rest, "datasources/") {
			name := strings.TrimPrefix(rest, "datasources/")
			return name != "" && !strings.Contains(name, "/")
		}
		if strings.HasPrefix(rest, "variables/") {
			name := strings.TrimPrefix(rest, "variables/")
			return name != "" && !strings.Contains(name, "/")
		}
		return false
	}

	// Global read-only datasources and public site branding only (never arbitrary globalvariables, secrets, users, or roles)
	if rawPath == "/api/v1/globaldatasources" || rawPath == "/api/v1/globalvariables/site_branding_config" {
		return true
	}
	if strings.HasPrefix(rawPath, "/api/v1/globaldatasources/") {
		name := strings.TrimPrefix(rawPath, "/api/v1/globaldatasources/")
		return name != "" && !strings.Contains(name, "/")
	}

	return false
}

// FileBackend persists share records to a local JSON file (for Docker Compose / local dev).
type FileBackend struct {
	path string
}

// NewFileBackend constructs a FileBackend at the given file path.
func NewFileBackend(path string) *FileBackend {
	return &FileBackend{path: path}
}

func (f *FileBackend) Load(_ context.Context) ([]ShareRecord, error) {
	data, err := os.ReadFile(f.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("read shares file %q: %w", f.path, err)
	}
	if len(bytes.TrimSpace(data)) == 0 {
		return nil, nil
	}
	var payload storedPayload
	if err := json.Unmarshal(data, &payload); err != nil {
		return nil, fmt.Errorf("parse shares file %q: %w", f.path, err)
	}
	return payload.Shares, nil
}

func (f *FileBackend) Save(_ context.Context, records []ShareRecord) error {
	if records == nil {
		records = []ShareRecord{}
	}
	data, err := json.MarshalIndent(storedPayload{Shares: records}, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(f.path)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return fmt.Errorf("mkdir %q: %w", dir, err)
	}
	tmp, err := os.CreateTemp(dir, ".shares-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp shares file: %w", err)
	}
	tmpName := tmp.Name()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, f.path)
}

// K8sSecretOptions configures the pure-stdlib Kubernetes Secret shares backend.
type K8sSecretOptions struct {
	BaseURL    string
	Namespace  string
	SecretName string
	Token      string
	TokenFile  string
	CAFile     string
	HTTPClient *http.Client
}

// K8sSecretBackend persists share records in a Kubernetes Secret using pure stdlib net/http.
type K8sSecretBackend struct {
	baseURL    string
	namespace  string
	secretName string
	token      string
	tokenFile  string
	client     *http.Client

	mu              sync.Mutex
	resourceVersion string
}

type k8sSecret struct {
	APIVersion string            `json:"apiVersion,omitempty"`
	Kind       string            `json:"kind,omitempty"`
	Metadata   k8sSecretMeta     `json:"metadata"`
	Type       string            `json:"type,omitempty"`
	Data       map[string]string `json:"data,omitempty"`
}

type k8sSecretMeta struct {
	Name            string `json:"name"`
	Namespace       string `json:"namespace,omitempty"`
	ResourceVersion string `json:"resourceVersion,omitempty"`
}

// NewK8sSecretBackend creates a Kubernetes Secret persistence backend.
func NewK8sSecretBackend(opts K8sSecretOptions) (*K8sSecretBackend, error) {
	if strings.TrimSpace(opts.Namespace) == "" {
		return nil, errors.New("k8s shares backend requires namespace")
	}
	if strings.TrimSpace(opts.SecretName) == "" {
		return nil, errors.New("k8s shares backend requires secret name")
	}

	baseURL := strings.TrimRight(strings.TrimSpace(opts.BaseURL), "/")
	if baseURL == "" {
		host := strings.TrimSpace(os.Getenv("KUBERNETES_SERVICE_HOST"))
		port := strings.TrimSpace(os.Getenv("KUBERNETES_SERVICE_PORT"))
		if host != "" {
			if port == "" {
				port = "443"
			}
			baseURL = "https://" + net.JoinHostPort(host, port)
		} else {
			baseURL = "https://kubernetes.default.svc"
		}
	}

	tokenFile := opts.TokenFile
	if tokenFile == "" && opts.Token == "" {
		tokenFile = defaultSATokenPath
	}

	client := opts.HTTPClient
	if client == nil {
		caFile := opts.CAFile
		if caFile == "" {
			caFile = defaultSACAPath
		}
		var err error
		client, err = buildK8sClient(caFile)
		if err != nil {
			return nil, err
		}
	}

	return &K8sSecretBackend{
		baseURL:    baseURL,
		namespace:  strings.TrimSpace(opts.Namespace),
		secretName: strings.TrimSpace(opts.SecretName),
		token:      opts.Token,
		tokenFile:  tokenFile,
		client:     client,
	}, nil
}

func buildK8sClient(caFile string) (*http.Client, error) {
	tr := &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   10 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 15 * time.Second,
	}
	if caFile != "" {
		caBytes, err := os.ReadFile(caFile)
		if err != nil {
			if !errors.Is(err, os.ErrNotExist) {
				return nil, err
			}
		} else {
			pool := x509.NewCertPool()
			if !pool.AppendCertsFromPEM(caBytes) {
				return nil, fmt.Errorf("failed to parse CA cert from %s", caFile)
			}
			tr.TLSClientConfig = &tls.Config{
				RootCAs:    pool,
				MinVersion: tls.VersionTLS12,
			}
		}
	}
	return &http.Client{Transport: tr, Timeout: 20 * time.Second}, nil
}

func (k *K8sSecretBackend) authToken() string {
	if k.token != "" {
		return k.token
	}
	if k.tokenFile != "" {
		if b, err := os.ReadFile(k.tokenFile); err == nil {
			return strings.TrimSpace(string(b))
		}
	}
	return ""
}

func (k *K8sSecretBackend) secretURL() string {
	return fmt.Sprintf("%s/api/v1/namespaces/%s/secrets/%s",
		k.baseURL, url.PathEscape(k.namespace), url.PathEscape(k.secretName))
}

func (k *K8sSecretBackend) collectionURL() string {
	return fmt.Sprintf("%s/api/v1/namespaces/%s/secrets",
		k.baseURL, url.PathEscape(k.namespace))
}

func (k *K8sSecretBackend) Load(ctx context.Context) ([]ShareRecord, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, k.secretURL(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	if tok := k.authToken(); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	resp, err := k.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("k8s get shares secret: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		k.mu.Lock()
		k.resourceVersion = ""
		k.mu.Unlock()
		return nil, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("k8s get shares secret returned %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var sec k8sSecret
	if err := json.NewDecoder(resp.Body).Decode(&sec); err != nil {
		return nil, fmt.Errorf("decode k8s shares secret: %w", err)
	}
	k.mu.Lock()
	k.resourceVersion = sec.Metadata.ResourceVersion
	k.mu.Unlock()

	b64, ok := sec.Data[secretDataKey]
	if !ok || strings.TrimSpace(b64) == "" {
		return nil, nil
	}
	raw, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return nil, fmt.Errorf("decode base64 %s: %w", secretDataKey, err)
	}
	var payload storedPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, fmt.Errorf("decode shares json: %w", err)
	}
	return payload.Shares, nil
}

func (k *K8sSecretBackend) Save(ctx context.Context, records []ShareRecord) error {
	if records == nil {
		records = []ShareRecord{}
	}
	raw, err := json.Marshal(storedPayload{Shares: records})
	if err != nil {
		return err
	}
	encoded := base64.StdEncoding.EncodeToString(raw)

	k.mu.Lock()
	rv := k.resourceVersion
	k.mu.Unlock()

	patchPayload := map[string]any{
		"data": map[string]string{
			secretDataKey: encoded,
		},
	}
	if rv != "" {
		patchPayload["metadata"] = map[string]string{
			"resourceVersion": rv,
		}
	}
	patchBody, err := json.Marshal(patchPayload)
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPatch, k.secretURL(), bytes.NewReader(patchBody))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/merge-patch+json")
	req.Header.Set("Accept", "application/json")
	if tok := k.authToken(); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	resp, err := k.client.Do(req)
	if err != nil {
		return fmt.Errorf("k8s patch shares secret: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		var updated k8sSecret
		if decErr := json.NewDecoder(resp.Body).Decode(&updated); decErr == nil && updated.Metadata.ResourceVersion != "" {
			k.mu.Lock()
			k.resourceVersion = updated.Metadata.ResourceVersion
			k.mu.Unlock()
		}
		return nil
	}

	if resp.StatusCode == http.StatusConflict {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("%w: %s", ErrShareConflict, strings.TrimSpace(string(msg)))
	}

	if resp.StatusCode == http.StatusNotFound {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		createSec := k8sSecret{
			APIVersion: "v1",
			Kind:       "Secret",
			Metadata: k8sSecretMeta{
				Name:      k.secretName,
				Namespace: k.namespace,
			},
			Type: "Opaque",
			Data: map[string]string{
				secretDataKey: encoded,
			},
		}
		createBody, mErr := json.Marshal(createSec)
		if mErr != nil {
			return mErr
		}
		cReq, cErr := http.NewRequestWithContext(ctx, http.MethodPost, k.collectionURL(), bytes.NewReader(createBody))
		if cErr != nil {
			return cErr
		}
		cReq.Header.Set("Content-Type", "application/json")
		cReq.Header.Set("Accept", "application/json")
		if tok := k.authToken(); tok != "" {
			cReq.Header.Set("Authorization", "Bearer "+tok)
		}
		cResp, cDoErr := k.client.Do(cReq)
		if cDoErr != nil {
			return fmt.Errorf("k8s create shares secret: %w", cDoErr)
		}
		defer cResp.Body.Close()
		if cResp.StatusCode >= 200 && cResp.StatusCode < 300 {
			var created k8sSecret
			if decErr := json.NewDecoder(cResp.Body).Decode(&created); decErr == nil && created.Metadata.ResourceVersion != "" {
				k.mu.Lock()
				k.resourceVersion = created.Metadata.ResourceVersion
				k.mu.Unlock()
			}
			return nil
		}
		if cResp.StatusCode == http.StatusConflict {
			cMsg, _ := io.ReadAll(io.LimitReader(cResp.Body, 4096))
			return fmt.Errorf("%w: %s", ErrShareConflict, strings.TrimSpace(string(cMsg)))
		}
		cMsg, _ := io.ReadAll(io.LimitReader(cResp.Body, 4096))
		return fmt.Errorf("k8s create shares secret returned %d: %s", cResp.StatusCode, strings.TrimSpace(string(cMsg)))
	}

	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return fmt.Errorf("k8s patch shares secret returned %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
}

// MemoryBackend is an in-memory Backend suitable for tests.
type MemoryBackend struct {
	mu      sync.RWMutex
	records []ShareRecord
}

func NewMemoryBackend(initial []ShareRecord) *MemoryBackend {
	cp := make([]ShareRecord, len(initial))
	copy(cp, initial)
	return &MemoryBackend{records: cp}
}

func (m *MemoryBackend) Load(_ context.Context) ([]ShareRecord, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	cp := make([]ShareRecord, len(m.records))
	copy(cp, m.records)
	return cp, nil
}

func (m *MemoryBackend) Save(_ context.Context, records []ShareRecord) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	cp := make([]ShareRecord, len(records))
	copy(cp, records)
	m.records = cp
	return nil
}
