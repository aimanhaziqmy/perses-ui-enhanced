# Developer & Maintainer Guide (`observability-ui`)

This guide is for human engineers and AI agents modifying the **React + TypeScript SPA & Go BFF Gateway** (`ui/`) or the **Helm umbrella chart** (`helm/perses-observability/`).

---

## 1. Repository Layout

```text
.
├── .github/workflows/ci.yml    # Go BFF (vet, test -race, build), UI (typecheck, lint, test, build), Helm lint CI
├── helm/
│   └── perses-observability/   # Main open-source Helm umbrella chart (Perses + VictoriaLogs + VictoriaMetrics + VictoriaTraces + UI + NetworkPolicies)
├── template/
│   └── docker/                 # Standalone Docker Compose template (Perses + UI + bootstrap.sh)
├── ui/
│   ├── Dockerfile              # Multi-stage Node 24 + Go 1.24.4 -> Alpine 3.21 unprivileged BFF image
│   ├── .dockerignore           # Excludes node_modules and dist from Docker build context
│   ├── gateway/                # Go BFF gateway (module observability/bff)
│   │   ├── cmd/bff/            # BFF entrypoint
│   │   └── internal/
│   │       ├── audit/          # Structured JSON audit middleware & trusted-proxy CIDR checks
│   │       ├── config/         # Environment config & validation
│   │       ├── perses/         # Caller verification (/api/v1/users/{actor}/permissions), SA client, RBAC views
│   │       ├── promql/         # prom-label-proxy AST namespace scoping for PromQL & match[] selectors
│   │       ├── proxy/          # /proxy/* scoping (PromQL, LogsQL + SSE tail, TraceQL/Jaeger/OTLP span filtering)
│   │       ├── server/         # HTTP router, /api/me, /api/shares, /api/public/branding, static SPA serving
│   │       ├── shares/         # SHA-256 hashed public shares store (K8s Secret with RV concurrency + FileBackend)
│   │       └── workspace/      # Kubernetes List+Watch workspace/namespace resolver
│   ├── e2e/                    # Playwright + @axe-core/playwright E2E & accessibility specs
│   └── src/
│       ├── app/                # App shell, layout, router, providers, lazy <PersesRuntimeBoundary>
│       ├── components/ui/      # Shared UI primitives (ViewStates, JsonViewer, LiteEChart, AppErrorBoundary)
│       ├── features/           # Isolated feature modules (auth, dashboards, logs, metrics, traces, alerts, hosts, datasources, users, roles, site-settings, workspace)
│       ├── lib/                # API clients, queryKeys, RBAC, workspace scoping, virtual windowing, formatting, export
│       └── theme/              # Light/Dark MUI & ECharts theme tokens
├── LICENSE
├── NOTICE
└── README.md
```

---

## 2. Architecture & Security Boundaries

Request and data flow:

1. **Browser → Go BFF (`observability-ui`, `:8080`)**
   - Serves the static Vite SPA (`STATIC_DIR`, default `/usr/share/nginx/html`) with security headers and gzip compression.
   - Emits structured `perses_audit` JSON logs to stdout (`internal/audit`) for API, proxy, auth, and share requests.
   - `VerifyCaller` (`internal/perses`) extracts a single unambiguous credential (Bearer JWT, Perses JWT cookies, or trusted-proxy headers only from `TRUSTED_PROXY_CIDRS` — loopback `127.0.0.1/32,::1/128` by default) and verifies it authoritatively against Perses `/api/v1/users/{actor}/permissions`.
   - Enforces server-side tenant namespace scoping on `/proxy/*` (`internal/proxy`) when `WORKSPACE_ISOLATION_ENABLED=true` for non-admin callers and public `?share=<token>` embeds:
     - **PromQL**: `prom-label-proxy` AST rewriting for `query` and `match[]`, plus response filtering for `/api/v1/alerts` and `/api/v1/rules`.
     - **LogsQL**: strips client-supplied `extra_filters*` / `extra_label*`, injects server-enforced `extra_filters` and query filters, and streams `/select/logsql/tail` over SSE.
     - **Traces**: balanced-syntax TraceQL rewriting, multi-namespace Jaeger `/api/services` & `/api/traces` fan-out, and span-level `FilterTraceResponseByNamespaces` stripping foreign spans, unused processes, and foreign NDJSON chunks on `KindTraceByID`.

