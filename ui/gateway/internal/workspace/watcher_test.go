package workspace

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sync/atomic"
	"testing"
	"time"
)

func TestResolveUserWorkspacesExactMatching(t *testing.T) {
	items := []WorkspaceItem{
		{
			Metadata: ItemMetadata{
				Name:   "ws-alpha",
				Labels: map[string]string{"perses.dev/user": "bob", "evil.example.com/mallory": "true"},
			},
			Spec: ItemSpec{
				Namespace: "team-alpha",
				Members: []Member{
					{Name: "Alice", Role: "editor", Subject: "uuid-alice-123"},
					{Name: "sa-bot", Role: "admin", ServiceAccount: true, Subject: "eve"},
				},
			},
		},
		{
			Metadata: ItemMetadata{
				Name:   "ws-beta",
				Labels: map[string]string{"observability.io/user": "uuid-charlie"},
			},
			Status: ItemStatus{
				NamespaceRef: &NamespaceRef{Name: "team-beta"},
			},
		},
		{
			Metadata: ItemMetadata{
				Name:   "ws-gamma",
				Labels: map[string]string{"custom.io/namespace": "team-gamma"},
			},
			Spec: ItemSpec{
				Members: []Member{
					{Name: "John.Doe", Role: "operator"},
					{Name: "dan dan", Role: "viewer"},
				},
			},
		},
	}

	w := NewStaticWatcher(true, items)

	// Alice matches via exact case-insensitive spec.members name
	if got := w.ResolveAllowedNamespaces("alice", nil); !reflect.DeepEqual(got, []string{"team-alpha"}) {
		t.Errorf("alice namespaces = %v, want [team-alpha]", got)
	}
	// Bob matches via explicit perses.dev/user label
	if got := w.ResolveAllowedNamespaces("BOB", nil); !reflect.DeepEqual(got, []string{"team-alpha"}) {
		t.Errorf("bob namespaces = %v, want [team-alpha]", got)
	}
	// Charlie matches via explicit observability.io/user label on subject and status.namespaceRef.name
	if got := w.ResolveAllowedNamespaces("charlie", []string{"UUID-Charlie"}); !reflect.DeepEqual(got, []string{"team-beta"}) {
		t.Errorf("charlie namespaces = %v, want [team-beta]", got)
	}
	// Exact member match for John.Doe succeeds, but fuzzy johndoe MUST NOT match
	if got := w.ResolveAllowedNamespaces("john.doe", nil); !reflect.DeepEqual(got, []string{"team-gamma"}) {
		t.Errorf("john.doe namespaces = %v, want [team-gamma]", got)
	}
	if got := w.ResolveAllowedNamespaces("johndoe", nil); !reflect.DeepEqual(got, []string{NoWorkspaceSentinel}) {
		t.Errorf("fuzzy johndoe must not match John.Doe, got %v", got)
	}
	// Repeated token ("dan dan" vs "dan") MUST NOT match
	if got := w.ResolveAllowedNamespaces("dan", nil); !reflect.DeepEqual(got, []string{NoWorkspaceSentinel}) {
		t.Errorf("dan must not match 'dan dan', got %v", got)
	}
	// Arbitrary <anything>/<user>: "true" label wildcard MUST NOT match
	if got := w.ResolveAllowedNamespaces("mallory", nil); !reflect.DeepEqual(got, []string{NoWorkspaceSentinel}) {
		t.Errorf("arbitrary prefix label must not match mallory, got %v", got)
	}
	// ServiceAccount member must be ignored -> eve gets sentinel
	if got := w.ResolveAllowedNamespaces("eve", []string{"eve"}); !reflect.DeepEqual(got, []string{NoWorkspaceSentinel}) {
		t.Errorf("eve namespaces = %v, want [%s]", got, NoWorkspaceSentinel)
	}
}

