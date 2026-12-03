package workspace

import (
	"bufio"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// NoWorkspaceSentinel is returned when a scoped user has no assigned workspaces.
const NoWorkspaceSentinel = "__no_workspace_assigned__"

const (
	defaultSATokenPath = "/var/run/secrets/kubernetes.io/serviceaccount/token"
	defaultSACAPath    = "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt"
)

// Member represents a workspace member entry in OtterScale Workspace CRDs.
type Member struct {
	Name           string `json:"name,omitempty"`
	Role           string `json:"role,omitempty"`
	ServiceAccount bool   `json:"serviceAccount,omitempty"`
	Subject        string `json:"subject,omitempty"`
}

// NamespaceRef references the Backing Kubernetes Namespace in status.
type NamespaceRef struct {
	Name string `json:"name,omitempty"`
}

// ItemMetadata contains standard Kubernetes ObjectMeta fields used for workspace resolution.
type ItemMetadata struct {
	Name            string            `json:"name,omitempty"`
	UID             string            `json:"uid,omitempty"`
	ResourceVersion string            `json:"resourceVersion,omitempty"`
	Labels          map[string]string `json:"labels,omitempty"`
	Annotations     map[string]string `json:"annotations,omitempty"`
}

// ItemSpec holds OtterScale Workspace spec fields.
type ItemSpec struct {
	Namespace string   `json:"namespace,omitempty"`
	Members   []Member `json:"members,omitempty"`
}

// ItemStatus holds OtterScale Workspace status fields.
type ItemStatus struct {
	NamespaceRef *NamespaceRef `json:"namespaceRef,omitempty"`
}

// WorkspaceItem represents a Kubernetes Namespace or Workspace CRD item.
type WorkspaceItem struct {
	Metadata ItemMetadata `json:"metadata,omitempty"`
	Spec     ItemSpec     `json:"spec,omitempty"`
	Status   ItemStatus   `json:"status,omitempty"`
}

// UserWorkspaceScope describes a single workspace/namespace resolved for a user.
type UserWorkspaceScope struct {
	WorkspaceName string `json:"workspaceName"`
	Namespace     string `json:"namespace"`
	Role          string `json:"role"`
}

type listResponse struct {
	Metadata struct {
		ResourceVersion string `json:"resourceVersion"`
	} `json:"metadata"`
	Items []WorkspaceItem `json:"items"`
}

type watchEvent struct {
	Type   string          `json:"type"`
	Object json.RawMessage `json:"object"`
}

type k8sStatusObject struct {
	Kind    string `json:"kind"`
	Status  string `json:"status"`
	Message string `json:"message"`
	Reason  string `json:"reason"`
	Code    int    `json:"code"`
}

// Options configures the pure-stdlib Kubernetes List+Watch workspace watcher.
type Options struct {
	Enabled      bool
	BaseURL      string
	APIPath      string
	Token        string
	TokenFile    string
	CAFile       string
	HTTPClient   *http.Client
	SyncInterval time.Duration
	BackoffBase  time.Duration
	BackoffMax   time.Duration
}

// Watcher maintains an in-memory map of Kubernetes workspaces/namespaces via List+Watch.
type Watcher struct {
	enabled      bool
	baseURL      string
	apiPath      string
	token        string
	tokenFile    string
	client       *http.Client
	syncInterval time.Duration
	backoffBase  time.Duration
	backoffMax   time.Duration

	mu    sync.RWMutex
	items map[string]WorkspaceItem
	order []string
	rv    string

	ready atomic.Bool
}

// NewWatcher creates a Kubernetes List+Watch workspace watcher using pure stdlib net/http.
func NewWatcher(opts Options) (*Watcher, error) {
	apiPath := strings.TrimSpace(opts.APIPath)
	if apiPath == "" {
		apiPath = "/api/v1/namespaces"
	}
	if !strings.HasPrefix(apiPath, "/") {
		apiPath = "/" + apiPath
	}

	syncInterval := opts.SyncInterval
	if syncInterval <= 0 {
		syncInterval = 30 * time.Second
	}
	backoffBase := opts.BackoffBase
	if backoffBase <= 0 {
		backoffBase = 500 * time.Millisecond
	}
	backoffMax := opts.BackoffMax
	if backoffMax <= 0 {
		backoffMax = 30 * time.Second
	}

	baseURL := strings.TrimRight(strings.TrimSpace(opts.BaseURL), "/")
	if baseURL == "" && opts.Enabled {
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

	httpClient := opts.HTTPClient
	if httpClient == nil {
		caFile := opts.CAFile
		if caFile == "" {
			caFile = defaultSACAPath
		}
		var err error
		httpClient, err = buildK8sHTTPClient(caFile)
		if err != nil && opts.Enabled {
			return nil, fmt.Errorf("init k8s http client: %w", err)
		}
		if httpClient == nil {
			httpClient = &http.Client{}
		}
	}

	return &Watcher{
		enabled:      opts.Enabled,
		baseURL:      baseURL,
		apiPath:      apiPath,
		token:        opts.Token,
		tokenFile:    tokenFile,
		client:       httpClient,
		syncInterval: syncInterval,
		backoffBase:  backoffBase,
		backoffMax:   backoffMax,
		items:        make(map[string]WorkspaceItem),
	}, nil
}

// NewStaticWatcher creates an already-ready watcher populated with static items (primarily for tests).
func NewStaticWatcher(enabled bool, items []WorkspaceItem) *Watcher {
	w := &Watcher{
		enabled: enabled,
		items:   make(map[string]WorkspaceItem, len(items)),
	}
	w.replaceItems(items, "")
	w.ready.Store(true)
	return w
}

func buildK8sHTTPClient(caFile string) (*http.Client, error) {
	transport := &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   10 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
		IdleConnTimeout:       90 * time.Second,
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
			transport.TLSClientConfig = &tls.Config{
				RootCAs:    pool,
				MinVersion: tls.VersionTLS12,
			}
		}
	}

	// Note: Client.Timeout must be 0 so streaming Watch responses are not killed mid-stream.
	return &http.Client{Transport: transport}, nil
}