2. **Go BFF → Stock Perses (`v0.55.1+`, `:8080`)**
   - Perses runs **unmodified** (`persesdev/perses`) for clean upstream upgrades.
   - Handles authentication (native + OIDC/OAuth2), `GlobalRole` RBAC, dashboards, projects, and datasource HTTP proxying.
   - `disable_sign_up: true` prevents self-registration.

3. **Perses → `vmauth` (`:8427`) → VictoriaLogs (`:9428`) / VictoriaMetrics (`:8428`)**
   - Perses queries VictoriaLogs through `vmauth` using a provisioned `GlobalSecret` (`vmauth-perses-secret`) for `perses-readonly`.
   - In OSS mode (`vmauth.enterpriseEnabled: false`), `vmauth` acts as a shared-credential auth/denylist proxy (`/delete.*`, `/internal/.*`, `/insert.*` denied); multi-tenant isolation is enforced by the Go BFF (`observabilityUi.workspaceIsolation.enabled: true`).
   - `NetworkPolicy` (`backend-networkpolicies.yaml`) locks down ingress to Perses, VictoriaMetrics, VictoriaLogs, VictoriaTraces, Jaeger, and `vmauth`. Direct `oauth2-proxy` -> `vmauth` ingress is gated on `vmauth.enterpriseEnabled: true`.

---

## 3. Rules & Guardrails for Edits

1. **Keep it vendor-neutral & license-safe:**
   - Only Apache 2.0 / MIT compatible dependencies.
   - Never hardcode company names, internal IPs, or proprietary domains in `ui/`, `helm/perses-observability/`, or docs.
   - Keep Kubernetes-specific features (`observabilityUi.workspaceIsolation.enabled`) optional (`false` by default) so standalone Docker / bare-host deployments continue to work.

2. **Feature-boundary & theme discipline (`ui/src/`):**
   - Keep feature modules under `ui/src/features/<feature>/` isolated; shared code belongs in `ui/src/lib/` or `ui/src/components/ui/`.
   - Use MUI / `theme/appTheme.ts` palette tokens — no hardcoded hex colors in feature modules.

3. **Perses `HTTPProxy` + `GlobalSecret`:**
   - Stock Perses `v0.55.1` strips inline `Authorization` headers from `HTTPProxy.spec.headers`.
   - Always configure datasource auth via a Perses `GlobalSecret` (`basicAuth`, `bearerToken`, etc.) referenced by `"secret": "<secret-name>"` in `HTTPProxy.spec`.

4. **Helm Template Nil-Safety & Upgrades:**
   - Guard new nested `values.yaml` keys with nil-safe checks (e.g., `{{- if and .Values.feature .Values.feature.enabled }}`) so `helm upgrade --reuse-values` never panics on older releases.

5. **Pinned Versions & Secrets:**
   - Never use `:latest` image tags in Helm `values.yaml` or `Dockerfile`.
   - Never commit plaintext production credentials; use `vmauth.existingSecret`, `persesAuth.existingSecret`, `oauth2Proxy.caSecretName`, and `victoriaLogs.archive.existingSecret`.

---

## 4. Local Validation Commands

### Go BFF Gateway (`ui/gateway`)
```bash
cd ui/gateway
go vet ./...
go test -race ./...
CGO_ENABLED=0 go build -o /tmp/bff ./cmd/bff
```

### Frontend UI (`ui`)
```bash
cd ui
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

### Docker Image Build
```bash
docker build -t observability-ui:dev ./ui
```

### Helm Chart Lint & Template Rendering
```bash
helm lint ./helm/perses-observability

# Render with optional features enabled to verify all conditional templates:
helm template test-release ./helm/perses-observability \
  --set security.allowInsecureDefaults=true \
  --set collector.k8sAudit.enabled=true \
  --set victoriaLogs.archive.enabled=true \
  --set victoriaLogs.archive.s3Bucket=audit-worm \
  --set oauth2Proxy.enabled=true \
  --set observabilityUi.workspaceIsolation.enabled=true \
  --set jaeger.enabled=true
```
