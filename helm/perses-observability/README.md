# perses-observability Umbrella Helm Chart

Turnkey Kubernetes Helm chart bundling the complete **Perses + VictoriaMetrics + VictoriaLogs + observability-ui** observability stack.

## Included Components

| Component | Chart / Image | Role |
| :--- | :--- | :--- |
| **VictoriaLogs Single** | `victoriametrics/victoria-logs` | Log database, LogsQL query engine & VMUI |
| **VictoriaLogs Collector** | `victoriametrics/vlagent` DaemonSet | Kubernetes pod logs & host kernel/syslog collection |
| **Kubernetes Event Exporter** | `ghcr.io/resmoio/kubernetes-event-exporter` | Streams Kubernetes cluster lifecycle events into VictoriaLogs |
| **VictoriaMetrics Single** | `victoria-metrics-single` (`0.51.0`) | Time-series metrics DB & PromQL scraper (`node-exporter`, `kube-state-metrics`, `dcgm-exporter`, `cAdvisor`) |
| **Perses Backend** | `perses` (`0.24.0`, app `v0.55.1`) | Untouched upstream Go backend with auth, RBAC, dashboards & plugin serving |
| **Enhanced UI Shell** | `observability-ui` | Custom React UI + hardened Go BFF gateway enforcing auth, tenant namespace scoping, and guest share tokens |
| **`vmauth` & `oauth2-proxy`** | `vmauth.enabled: true`; `oauth2Proxy.enabled: false` | `vmauth` auth/denylist proxy (enabled by default) & optional `oauth2-proxy` OIDC gate for VMUI |

---

## Installation

### 1. Build Subchart Dependencies
```bash
helm dependency build .
```

### 2. Validate Before Deploying
```bash
helm lint .
helm template observability . -n observability > /dev/null
```

### 3. Install / Upgrade
```bash
helm upgrade --install observability . \
  --namespace observability \
  --create-namespace \
  --set persesAuth.nativeAdminPassword="replace-with-strong-password" \
  --set persesAuth.encryptionKey="replace-with-32-byte-secret-key!!"
```

If serving behind HTTPS/TLS (for example via Gateway API `HTTPRoute`), enable `perses.config.security.cookie.secure: true` and `observabilityUi.httpRoute.enabled: true`:

```bash
helm upgrade --install observability . \
  --namespace observability \
  --set perses.config.security.cookie.secure=true \
  --set observabilityUi.httpRoute.enabled=true \
  --set observabilityUi.httpRoute.hostname="perses.example.com" \
  --set observabilityUi.httpRoute.parentGateway.name="main-gateway" \
  --set observabilityUi.httpRoute.parentGateway.namespace="gateway-system"
```

### Production Hardening Overlay (`values-prod.yaml`)

`values.yaml` keeps dev/k3s-friendly defaults (`perses.config.security.cookie.secure: false`, `observabilityUi.workspaceIsolation.enabled: false`, and `10.42.0.0/16` in `observabilityUi.trustedProxyCidrs`). For production deployments, layer `values-prod.yaml` on top:

```bash
helm upgrade --install observability . \
  --namespace observability \
  --create-namespace \
  -f values.yaml \
  -f values-prod.yaml \
  --set persesAuth.nativeAdminPassword="replace-with-strong-password" \
  --set persesAuth.encryptionKey="replace-with-32-byte-secret-key!!"
```

`values-prod.yaml` sets:
- `perses.config.security.cookie.secure: true`
- `observabilityUi.workspaceIsolation.enabled: true`
- `observabilityUi.trustedProxyCidrs: ["127.0.0.1/32", "::1/128"]` (override with your exact Gateway/Ingress pod CIDR if an in-cluster proxy forwards identity headers)

---

## Key Configuration Values

| Parameter | Default | Description |
| :--- | :--- | :--- |
| `victoriaLogs.enabled` | `true` | Deploy VictoriaLogs StatefulSet (`false` uses `victoriaLogs.serviceUrl`) |
| `victoriaLogs.persistence.storageClassName` | `""` | StorageClass for VictoriaLogs PVC (`""` = cluster default) |
| `subcharts.victoriaMetricsEnabled` | `true` | Deploy `victoria-metrics-single` subchart |
| `victoriaMetrics.server.persistentVolume.storageClassName` | `""` | StorageClass for VictoriaMetrics PVC (`""` = cluster default) |
| `subcharts.persesEnabled` | `true` | Deploy upstream `perses` Go backend subchart |
| `perses.persistence.storageClass` | unset | StorageClass for Perses PVC (omitted = cluster default; set explicitly if needed) |
| `persesAuth.encryptionKey` | `ChangeMe...` | 32-byte AES-256 encryption key for Perses tokens |
| `persesAuth.nativeAdminPassword` | `changeme` | Provisioned native `admin` user password |
| `persesProvisioning.bootstrapUsers` | `true` | Bootstrap initial admin user and `admin`/`editor`/`viewer` GlobalRoles independently of starter data |
| `persesProvisioning.enabled` | `true` | Provision starter datasources, project, and dashboards (`false` for an empty start managed purely in the UI) |
| `persesProvisioning.seedDatasources` | `true` | Seed starter `VictoriaMetrics` and `VictoriaLogs` GlobalDatasources when `persesProvisioning.enabled` is `true` |
| `persesProvisioning.seedProjects` | `true` | Seed starter project (`persesProvisioning.projectName`) when `persesProvisioning.enabled` is `true` |
| `persesProvisioning.seedDashboards` | `true` | Seed starter dashboards when `persesProvisioning.enabled` and `seedProjects` are `true` |
| `perses.config.security.authentication.disable_sign_up` | `true` | Disable self-service local user sign-up via the UI / `/api/v1/users` (admins manage users & SSO) |
| `perses.config.security.cookie.secure` | `false` | Set to `true` when exposed over HTTPS |
| `observabilityUi.enabled` | `true` | Deploy `observability-ui` frontend container |
| `observabilityUi.image.repository` | `ghcr.io/observability/observability-ui` | Custom UI container image repository |
| `observabilityUi.httpRoute.enabled` | `false` | Create Gateway API `HTTPRoute` for the UI |

---

## Public Embeds & Scoped Share Tokens

Admin-managed public dashboard/panel embeds (`?share=<token>`) are served through the Go BFF without enabling Perses `guest` permissions:
1. The Go BFF authenticates public share requests server-side using the dedicated read-only `perses-bff-reader` service account (`persesAuth.bffReaderUsername` / `persesAuth.bffReaderPassword`, provisioned when `persesProvisioning.bootstrapUsers` is `true`).
2. Share tokens are stored as SHA-256 hashes in the Kubernetes Secret `observabilityUi.publicShares.secretName` (default `perses-ui-public-shares`) and validated via `X-Perses-Share-Token` strictly for the shared dashboard and its datasources/variables, enforcing the token's pinned namespace(s) on every `/proxy/*` query.
3. In a dashboard's **Share & Embed** modal (admin only), select **Public (Scoped Share Token)**, choose an explicit tenant namespace scope, and click **Publish Public Link** (the raw token is displayed once upon creation).