// Enabled reports whether workspace isolation is enabled.
func (w *Watcher) Enabled() bool {
	return w != nil && w.enabled
}

// Ready reports whether initial synchronization has completed (always true when disabled).
func (w *Watcher) Ready() bool {
	if w == nil || !w.enabled {
		return true
	}
	return w.ready.Load()
}

// Items returns a snapshot copy of all currently tracked workspace items in deterministic order.
func (w *Watcher) Items() []WorkspaceItem {
	if w == nil {
		return nil
	}
	w.mu.RLock()
	defer w.mu.RUnlock()
	out := make([]WorkspaceItem, 0, len(w.order))
	for _, k := range w.order {
		if item, ok := w.items[k]; ok {
			out = append(out, item)
		}
	}
	return out
}

// Run executes the List+Watch loop until ctx is canceled.
func (w *Watcher) Run(ctx context.Context) {
	if w == nil || !w.enabled {
		return
	}

	backoff := w.backoffBase
	for {
		if ctx.Err() != nil {
			return
		}

		rv := w.currentRV()
		if rv == "" || !w.ready.Load() {
			nextRV, err := w.list(ctx)
			if err != nil {
				if ctx.Err() != nil {
					return
				}
				if !sleepWithContext(ctx, backoff) {
					return
				}
				backoff = nextBackoff(backoff, w.backoffMax)
				continue
			}
			rv = nextRV
			backoff = w.backoffBase
		}

		err := w.watch(ctx, rv)
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, errWatchGone) {
			w.clearRV()
			backoff = w.backoffBase
			continue
		}
		if err != nil {
			if !sleepWithContext(ctx, backoff) {
				return
			}
			backoff = nextBackoff(backoff, w.backoffMax)
			continue
		}
		// Normal watch EOF / timeout -> relist cleanly to stay in sync.
		w.clearRV()
		backoff = w.backoffBase
	}
}

