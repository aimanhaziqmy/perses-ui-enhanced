# observability-ui

An open-source React observability UI shell, Go Backend-for-Frontend (BFF) gateway, and turnkey Kubernetes umbrella Helm chart combining **Perses** (untouched upstream Go backend + lazy-loaded `@perses-dev/*` modules), **VictoriaMetrics**, **VictoriaLogs**, and **VictoriaTraces / Jaeger / Tempo** into one unified observability stack.

---

## Architecture Overview

```mermaid
flowchart LR
  User["Browser Client (Light/Dark UI)"] -->|HTTPS| GW["Kubernetes Gateway API (HTTPRoute / ListenerSet)"]
  GW -->|HTTP :8080| BFF["observability-ui (Go BFF + React SPA)"]

  subgraph Auth ["Authentication & RBAC"]
    IdP["External OIDC / OAuth2 IdP (Keycloak, Okta, Google, GitHub)"]
    Native["Perses Native Auth (Break-Glass Admin)"]
  end

  BFF -->|"/api/*, /proxy/*, /plugins/*"| Perses["Perses Go Backend (:8080)"]
  BFF -.->|"client-go Informer (Workspace / Namespace Map)"| K8sAPI["Kubernetes API"]
  Perses <-->|"OIDC / OAuth2 Code + PKCE"| IdP
  Perses <--> Native
  Perses -->|"/perses (GlobalVariables, Dashboards, Users, Roles)"| PVC["Perses Storage (PVC)"]

  subgraph Telemetry ["Cluster Telemetry & Ingestion"]
    Collectors["vlagent & Event Exporter"] --> VL["VictoriaLogs (:9428)"]
    Exporters["Node / DCGM / Kube-State Exporters"] --> VM["VictoriaMetrics (:8428)"]
    OTel["OTLP Services"] --> VT["VictoriaTraces / Jaeger / Tempo"]
  end

  Perses -->|"LogsQL + SSE Live Tail"| VL
  Perses -->|"PromQL (Dashboards, Hosts, Alert Rules)"| VM
  Perses -->|"TraceQL / Jaeger API"| VT
```

- **Untouched Upstream Perses Backend**: Uses official `persesdev/perses` (`v0.55.1+`) for authentication, RBAC, dashboards, projects, datasources, proxy routing, and remote plugin serving.
- **Hardened Go BFF Gateway (`ui/gateway/`, `observability/bff`)**:
  - Serves the static Vite SPA (`STATIC_DIR`) and proxies `/api/*`, `/proxy/*`, and `/plugins/*` to Perses with structured JSON audit logging (`internal/audit`), trusted-proxy forwarding controls, and `/healthz`.
  - Exposes `GET /api/me` (resolved user identity, roles, and allowed tenant namespaces), `GET /api/public/branding` (unauthenticated login-page branding from Perses `GlobalVariable: site_branding_config`), and `GET/POST/DELETE /api/shares` (SHA-256 hashed opaque `?share=<token>` public dashboard embeds).
  - Enforces server-side tenant namespace scoping on every `/proxy/*` request (`internal/proxy`): `prom-label-proxy` AST rewriting for PromQL, stripped & enforced `extra_filters` for VictoriaLogs LogsQL + SSE streaming `/select/logsql/tail`, and balanced-syntax TraceQL + server-side trace span verification (`TraceResponseMatchesNamespaces`).
  - Uses a `client-go` Kubernetes informer (`internal/workspace`) to map OIDC subjects/groups to permitted `Workspace` / `Namespace` resources without shell loops or unauthenticated map files.
- **Route-Level Bundle Splitting (`<PersesRuntimeBoundary>`)**:
  - Heavy `@perses-dev/*` modules (`@perses-dev/dashboards`, `@perses-dev/explore`, `@perses-dev/plugin-system`) are lazy-loaded only on `/dashboards/*` and `/explore/metrics/*`, keeping `/login` and custom explorers (`/explore/logs`, `/explore/traces`, `/alerts`, `/hosts`, `/settings`) fast and lightweight.
  - Embedded `<ViewDashboard>` and `<ViewExplore>` use `@perses-dev/*` Module Federation singletons with a tested ESM/`__esModule` interop contract (`ui/src/app/perses/federation-chunk.ts`).

### Datasource Proxy & Tenant-Scoping Flow

