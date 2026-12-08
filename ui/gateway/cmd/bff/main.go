package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"observability/bff/internal/audit"
	"observability/bff/internal/config"
	"observability/bff/internal/perses"
	"observability/bff/internal/proxy"
	"observability/bff/internal/server"
	"observability/bff/internal/shares"
	"observability/bff/internal/workspace"
)

func main() {
	healthcheckFlag := flag.Bool("healthcheck", false, "probe local /healthz endpoint and exit 0 if healthy")
	flag.Parse()

	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("load config: %v", err)
	}

	if *healthcheckFlag {
		os.Exit(runHealthcheck(cfg.ListenAddr))
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	watcher, err := workspace.NewWatcher(workspace.Options{
		Enabled:      cfg.WorkspaceIsolationEnabled,
		APIPath:      cfg.WorkspaceAPIPath,
		SyncInterval: cfg.WorkspaceSyncInterval,
	})
	if err != nil {
		log.Fatalf("init workspace watcher: %v", err)
	}
	if cfg.WorkspaceIsolationEnabled {
		go watcher.Run(ctx)
	}

	persesClient := perses.NewClient(perses.Options{
		UpstreamURL:     cfg.PersesUpstream,
		ServiceUsername: cfg.BFFPersesUsername,
		ServicePassword: cfg.BFFPersesPassword,
	})

	proxyHandler := proxy.NewHandler(proxy.Options{
		UpstreamURL:  cfg.PersesUpstream,
		PersesClient: persesClient,
	})

	shareStore, err := initShareStore(cfg)
	if err != nil {
		log.Fatalf("init share store: %v", err)
	}

	trustedChecker := audit.NewTrustedProxyChecker(cfg.TrustedProxyCIDRs)
	var auditOut io.Writer = os.Stdout
	if cfg.AuditLogPath != "" {
		auditFile, openErr := audit.OpenFile(cfg.AuditLogPath)
		if openErr != nil {
			log.Fatalf("open audit log %q: %v", cfg.AuditLogPath, openErr)
		}
		defer auditFile.Close()
		auditOut = io.MultiWriter(os.Stdout, auditFile)
	}
	auditLogger := audit.NewLogger(auditOut, trustedChecker)

	srv := server.New(server.Dependencies{
		Config:       cfg,
		Watcher:      watcher,
		PersesClient: persesClient,
		ProxyHandler: proxyHandler,
		ShareStore:   shareStore,
		AuditLogger:  auditLogger,
		TrustedProxy: trustedChecker,
	})

	httpServer := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           srv,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		// WriteTimeout is intentionally 0 so long-lived SSE live tail streams are not terminated.
		WriteTimeout: 0,
	}

	errCh := make(chan error, 1)
	go func() {
		log.Printf("perses-ui-bff listening on %s (upstream=%s, workspace_isolation=%v)",
			cfg.ListenAddr, cfg.PersesUpstream.String(), cfg.WorkspaceIsolationEnabled)
		if listenErr := httpServer.ListenAndServe(); listenErr != nil && !errors.Is(listenErr, http.ErrServerClosed) {
			errCh <- listenErr
		}
		close(errCh)
	}()

	select {
	case <-ctx.Done():
		log.Printf("shutdown signal received; draining connections")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if sErr := httpServer.Shutdown(shutdownCtx); sErr != nil {
			log.Printf("graceful shutdown error: %v", sErr)
		}
	case listenErr := <-errCh:
		if listenErr != nil {
			log.Fatalf("http server failed: %v", listenErr)
		}
	}
}

func initShareStore(cfg *config.Config) (*shares.Store, error) {
	if cfg.SharesFilePath != "" {
		return shares.NewStore(shares.NewFileBackend(cfg.SharesFilePath), cfg.WorkspaceIsolationEnabled), nil
	}
	if cfg.SharesNamespace != "" {
		k8sBackend, err := shares.NewK8sSecretBackend(shares.K8sSecretOptions{
			Namespace:  cfg.SharesNamespace,
			SecretName: cfg.SharesSecretName,
		})
		if err != nil {
			return nil, err
		}
		return shares.NewStore(k8sBackend, cfg.WorkspaceIsolationEnabled), nil
	}
	return shares.NewStore(shares.NewMemoryBackend(nil), cfg.WorkspaceIsolationEnabled), nil
}

func runHealthcheck(listenAddr string) int {
	host, port, err := net.SplitHostPort(listenAddr)
	if err != nil {
		fmt.Fprintf(os.Stderr, "invalid LISTEN_ADDR %q: %v\n", listenAddr, err)
		return 1
	}
	if host == "" || host == "0.0.0.0" || host == "::" {
		host = "127.0.0.1"
	}
	probeURL := fmt.Sprintf("http://%s/healthz", net.JoinHostPort(host, port))
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get(probeURL)
	if err != nil {
		fmt.Fprintf(os.Stderr, "healthcheck failed: %v\n", err)
		return 1
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1024))
	if resp.StatusCode != http.StatusOK {
		fmt.Fprintf(os.Stderr, "healthcheck returned status %d\n", resp.StatusCode)
		return 1
	}
	return 0
}