var errWatchGone = errors.New("watch resourceVersion expired (410 Gone)")

func (w *Watcher) authToken() string {
	if w.token != "" {
		return w.token
	}
	if w.tokenFile != "" {
		if b, err := os.ReadFile(w.tokenFile); err == nil {
			return strings.TrimSpace(string(b))
		}
	}
	return ""
}

func (w *Watcher) list(ctx context.Context) (string, error) {
	listCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	reqURL := w.baseURL + w.apiPath
	req, err := http.NewRequestWithContext(listCtx, http.MethodGet, reqURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/json")
	if tok := w.authToken(); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	resp, err := w.client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return "", fmt.Errorf("k8s list %s returned status %d", w.apiPath, resp.StatusCode)
	}

	var lr listResponse
	if err := json.NewDecoder(resp.Body).Decode(&lr); err != nil {
		return "", fmt.Errorf("decode k8s list response: %w", err)
	}

	w.replaceItems(lr.Items, lr.Metadata.ResourceVersion)
	w.ready.Store(true)
	return lr.Metadata.ResourceVersion, nil
}

func (w *Watcher) watch(ctx context.Context, rv string) error {
	q := url.Values{}
	q.Set("watch", "true")
	q.Set("allowWatchBookmarks", "true")
	if rv != "" {
		q.Set("resourceVersion", rv)
	}
	timeoutSec := int(w.syncInterval.Seconds())
	if timeoutSec < 1 {
		timeoutSec = 1
	}
	q.Set("timeoutSeconds", strconv.Itoa(timeoutSec))

	reqURL := w.baseURL + w.apiPath + "?" + q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, reqURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	if tok := w.authToken(); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}

	resp, err := w.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusGone {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return errWatchGone
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("k8s watch %s returned status %d", w.apiPath, resp.StatusCode)
	}

	reader := bufio.NewReaderSize(resp.Body, 64*1024)
	for {
		line, readErr := reader.ReadBytes('\n')
		if len(line) > 0 {
			trimmed := strings.TrimSpace(string(line))
			if trimmed != "" {
				if err := w.applyWatchLine([]byte(trimmed)); err != nil {
					return err
				}
			}
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				return nil
			}
			return readErr
		}
	}
}

func (w *Watcher) applyWatchLine(line []byte) error {
	var ev watchEvent
	if err := json.Unmarshal(line, &ev); err != nil {
		return fmt.Errorf("decode watch event: %w", err)
	}

	switch strings.ToUpper(ev.Type) {
	case "ADDED", "MODIFIED":
		var item WorkspaceItem
		if err := json.Unmarshal(ev.Object, &item); err != nil {
			return fmt.Errorf("decode watch object: %w", err)
		}
		w.upsertItem(item)
	case "DELETED":
		var item WorkspaceItem
		if err := json.Unmarshal(ev.Object, &item); err != nil {
			return fmt.Errorf("decode watch deleted object: %w", err)
		}
		w.deleteItem(item)
	case "BOOKMARK":
		var item WorkspaceItem
		if err := json.Unmarshal(ev.Object, &item); err == nil && item.Metadata.ResourceVersion != "" {
			w.mu.Lock()
			w.rv = item.Metadata.ResourceVersion
			w.mu.Unlock()
		}
	case "ERROR":
		var statusObj k8sStatusObject
		if err := json.Unmarshal(ev.Object, &statusObj); err == nil {
			if statusObj.Code == http.StatusGone || strings.EqualFold(statusObj.Reason, "Expired") {
				return errWatchGone
			}
			return fmt.Errorf("k8s watch error (%d %s): %s", statusObj.Code, statusObj.Reason, statusObj.Message)
		}
		return errors.New("k8s watch error event")
	}
	return nil
}

func itemKey(item WorkspaceItem) string {
	if name := strings.TrimSpace(item.Metadata.Name); name != "" {
		return name
	}
	return strings.TrimSpace(item.Metadata.UID)
}