```mermaid
flowchart LR
    B["Browser<br/>(React UI, @perses-dev SDK)"]

    subgraph GW["Go BFF (ui/gateway)"]
        PROXY["proxy.Handler<br/>/proxy/* tenant scoping<br/>(RewriteScopedRequest, proxy.go:286)"]
    end

    subgraph PERS["Perses server (:8080)"]
        REG["Datasource registry<br/>(GlobalDatasource / Datasource,<br/>seeded via 02-globaldatasources.json)"]
        PXY["Perses proxy<br/>(HTTPProxy plugin: url + secret)"]
    end

    VM[("VictoriaMetrics :8428<br/>(Prometheus API)")]
    VMAUTH["vmauth :8427<br/>(shared-credential auth proxy,<br/>vmauth.enabled=true)"]
    VL[("VictoriaLogs :9428")]
    VT[("VictoriaTraces :10428<br/>/select/jaeger API")]
    JA["Jaeger :16686<br/>(optional, jaeger.enabled)"]

    B -- "GET / POST /proxy/globaldatasources/&lt;name&gt;/...<br/>(or /proxy/projects/&lt;project&gt;/datasources/&lt;name&gt;/...)" --> PROXY
    PROXY -- "rewritten, tenant-scoped path<br/>+ caller auth (or SA auth for ?share=)" --> REG
    REG --> PXY
    PXY -- "metrics (PrometheusDatasource)" --> VM
    PXY -- "logs (VictoriaLogsDatasource,<br/>vmauth-perses-secret)" --> VMAUTH
    VMAUTH --> VL
    PXY -. "logs (if vmauth.enabled=false)" .-> VL
    PXY -- "traces (JaegerDatasource)" --> VT
    PXY -. "traces (if jaeger.enabled)" .-> JA
```

---

## Features

- **Unified Navigation & Dual Theme**: Crisp Light and Dark themes across MUI components and ECharts (`LiteEChart` + Perses panels), with zero hardcoded hex colors in feature modules and WCAG-verified contrast.
- **Dynamic Site Branding & SSO Config Generator (`System → Site settings`)**: Customize the application name, subtitle, organization label, monogram badge, or upload a custom PNG/SVG/JPG/WebP logo directly in the UI (served unauthenticated via `GET /api/public/branding` for the login screen). Includes an **SSO & Identity Providers** panel to inspect `/api/config` providers and generate Helm `values.yaml` + Callback URI snippets for **Keycloak**, **Generic OIDC**, **Google**, and **GitHub** (with `disable_sign_up: true` by default).
- **Query Activity Analytics (`System → Site settings → Query Activity`)**: Server-side VictoriaLogs `| stats` aggregation summarizing query throughput, latency percentiles (`p50`/`p95`), top actors, normalized query shapes, and recent failed requests.
- **Dual Authentication (OIDC / OAuth2 SSO + Native Fallback)**: Renders configured SSO login buttons alongside native username/password authentication, with Keycloak RP-Initiated Logout and global `401` session-expiry redirect.
- **UI-Driven Data Sources (`Integrations → Data sources`)**: Create, edit, delete, and live-probe Global and Project Datasources, Secrets, and Variables directly in the UI.
- **Local Users & RBAC (`Organization → Users` & `Roles`)**: Manage local native users, Global Roles, Project Roles, and RoleBindings for both native and SSO users.
- **Projects, Interactive Dashboards & Grafana Import (`Dashboards`)**: Create/delete Perses projects and folders, create or clone dashboards, or import Perses JSON and **Grafana Dashboard JSON** (converted via Perses `/api/migrate`), plus interactive edit & save via `@perses-dev/dashboards`.
- **VictoriaLogs Explorer (`Explorer → Logs`)**:
  - Multi-tab LogsQL query editor with cluster-wide shared presets (`GlobalVariable: log_presets_config`), dynamic datasource selector, and time range / UTC toggle.
  - Server-side log level filtering (`Error`, `Warning`, `Info`, `Debug`, `Other`) and single-pass `switch()` stacked severity bar histogram with click-to-zoom bucket selection.
  - **SSE Live Tail** streamed through the Go BFF (`/select/logsql/tail`) alongside **Keyset Cursor Pagination (`Latest`, `← Newer`, `Older →`)** and virtualized row rendering.
  - **Chunked Streaming Export** (CSV, JSON, and low-RAM JSONL/NDJSON) with progress and cancellation, plus an interactive **Log Detail Drawer** (`Table` / `JSON`, `+ filter` chips, and keyboard navigation).