func TestWatcherListWatch410RelistAndTransientErrors(t *testing.T) {
	var listCalls atomic.Int32
	var watchCalls atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/apis/otterscale.io/v1alpha1/workspaces" {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Authorization") != "Bearer test-sa-token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}

		if r.URL.Query().Get("watch") == "true" {
			call := watchCalls.Add(1)
			switch call {
			case 1:
				// Stream ADDED + BOOKMARK + ERROR 410 Gone
				w.Header().Set("Content-Type", "application/json")
				flusher := w.(http.Flusher)
				_, _ = w.Write([]byte(`{"type":"ADDED","object":{"metadata":{"name":"ws-2","resourceVersion":"11","labels":{"perses.dev/user":"alice"}},"spec":{"namespace":"team-b"}}}` + "\n"))
				flusher.Flush()
				_, _ = w.Write([]byte(`{"type":"BOOKMARK","object":{"metadata":{"resourceVersion":"12"}}}` + "\n"))
				flusher.Flush()
				_, _ = w.Write([]byte(`{"type":"ERROR","object":{"kind":"Status","code":410,"reason":"Expired","message":"too old resource version"}}` + "\n"))
				flusher.Flush()
				return
			case 2:
				// Transient 500 error (must preserve last-known-good map!)
				http.Error(w, "temporary api error", http.StatusInternalServerError)
				return
			default:
				// Hold open until client cancels
				w.Header().Set("Content-Type", "application/json")
				w.(http.Flusher).Flush()
				<-r.Context().Done()
				return
			}
		}

		call := listCalls.Add(1)
		resp := listResponse{}
		if call == 1 {
			resp.Metadata.ResourceVersion = "10"
			resp.Items = []WorkspaceItem{
				{
					Metadata: ItemMetadata{Name: "ws-1", Labels: map[string]string{"perses.dev/user": "alice"}},
					Spec:     ItemSpec{Namespace: "team-a"},
				},
			}
		} else {
			resp.Metadata.ResourceVersion = "20"
			resp.Items = []WorkspaceItem{
				{
					Metadata: ItemMetadata{Name: "ws-1", Labels: map[string]string{"perses.dev/user": "alice"}},
					Spec:     ItemSpec{Namespace: "team-a"},
				},
				{
					Metadata: ItemMetadata{Name: "ws-2", Labels: map[string]string{"perses.dev/user": "alice"}},
					Spec:     ItemSpec{Namespace: "team-b"},
				},
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer srv.Close()

	watcher, err := NewWatcher(Options{
		Enabled:      true,
		BaseURL:      srv.URL,
		APIPath:      "/apis/otterscale.io/v1alpha1/workspaces",
		Token:        "test-sa-token",
		HTTPClient:   srv.Client(),
		SyncInterval: 5 * time.Second,
		BackoffBase:  15 * time.Millisecond,
		BackoffMax:   50 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("NewWatcher: %v", err)
	}

	if watcher.Ready() {
		t.Fatal("expected watcher.Ready() == false before initial list")
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		watcher.Run(ctx)
		close(done)
	}()

	// Wait until 410 relist + watch recovery completes.
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if watcher.Ready() && listCalls.Load() >= 2 && watchCalls.Load() >= 3 {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}

	if !watcher.Ready() {
		t.Fatal("expected watcher.Ready() == true after sync")
	}
	if listCalls.Load() < 2 {
		t.Fatalf("expected relist after 410 Gone, listCalls=%d", listCalls.Load())
	}

	got := watcher.ResolveAllowedNamespaces("alice", nil)
	if !reflect.DeepEqual(got, []string{"team-a", "team-b"}) {
		t.Errorf("ResolveAllowedNamespaces(alice) = %v, want [team-a team-b]", got)
	}

	allNS := watcher.AllNamespaces()
	if !reflect.DeepEqual(allNS, []string{"team-a", "team-b"}) {
		t.Errorf("AllNamespaces() = %v, want [team-a team-b]", allNS)
	}

	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("watcher.Run did not exit on context cancellation")
	}
}