func (w *Watcher) replaceItems(items []WorkspaceItem, rv string) {
	next := make(map[string]WorkspaceItem, len(items))
	order := make([]string, 0, len(items))
	for _, item := range items {
		k := itemKey(item)
		if k == "" {
			continue
		}
		if _, exists := next[k]; !exists {
			order = append(order, k)
		}
		next[k] = item
	}
	w.mu.Lock()
	w.items = next
	w.order = order
	w.rv = rv
	w.mu.Unlock()
}

func (w *Watcher) upsertItem(item WorkspaceItem) {
	k := itemKey(item)
	if k == "" {
		return
	}
	w.mu.Lock()
	if _, exists := w.items[k]; !exists {
		w.order = append(w.order, k)
	}
	w.items[k] = item
	if item.Metadata.ResourceVersion != "" {
		w.rv = item.Metadata.ResourceVersion
	}
	w.mu.Unlock()
}

func (w *Watcher) deleteItem(item WorkspaceItem) {
	k := itemKey(item)
	if k == "" {
		return
	}
	w.mu.Lock()
	delete(w.items, k)
	for i, existing := range w.order {
		if existing == k {
			w.order = append(w.order[:i], w.order[i+1:]...)
			break
		}
	}
	if item.Metadata.ResourceVersion != "" {
		w.rv = item.Metadata.ResourceVersion
	}
	w.mu.Unlock()
}

func (w *Watcher) currentRV() string {
	w.mu.RLock()
	defer w.mu.RUnlock()
	return w.rv
}

func (w *Watcher) clearRV() {
	w.mu.Lock()
	w.rv = ""
	w.mu.Unlock()
}

func nextBackoff(current, max time.Duration) time.Duration {
	next := current * 2
	if next > max {
		return max
	}
	return next
}