- **Distributed Tracing (`Explorer → Traces`)**: Query Jaeger v1, Jaeger v2 (`/api/v3` OTLP JSON), VictoriaTraces, or Tempo datasources with service/operation/tag/duration filters, virtualized span waterfall drawer, span attributes inspector, and one-click **Search in Logs** correlation.
- **Infrastructure Hosts, On-Demand Checks & Backend Alerting**: Real-time node CPU, memory, uptime, OS badges, Kubernetes metadata, and NVIDIA DCGM GPU metrics (7 batched/filtered PromQL queries), **On-Demand Checks (Client-Evaluated)** (`GlobalVariable: alert_rules_config`), `vmalert` / Alertmanager backend rules, and Kubernetes Cluster Events.
- **Flexible Gateway Ingress**: Supports standard `HTTPRoute` or an optional dedicated-port HTTPS `ListenerSet` (`observabilityUi.listenerSet.enabled=true`).

---

## Repository Layout

```text
.
├── .github/workflows/ci.yml    # Go BFF (vet, test -race, build), UI (typecheck, lint --max-warnings=0, Vitest, build), & Helm lint CI
├── helm/
│   └── perses-observability/   # Turnkey umbrella Helm chart (VictoriaLogs + VictoriaMetrics + Perses + UI + NetworkPolicies)
├── template/
│   └── docker/                 # Standalone Docker Compose template (Perses + UI + bootstrap.sh)
├── ui/
│   ├── e2e/                    # Playwright + @axe-core/playwright accessibility, theme, and UI E2E specs
│   ├── gateway/                # Go BFF gateway (cmd/bff, internal/{audit,config,perses,promql,proxy,server,shares,workspace})
│   ├── src/
│   │   ├── app/                # App shell, layout, router, providers, lazy <PersesRuntimeBoundary>
│   │   ├── components/ui/      # Shared UI primitives (ViewStates, JsonViewer, LiteEChart, AppErrorBoundary)
│   │   ├── features/           # Isolated feature modules (auth, dashboards, logs, metrics, traces, alerts, hosts, datasources, users, roles, site-settings, workspace)
│   │   ├── lib/                # API clients, queryKeys, RBAC, workspace scoping, virtual windowing, unit formatting, export
│   │   └── theme/              # Light/Dark MUI & ECharts theme tokens
│   └── Dockerfile              # Multi-stage Node 24 + Go 1.27.4 -> Alpine 3.21 unprivileged BFF image (no .js.map shipped)
├── LICENSE
├── NOTICE
└── README.md
```

---

## Quick Start (Helm Chart Deployment)

### Prerequisites
- Kubernetes `1.26+`
- Helm `3.12+`
- A default `StorageClass` in the cluster (or specify `storageClassName` / `storageClass` in values)

### 1. Build Chart Dependencies
```bash
cd helm/perses-observability
helm dependency build
```

### 2. Deploy the Full Stack
The chart enforces Helm `fail` guards against default/placeholder secrets. Override `persesAuth.nativeAdminPassword` and `persesAuth.encryptionKey` (plus any `vmauth` secrets if enabled) on install:

```bash
helm upgrade --install observability ./helm/perses-observability \
  --namespace observability \
  --create-namespace \
  --set persesAuth.nativeAdminPassword="your-strong-password" \
  --set persesAuth.encryptionKey="exactly-32-byte-aes256-secretkey"
```

### 3. Access the UI
```bash
kubectl port-forward -n observability svc/observability-ui 8080:8080
```
Open `http://localhost:8080` and sign in with `admin` (`persesAuth.nativeAdminUsername`) and the password you configured in `persesAuth.nativeAdminPassword`.

---

## Distributed Tracing (Jaeger / VictoriaTraces / Tempo)

### 1. Optional Built-in Jaeger v2 Deployment
The `perses-observability` Helm chart includes an optional, disabled-by-default Jaeger v2 (`2.23.0`) all-in-one Deployment & Service (Apache 2.0):

```bash
helm upgrade --install observability ./helm/perses-observability \
  --namespace observability \
  --reuse-values \
  --set jaeger.enabled=true
```

This exposes OTLP gRPC (`4317`), OTLP HTTP (`4318`), and Query HTTP (`16686`) on `svc/jaeger.<namespace>.svc.cluster.local`.

### 2. Add the Trace Data Source in the UI
Go to **Integrations → Data sources → + Add data source**:
- **Plugin Kind**:
  - `Jaeger / VictoriaTraces (JaegerDatasource)` — works with Jaeger v1 (`/api/services`), Jaeger v2 (`/api/v3/services` OTLP JSON), and VictoriaTraces (`/select/jaeger`).
  - `Tempo Traces (TempoDatasource)` — works with Grafana Tempo (`/api/search`).
- **Endpoint URL** examples:
  - Jaeger in-cluster: `http://jaeger.observability.svc.cluster.local:16686`
  - VictoriaTraces in-cluster: `http://<victoria-traces-svc>:10428/select/jaeger`
- Click **Test** to verify live connectivity, then open **Explorer → Traces**.

### 3. Instrumenting Applications (OTLP)
```bash
OTEL_SERVICE_NAME=my-service
OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger.observability.svc.cluster.local:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
```

Clicking **Search in Logs** inside the Span Waterfall Drawer opens **Explorer → Logs** pre-filled with the selected `traceId`.

---

## Multi-Tenancy, RBAC & Scoped Public Shares

### 1. Role-Based UI & API Access
All write/admin UI controls are gated by Perses RBAC permissions (`/api/v1/users/{username}/permissions`):
- **Organization (`Users`, `Roles`)** and **System → Site settings** are hidden from non-admin users.
- **Dashboards** opens in read-only mode (`isReadonly`) for viewers, hiding **New project**, **New dashboard**, **Edit**, **Clone**, and **Delete**.
- **Integrations → Data sources** and **Alerting → On-Demand Checks** stay read-only, hiding write actions.
- **Explorer (`Metrics`, `Logs`, `Traces`)** and **Infrastructure (`Events`)** remain open for querying. **Infrastructure → Hosts** (node/DCGM GPU metrics) is an admin-plane view: because node-level metrics lack Kubernetes `namespace` labels, non-admin users see an admin-plane notice when `workspaceIsolation.enabled=true`.

To grant OIDC users Viewer access, assign a Perses Project `RoleBinding` (e.g., `viewer`) on their specific Project under **Organization → Users** (or via `/api/v1/projects/{project}/rolebindings`).

### 2. Server-Side Tenant Isolation & Workspace Scoping
- **Standalone Docker / non-Kubernetes**: Works with zero namespace assumptions; Perses **Projects** are the isolation boundary.
- **Kubernetes Workspace Isolation**: When `workspaceIsolation.enabled=true`, the Go BFF (`internal/workspace`) watches Kubernetes `Workspace` / `Namespace` resources via `client-go`, resolves the caller's permitted namespaces on `GET /api/me`, and enforces namespace scoping server-side on every `/proxy/*` PromQL, LogsQL, and TraceQL/trace-by-ID request (`internal/proxy`). Admin users remain unscoped.
- **Scoped Public Dashboard Shares**:
  - Site admins can publish or revoke opaque `?share=<token>` links from any dashboard's **Share & Embed** modal, pinned to specific tenant namespace(s).
  - The Go BFF (`internal/shares`) stores SHA-256 hashed tokens and validates `X-Perses-Share-Token` server-side, permitting read-only access strictly for that shared dashboard and its datasources/variables while enforcing the token's `allowedNamespaces` on every `/proxy/*` query.

---

## Building & Testing

### Container Image
```bash
docker build -t ghcr.io/observability/observability-ui:v1.3.6 ./ui
```

### Go BFF Gateway (`ui/gateway`)
```bash
cd ui/gateway
go vet ./...
go test -race ./...
CGO_ENABLED=0 go build -o /tmp/bff ./cmd/bff
```

### Frontend UI (`ui`)
Run a Perses backend locally (default `http://localhost:8080`) or update the proxy target in `ui/vite.config.ts`, then:

```bash
cd ui
npm ci
npm run dev

# Verification suite
npm run typecheck  # TypeScript --noEmit
npm run lint       # ESLint --max-warnings=0 + feature-boundary enforcement
npm test           # Vitest unit & component tests
npm run build      # Production Vite bundle
CI=true npm run test:e2e  # Playwright + axe-core E2E & accessibility suite
```