func sleepWithContext(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

func normalizeIdentity(val string) string {
	var b strings.Builder
	b.Grow(len(val))
	for _, r := range strings.ToLower(val) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func isIdenticalTokenNameMatch(memberName, rawUserLower string) bool {
	if rawUserLower == "" || memberName == "" {
		return false
	}
	tokens := strings.Fields(strings.ToLower(memberName))
	if len(tokens) == 0 {
		return false
	}
	for _, tok := range tokens {
		if tok != rawUserLower {
			return false
		}
	}
	return true
}

func extractNamespace(item WorkspaceItem) string {
	if ns := strings.TrimSpace(item.Spec.Namespace); ns != "" {
		return ns
	}
	if item.Status.NamespaceRef != nil {
		if ns := strings.TrimSpace(item.Status.NamespaceRef.Name); ns != "" {
			return ns
		}
	}
	if len(item.Metadata.Labels) > 0 {
		keys := make([]string, 0, len(item.Metadata.Labels))
		for k := range item.Metadata.Labels {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if strings.HasSuffix(k, "/namespace") {
				if ns := strings.TrimSpace(item.Metadata.Labels[k]); ns != "" {
					return ns
				}
			}
		}
	}
	return strings.TrimSpace(item.Metadata.Name)
}

// ResolveUserWorkspaces resolves all workspaces matching username or subject aliases,
// preserving exact parity with audit.js and workspace.ts matching rules.
func ResolveUserWorkspaces(items []WorkspaceItem, username string, subjects []string) []UserWorkspaceScope {
	rawUserLower := strings.ToLower(strings.TrimSpace(username))
	normUser := normalizeIdentity(username)

	subSet := make(map[string]struct{}, len(subjects))
	subLowers := make([]string, 0, len(subjects))
	normSet := make(map[string]struct{}, len(subjects)+1)

	if normUser != "" {
		normSet[normUser] = struct{}{}
	}
	for _, rawSub := range subjects {
		sTrim := strings.TrimSpace(rawSub)
		sLow := strings.ToLower(sTrim)
		if sLow != "" {
			if _, ok := subSet[sLow]; !ok {
				subSet[sLow] = struct{}{}
				subLowers = append(subLowers, sLow)
			}
		}
		if sNorm := normalizeIdentity(sTrim); sNorm != "" {
			normSet[sNorm] = struct{}{}
		}
	}

	if normUser == "" && len(subLowers) == 0 {
		return nil
	}

	matched := make([]UserWorkspaceScope, 0)
	seenNS := make(map[string]struct{})

	for _, item := range items {
		ns := extractNamespace(item)
		if ns == "" {
			continue
		}

		hasLabelMatch := false
		for lk, lv := range item.Metadata.Labels {
			if lv != "true" {
				continue
			}
			lowerK := strings.ToLower(lk)
			if rawUserLower != "" && strings.HasSuffix(lowerK, "/"+rawUserLower) {
				hasLabelMatch = true
				break
			}
			for _, sl := range subLowers {
				if strings.HasSuffix(lowerK, "/"+sl) {
					hasLabelMatch = true
					break
				}
			}
			if hasLabelMatch {
				break
			}
		}

		var matchedMember *Member
		for i := range item.Spec.Members {
			m := &item.Spec.Members[i]
			if m.ServiceAccount {
				continue
			}
			mSub := strings.ToLower(strings.TrimSpace(m.Subject))
			mNameLower := strings.ToLower(strings.TrimSpace(m.Name))
			mNorm := normalizeIdentity(m.Name)

			if mSub != "" {
				if _, ok := subSet[mSub]; ok {
					matchedMember = m
					break
				}
			}
			if rawUserLower != "" && (mSub == rawUserLower || mNameLower == rawUserLower) {
				matchedMember = m
				break
			}
			if mNameLower != "" {
				if _, ok := subSet[mNameLower]; ok {
					matchedMember = m
					break
				}
			}
			if mNorm != "" {
				if _, ok := normSet[mNorm]; ok {
					matchedMember = m
					break
				}
			}
			if isIdenticalTokenNameMatch(m.Name, rawUserLower) {
				matchedMember = m
				break
			}
		}

		if hasLabelMatch || matchedMember != nil {
			if _, exists := seenNS[ns]; !exists {
				seenNS[ns] = struct{}{}
				wsName := strings.TrimSpace(item.Metadata.Name)
				if wsName == "" {
					wsName = ns
				}
				role := "viewer"
				if matchedMember != nil && strings.TrimSpace(matchedMember.Role) != "" {
					role = strings.TrimSpace(matchedMember.Role)
				}
				matched = append(matched, UserWorkspaceScope{
					WorkspaceName: wsName,
					Namespace:     ns,
					Role:          role,
				})
			}
		}
	}

	return matched
}

// ResolveUserWorkspaces resolves user workspaces from the watcher's current snapshot.
func (w *Watcher) ResolveUserWorkspaces(username string, subjects []string) []UserWorkspaceScope {
	if w == nil || !w.enabled {
		return nil
	}
	return ResolveUserWorkspaces(w.Items(), username, subjects)
}

// ResolveAllowedNamespaces returns the allowed namespaces for the user, or [NoWorkspaceSentinel] if none.
func (w *Watcher) ResolveAllowedNamespaces(username string, subjects []string) []string {
	scopes := w.ResolveUserWorkspaces(username, subjects)
	if len(scopes) == 0 {
		return []string{NoWorkspaceSentinel}
	}
	out := make([]string, 0, len(scopes))
	for _, s := range scopes {
		out = append(out, s.Namespace)
	}
	return out
}

// AllNamespaces returns all unique sorted namespaces known to the watcher (or nil when disabled).
func (w *Watcher) AllNamespaces() []string {
	if w == nil || !w.enabled {
		return nil
	}
	items := w.Items()
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, item := range items {
		ns := extractNamespace(item)
		if ns != "" {
			if _, exists := seen[ns]; !exists {
				seen[ns] = struct{}{}
				out = append(out, ns)
			}
		}
	}
	sort.Strings(out)
	return out
}
