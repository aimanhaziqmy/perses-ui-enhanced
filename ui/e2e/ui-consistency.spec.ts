import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

interface RouteExpectation {
  path: string;
  title: string;
}

const ALL_ROUTES: RouteExpectation[] = [
  { path: '/dashboards', title: 'Dashboards' },
  { path: '/explore', title: 'Metrics Explorer' },
  { path: '/explore/logs', title: 'Logs Explorer' },
  { path: '/explore/traces', title: 'Traces Explorer' },
  { path: '/alerts', title: 'Alert Rules' },
  { path: '/alerts/backend', title: 'Backend Rules & Alerts' },
  { path: '/events', title: 'Cluster Events' },
  { path: '/hosts', title: 'Hosts' },
  { path: '/datasources', title: 'Data Sources' },
  { path: '/secrets', title: 'Secrets' },
  { path: '/variables', title: 'Variables' },
  { path: '/users', title: 'Users' },
  { path: '/roles', title: 'Roles & Permissions' },
  { path: '/settings', title: 'Site Settings' },
  { path: '/about', title: 'About' },
];

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

const THEMES = ['light', 'dark'] as const;

const SAMPLE_TRACE_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

async function installApiMocks(
  page: Page,
  options: {
    username?: string;
    themeMode?: 'light' | 'dark';
    workspaceScoped?: boolean;
    mockExplorePlugins?: boolean;
  } = {},
): Promise<void> {
  const username = options.username ?? 'admin';
  const themeMode = options.themeMode ?? 'light';
  const workspaceScoped = options.workspaceScoped ?? false;
  const mockExplorePlugins = options.mockExplorePlugins ?? false;

  await page.addInitScript(
    ({ user, theme }) => {
      window.sessionStorage.setItem('perses-current-user', user);
      window.localStorage.setItem('perses-theme-mode', theme);
    },
    { user: username, theme: themeMode },
  );

  const nowSec = Math.floor(Date.now() / 1000);
  const nowIso = new Date().toISOString();
  const prevIso = new Date(Date.now() - 5 * 60_000).toISOString();
  const prev2Iso = new Date(Date.now() - 10 * 60_000).toISOString();

  const logEntries = [
    {
      _time: nowIso,
      _msg: 'Payment gateway timeout while committing checkout transaction',
      _stream: '{kubernetes.pod_namespace="payments-prod",kubernetes.container_name="checkout-api"}',
      level: 'error',
      'kubernetes.pod_namespace': 'payments-prod',
      'kubernetes.container_name': 'checkout-api',
      'service.name': 'checkout-api',
      trace_id: SAMPLE_TRACE_ID,
    },
    {
      _time: prevIso,
      _msg: 'Retrying upstream authorization token refresh',
      _stream: '{kubernetes.pod_namespace="payments-prod",kubernetes.container_name="payment-worker"}',
      level: 'warn',
      'kubernetes.pod_namespace': 'payments-prod',
      'kubernetes.container_name': 'payment-worker',
      'service.name': 'payment-worker',
    },
    {
      _time: prev2Iso,
      _msg: 'Order settlement batch completed successfully',
      _stream: '{kubernetes.pod_namespace="orders-prod",kubernetes.container_name="orders-svc"}',
      level: 'info',
      'kubernetes.pod_namespace': 'orders-prod',
      'kubernetes.container_name': 'orders-svc',
      'service.name': 'orders-svc',
    },
  ];

  const projects = [
    {
      kind: 'Project',
      metadata: { name: 'observability', createdAt: nowIso, updatedAt: nowIso },
      spec: { display: { name: 'Observability' } },
    },
    {
      kind: 'Project',
      metadata: { name: 'payments-prod', createdAt: nowIso, updatedAt: nowIso },
      spec: { display: { name: 'Payments Prod' } },
    },
    {
      kind: 'Project',
      metadata: { name: 'orders-prod', createdAt: nowIso, updatedAt: nowIso },
      spec: { display: { name: 'Orders Prod' } },
    },
  ];

  const globalDatasources = [
    {
      kind: 'GlobalDatasource',
      metadata: { name: 'prom-main', createdAt: nowIso, updatedAt: nowIso },
      spec: {
        default: true,
        display: { name: 'Prometheus Main' },
        plugin: {
          kind: 'PrometheusDatasource',
          spec: { proxy: { kind: 'HTTPProxy', spec: { url: 'http://prometheus:9090' } } },
        },
      },
    },
    {
      kind: 'GlobalDatasource',
      metadata: { name: 'vlogs-main', createdAt: nowIso, updatedAt: nowIso },
      spec: {
        default: true,
        display: { name: 'VictoriaLogs Main' },
        plugin: {
          kind: 'VictoriaLogsDatasource',
          spec: { proxy: { kind: 'HTTPProxy', spec: { url: 'http://victorialogs:9428' } } },
        },
      },
    },
    {
      kind: 'GlobalDatasource',
      metadata: { name: 'tempo-main', createdAt: nowIso, updatedAt: nowIso },
      spec: {
        default: true,
        display: { name: 'Tempo Main' },
        plugin: {
          kind: 'TempoDatasource',
          spec: { proxy: { kind: 'HTTPProxy', spec: { url: 'http://tempo:3200' } } },
        },
      },
    },
  ];

  const dashboards = [
    {
      kind: 'Dashboard',
      metadata: { name: 'cluster-overview', project: 'observability', createdAt: nowIso, updatedAt: nowIso },
      spec: {
        display: { name: 'Cluster Overview' },
        duration: '1h',
        layouts: [],
        panels: {},
        variables: [
          {
            kind: 'TextVariable',
            spec: {
              name: 'env',
              display: { name: 'Environment' },
              value: 'prod',
            },
          },
          {
            kind: 'ListVariable',
            spec: {
              name: 'region',
              display: { name: 'Region' },
              allowMultiple: false,
              allowAllValue: true,
              plugin: { kind: 'StaticListVariable', spec: { values: ['us-east', 'us-west'] } },
            },
          },
          {
            kind: 'ListVariable',
            spec: {
              name: 'services',
              display: { name: 'Services' },
              allowMultiple: true,
              allowAllValue: true,
              plugin: { kind: 'StaticListVariable', spec: { values: ['api', 'worker', 'db'] } },
            },
          },
        ],
      },
    },
  ];

  const users = [
    {
      kind: 'User',
      metadata: { name: 'admin', createdAt: nowIso, updatedAt: nowIso },
      spec: { firstName: 'Site', lastName: 'Admin' },
    },
    {
      kind: 'User',
      metadata: { name: 'alice', createdAt: nowIso, updatedAt: nowIso },
      spec: { firstName: 'Alice', lastName: 'Operator' },
    },
  ];

  const globalRoles = [
    {
      kind: 'GlobalRole',
      metadata: { name: 'admin', createdAt: nowIso, updatedAt: nowIso },
      spec: { permissions: [{ actions: ['*'], scopes: ['*'] }] },
    },
    {
      kind: 'GlobalRole',
      metadata: { name: 'editor', createdAt: nowIso, updatedAt: nowIso },
      spec: { permissions: [{ actions: ['read', 'create', 'update'], scopes: ['Dashboard', 'Folder'] }] },
    },
  ];

  const globalRoleBindings = [
    {
      kind: 'GlobalRoleBinding',
      metadata: { name: 'admin-binding', createdAt: nowIso, updatedAt: nowIso },
      spec: { role: 'admin', subjects: [{ kind: 'User', name: 'admin' }] },
    },
    {
      kind: 'GlobalRoleBinding',
      metadata: { name: 'alice-binding', createdAt: nowIso, updatedAt: nowIso },
      spec: { role: 'editor', subjects: [{ kind: 'User', name: 'alice' }] },
    },
  ];

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;

    // Only intercept API, proxy, and plugin calls
    if (
      !pathname.startsWith('/api/') &&
      !pathname.startsWith('/proxy/') &&
      !pathname.startsWith('/plugins')
    ) {
      return route.continue();
    }

    const json = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });

    if (pathname === '/api/public/branding') {
      return json({
        appName: 'Perses',
        appSubtitle: 'Observability · Metrics, Traces & Logs',
        orgName: 'Observability',
        logoUrl: '',
        logoText: 'P',
      });
    }

    if (pathname === '/api/me') {
      const isAdmin = !workspaceScoped && username === 'admin';
      return json({
        authenticated: true,
        authEnabled: true,
        username,
        sub: username,
        isSiteAdmin: isAdmin,
        roles: isAdmin ? ['admin'] : ['editor'],
        allowedViews: isAdmin
          ? ['dashboards', 'metrics', 'logs', 'traces', 'alerts', 'events', 'hosts', 'datasources', 'users', 'roles', 'settings', 'about']
          : ['dashboards', 'metrics', 'logs', 'traces', 'alerts', 'events', 'about'],
        workspaceIsolationEnabled: workspaceScoped,
        workspaces: workspaceScoped
          ? [
              { workspaceName: 'payments-ws', namespace: 'payments-prod', role: 'editor' },
              { workspaceName: 'orders-ws', namespace: 'orders-prod', role: 'viewer' },
            ]
          : [],
        allowedNamespaces: workspaceScoped ? ['payments-prod', 'orders-prod'] : [],
        availableNamespaces: isAdmin ? ['payments-prod', 'orders-prod'] : [],
        oidcEndSessionEnabled: false,
      });
    }

    if (pathname === '/api/shares') {
      return json({ shares: [] });
    }

    if (pathname === '/api/config') {
      return json({
        security: {
          enable_auth: true,
          readonly: false,
          authentication: {
            disable_sign_up: false,
            providers: { enable_native: true, oauth: [], oidc: [] },
          },
        },
        frontend: { explorer: { enable: true } },
      });
    }

    if (pathname === '/api/auth/refresh') {
      return json({ ok: true });
    }
    if (pathname === '/api/auth/logout') {
      return json({ loggedOut: true });
    }

    if (pathname === '/api/v1/health') {
      return json({
        buildTime: '2026-01-01T00:00:00Z',
        version: '0.55.1',
        commit: 'test-sha',
        database: true,
      });
    }

    if (pathname === '/api/v1/plugins') {
      if (mockExplorePlugins) {
        return json([
          {
            kind: 'PluginModule',
            metadata: { name: 'MockProm', version: '0.1.0' },
            spec: {
              plugins: [
                {
                  kind: 'Datasource',
                  spec: {
                    name: 'PrometheusDatasource',
                    display: { name: 'Prometheus Datasource' },
                  },
                },
                {
                  kind: 'Explore',
                  spec: {
                    name: 'PrometheusExplorer',
                    display: { name: 'Metrics' },
                  },
                },
              ],
            },
          },
          {
            kind: 'PluginModule',
            metadata: { name: 'MockTempo', version: '0.1.0' },
            spec: {
              plugins: [
                {
                  kind: 'Explore',
                  spec: {
                    name: 'TempoExplorer',
                    display: { name: 'Traces' },
                  },
                },
              ],
            },
          },
        ]);
      }
      return json([]);
    }

    if (mockExplorePlugins && pathname.startsWith('/plugins/')) {
      const mockRemoteDefs: Record<string, { exportName: string; content: string; usesHostSdk?: boolean }> = {
        MockProm: { exportName: 'PrometheusExplorer', content: 'Mock Prometheus Explorer Panel', usesHostSdk: true },
        MockTempo: { exportName: 'TempoExplorer', content: 'Mock Tempo Explorer Panel' },
      };
      const manifestMatch = /^\/plugins\/([^~]+)~([^/]+)\/mf-manifest\.json$/.exec(pathname);
      if (manifestMatch) {
        const [, moduleName, version] = manifestMatch;
        const def = mockRemoteDefs[moduleName];
        if (def) {
          return json({
            id: moduleName,
            name: moduleName,
            metaData: {
              name: moduleName,
              type: 'app',
              buildInfo: { buildVersion: version, buildName: moduleName },
              remoteEntry: { name: 'remoteEntry.js', path: '', type: 'global' },
              types: { path: '', name: '', zip: '', api: '' },
              globalName: moduleName,
              pluginVersion: version,
              publicPath: 'auto',
            },
            shared: [],
            remotes: [],
            exposes: [
              {
                id: `${moduleName}:${def.exportName}`,
                name: def.exportName,
                path: `./${def.exportName}`,
                assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
              },
            ],
          });
        }
      }
      const entryMatch = /^\/plugins\/([^~]+)~([^/]+)\/remoteEntry\.js$/.exec(pathname);
      if (entryMatch) {
        const [, moduleName] = entryMatch;
        const def = mockRemoteDefs[moduleName];
        if (def) {
          const body = def.usesHostSdk
            ? `
              (function() {
                var sharedScope = null;
                async function resolveShared(name) {
                  var entries = sharedScope && sharedScope[name];
                  var ver = entries && Object.keys(entries)[0];
                  var entry = ver && entries[ver];
                  if (!entry) return null;
                  if (typeof entry.lib === 'function') return entry.lib();
                  if (typeof entry.get === 'function') {
                    var factory = await entry.get();
                    return typeof factory === 'function' ? factory() : factory;
                  }
                  return null;
                }
                window[${JSON.stringify(moduleName)}] = {
                  init: function(scope) { sharedScope = scope; },
                  get: function() {
                    return async function() {
                      var React = await resolveShared('react');
                      var PS = await resolveShared('@perses-dev/plugin-system');
                      return {
                        ${def.exportName}: function() {
                          var store = PS.useDatasourceStore();
                          var query = PS.useListDatasourceSelectItems('PrometheusDatasource');
                          var names = (query.data || []).flatMap(function(g) {
                            return g.items.map(function(i) { return i.name; });
                          }).join(', ');
                          return React.createElement(
                            'div',
                            { 'data-testid': 'mock-prom-panel' },
                            ${JSON.stringify(def.content)} + ' | scope=' + (store.project || 'global') + ' | datasources=' + names
                          );
                        }
                      };
                    };
                  }
                };
              })();
            `
            : `window[${JSON.stringify(moduleName)}] = { init: function() {}, get: function() { return function() { return { ${def.exportName}: function() { return ${JSON.stringify(def.content)}; } }; }; } };`;
          return route.fulfill({
            status: 200,
            contentType: 'application/javascript',
            body,
          });
        }
      }
    }

    if (pathname === '/api/v1/projects') {
      return json(projects);
    }

    if (pathname === '/api/v1/globaldatasources') {
      return json(globalDatasources);
    }

    if (pathname === '/api/v1/globalsecrets') {
      return json([
        {
          kind: 'GlobalSecret',
          metadata: { name: 'prom-basic-auth', createdAt: nowIso, updatedAt: nowIso },
          spec: { basicAuth: { username: 'metrics-reader', password: '***' } },
        },
      ]);
    }

    if (pathname === '/api/v1/globalvariables') {
      return json([
        {
          kind: 'GlobalVariable',
          metadata: { name: 'cluster_env', createdAt: nowIso, updatedAt: nowIso },
          spec: {
            kind: 'TextVariable',
            spec: { name: 'cluster_env', value: 'production', constant: true },
          },
        },
      ]);
    }

    if (pathname.startsWith('/api/v1/globalvariables/')) {
      return json({ message: 'not found' }, 404);
    }

    if (pathname === '/api/v1/users') {
      return json(users);
    }

    if (pathname === `/api/v1/users/${encodeURIComponent(username)}/permissions`) {
      if (username === 'admin') {
        return json({ '*': [{ actions: ['*'], scopes: ['*'] }] });
      }
      return json({
        'payments-prod': [{ actions: ['read', 'create', 'update'], scopes: ['Dashboard', 'Datasource'] }],
        'orders-prod': [{ actions: ['read'], scopes: ['Dashboard', 'Datasource'] }],
      });
    }

    if (pathname === '/api/v1/globalroles') {
      return json(globalRoles);
    }

    if (pathname === '/api/v1/globalrolebindings') {
      return json(globalRoleBindings);
    }

    const singleDashboardMatch = /^\/api\/v1\/projects\/([^/]+)\/dashboards\/([^/]+)$/.exec(pathname);
    if (singleDashboardMatch) {
      const [, projectName, dashboardName] = singleDashboardMatch;
      const found = dashboards.find(
        (d) => d.metadata.project === projectName && d.metadata.name === dashboardName,
      );
      if (found) {
        return json(found);
      }
      return json({ message: 'Dashboard not found' }, 404);
    }

    const projectMatch = /^\/api\/v1\/projects\/([^/]+)\/([^/]+)$/.exec(pathname);
    if (projectMatch) {
      const [, projectName, resourceType] = projectMatch;
      if (resourceType === 'dashboards') {
        return json(projectName === 'observability' ? dashboards : []);
      }
      if (resourceType === 'datasources') {
        if (projectName === 'payments-prod') {
          return json([
            {
              kind: 'Datasource',
              metadata: { name: 'prom-payments', project: 'payments-prod', createdAt: nowIso, updatedAt: nowIso },
              spec: {
                default: true,
                display: { name: 'Prometheus Payments' },
                plugin: {
                  kind: 'PrometheusDatasource',
                  spec: { proxy: { kind: 'HTTPProxy', spec: { url: 'http://prometheus-payments:9090' } } },
                },
              },
            },
          ]);
        }
        return json([]);
      }
      if (resourceType === 'folders') {
        return json([]);
      }
      if (resourceType === 'secrets') {
        return json([]);
      }
      if (resourceType === 'variables') {
        return json([]);
      }
      if (resourceType === 'roles') {
        return json([]);
      }
      if (resourceType === 'rolebindings') {
        return json([]);
      }
    }

    if (pathname.startsWith('/api/v1/')) {
      return json([]);
    }

    // Proxy endpoints for Prometheus, VictoriaLogs, and Tempo
    if (pathname.startsWith('/proxy/')) {
      if (pathname.endsWith('/api/v1/query')) {
        const expr = url.searchParams.get('query') ?? '';
        if (expr.includes('kube_node_info')) {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                {
                  metric: {
                    node: 'worker-node-01',
                    internal_ip: '10.0.1.11',
                    kubelet_version: 'v1.31.2',
                    kernel_version: '6.8.0-45-generic',
                    os_image: 'Ubuntu 24.04.1 LTS',
                  },
                  value: [nowSec, '1'],
                },
                {
                  metric: {
                    node: 'worker-node-02',
                    internal_ip: '10.0.1.12',
                    kubelet_version: 'v1.31.2',
                    kernel_version: '6.8.0-45-generic',
                    os_image: 'Ubuntu 24.04.1 LTS',
                  },
                  value: [nowSec, '1'],
                },
              ],
            },
          });
        }
        if (expr.includes('kube_node_role')) {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                { metric: { node: 'worker-node-01', role: 'worker' }, value: [nowSec, '1'] },
                { metric: { node: 'worker-node-02', role: 'worker' }, value: [nowSec, '1'] },
              ],
            },
          });
        }
        if (expr.includes('node_uname_info')) {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                { metric: { node: 'worker-node-01', machine: 'x86_64', sysname: 'Linux' }, value: [nowSec, '1'] },
                { metric: { node: 'worker-node-02', machine: 'x86_64', sysname: 'Linux' }, value: [nowSec, '1'] },
              ],
            },
          });
        }
        if (expr.includes('node_cpu_seconds_total') && expr.startsWith('count')) {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                { metric: { node: 'worker-node-01' }, value: [nowSec, '16'] },
                { metric: { node: 'worker-node-02' }, value: [nowSec, '16'] },
              ],
            },
          });
        }
        if (expr.includes('node_cpu_seconds_total')) {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                { metric: { node: 'worker-node-01' }, value: [nowSec, '34.2'] },
                { metric: { node: 'worker-node-02' }, value: [nowSec, '68.5'] },
              ],
            },
          });
        }
        if (expr.includes('MemAvailable')) {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                { metric: { node: 'worker-node-01' }, value: [nowSec, '52.4'] },
                { metric: { node: 'worker-node-02' }, value: [nowSec, '71.8'] },
              ],
            },
          });
        }
        if (expr.includes('MemTotal')) {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                { metric: { node: 'worker-node-01' }, value: [nowSec, String(64 * 1024 ** 3)] },
                { metric: { node: 'worker-node-02' }, value: [nowSec, String(64 * 1024 ** 3)] },
              ],
            },
          });
        }
        if (expr.includes('node_boot_time_seconds')) {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                { metric: { node: 'worker-node-01' }, value: [nowSec, '864000'] },
                { metric: { node: 'worker-node-02' }, value: [nowSec, '432000'] },
              ],
            },
          });
        }
        if (expr === 'up') {
          return json({
            status: 'success',
            data: {
              resultType: 'vector',
              result: [
                { metric: { node: 'worker-node-01', instance: '10.0.1.11:9100' }, value: [nowSec, '1'] },
                { metric: { node: 'worker-node-02', instance: '10.0.1.12:9100' }, value: [nowSec, '1'] },
              ],
            },
          });
        }
        return json({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { node: 'worker-node-01' }, value: [nowSec, '18.5'] }],
          },
        });
      }

      if (pathname.endsWith('/api/v1/rules')) {
        return json({
          status: 'success',
          data: {
            groups: [
              {
                name: 'cluster-rules',
                file: '/etc/prometheus/rules.yml',
                interval: 30,
                rules: [
                  {
                    name: 'HighNodeCPU',
                    query: 'avg by (node) (rate(node_cpu_seconds_total[5m])) > 0.8',
                    duration: 300,
                    type: 'alerting',
                    state: 'inactive',
                    health: 'ok',
                    alerts: [],
                  },
                ],
              },
            ],
          },
        });
      }

      if (pathname.endsWith('/api/v1/status/buildinfo')) {
        return json({ status: 'success', data: { version: '2.53.0' } });
      }

      if (pathname.endsWith('/select/logsql/query')) {
        const q = url.searchParams.get('query') ?? '*';
        const filtered =
          q.includes('err|fatal|crit|panic') && !q.includes('NOT')
            ? logEntries.filter((e) => e.level === 'error')
            : logEntries;
        return route.fulfill({
          status: 200,
          contentType: 'application/x-ndjson',
          body: filtered.map((e) => JSON.stringify(e)).join('\n'),
        });
      }

      if (pathname.endsWith('/select/logsql/hits')) {
        return json({
          hits: [
            {
              timestamps: [prev2Iso, prevIso, nowIso],
              values: [1, 1, 1],
            },
          ],
        });
      }

      if (pathname.endsWith('/select/logsql/field_names')) {
        return json({
          values: [
            { value: 'level', hits: 3 },
            { value: 'kubernetes.pod_namespace', hits: 3 },
            { value: 'kubernetes.container_name', hits: 3 },
            { value: 'service.name', hits: 3 },
          ],
        });
      }

      if (pathname.endsWith('/select/logsql/field_values')) {
        return json({
          values: [
            { value: 'error', hits: 1 },
            { value: 'warn', hits: 1 },
            { value: 'info', hits: 1 },
          ],
        });
      }

      if (pathname.endsWith('/api/search/tag/service.name/values')) {
        return json({ tagValues: ['checkout-api', 'payment-worker'] });
      }

      if (pathname.endsWith('/api/search')) {
        return json({
          traces: [
            {
              traceID: SAMPLE_TRACE_ID,
              rootServiceName: 'checkout-api',
              rootTraceName: 'POST /api/checkout',
              startTimeUnixNano: String(BigInt(Date.now()) * 1_000_000n),
              durationMs: 142,
            },
          ],
        });
      }

      if (pathname.includes(`/api/traces/${SAMPLE_TRACE_ID}`)) {
        const startNano = BigInt(Date.now() - 1000) * 1_000_000n;
        return json({
          batches: [
            {
              resource: {
                attributes: [
                  { key: 'service.name', value: { stringValue: 'checkout-api' } },
                  { key: 'k8s.namespace.name', value: { stringValue: 'payments-prod' } },
                ],
              },
              scopeSpans: [
                {
                  spans: [
                    {
                      traceId: SAMPLE_TRACE_ID,
                      spanId: 'span-root-001',
                      name: 'POST /api/checkout',
                      startTimeUnixNano: String(startNano),
                      endTimeUnixNano: String(startNano + 142_000_000n),
                      attributes: [
                        { key: 'http.method', value: { stringValue: 'POST' } },
                        { key: 'http.status_code', value: { intValue: '200' } },
                      ],
                      events: [
                        {
                          timeUnixNano: String(startNano + 25_000_000n),
                          name: 'payment.authorized',
                          attributes: [{ key: 'provider', value: { stringValue: 'stripe' } }],
                        },
                      ],
                    },
                    {
                      traceId: SAMPLE_TRACE_ID,
                      spanId: 'span-child-002',
                      parentSpanId: 'span-root-001',
                      name: 'SELECT orders',
                      startTimeUnixNano: String(startNano + 30_000_000n),
                      endTimeUnixNano: String(startNano + 90_000_000n),
                      attributes: [{ key: 'db.system', value: { stringValue: 'postgresql' } }],
                    },
                  ],
                },
              ],
            },
          ],
        });
      }
    }

    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"message":"unmocked"}' });
  });
}

test.describe('Phase 4 UI Consistency, Accessibility & Theme Guardrails', () => {
  for (const theme of THEMES) {
    for (const vp of VIEWPORTS) {
      test(`all 15 routes render cleanly with 0 pageerror, 0 overflow, Title Case header, and 0 serious/critical axe violations (${theme} / ${vp.name})`, async ({
        page,
      }) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await installApiMocks(page, { username: 'admin', themeMode: theme });

        const pageErrors: string[] = [];
        page.on('pageerror', (err) => {
          pageErrors.push(`${err.name}: ${err.message}`);
        });

        for (const routeInfo of ALL_ROUTES) {
          await page.goto(routeInfo.path, { waitUntil: 'domcontentloaded' });
          const header = page.locator('header');
          await expect(header).toBeVisible();
          await expect(header).toContainText(routeInfo.title);
          const headerTitleStyle = await header.locator('.MuiTypography-subtitle1').first().evaluate((el) => ({
            innerText: (el as HTMLElement).innerText.trim(),
            textTransform: getComputedStyle(el).textTransform,
          }));
          expect(headerTitleStyle.innerText).toBe(routeInfo.title);
          expect(headerTitleStyle.textTransform).not.toBe('uppercase');

          // Wait briefly for route lazy-load Suspense & initial query settle
          await page.waitForSelector('main', { state: 'visible' });
          await page.waitForTimeout(250);

          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }));
          expect(
            overflow.scrollWidth,
            `Horizontal overflow on ${routeInfo.path} (${theme}/${vp.name}): scrollWidth=${overflow.scrollWidth}, innerWidth=${overflow.innerWidth}`,
          ).toBeLessThanOrEqual(overflow.innerWidth);

          const axeResults = await new AxeBuilder({ page }).analyze();
          const severeViolations = axeResults.violations.filter(
            (v) => v.impact === 'serious' || v.impact === 'critical',
          );
          expect(
            severeViolations,
            `Axe serious/critical violations on ${routeInfo.path} (${theme}/${vp.name}): ${JSON.stringify(
              severeViolations.map((v) => ({
                id: v.id,
                impact: v.impact,
                nodes: v.nodes.slice(0, 3).map((n) => ({ html: n.html, summary: n.failureSummary })),
              })),
              null,
              2,
            )}`,
          ).toEqual([]);
        }

        expect(pageErrors, `Uncaught pageerrors: ${pageErrors.join(' | ')}`).toEqual([]);
      });
    }
  }

  test('dark mode dialogs, drawers, and popovers never leak #2A2E42 paper background and pass axe', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installApiMocks(page, { username: 'admin', themeMode: 'dark' });

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const assertNoSevereAxe = async (label: string) => {
      const results = await new AxeBuilder({ page }).analyze();
      const severe = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(
        severe,
        `Axe serious/critical violations in ${label}: ${JSON.stringify(
          severe.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 2).map((n) => n.html) })),
        )}`,
      ).toEqual([]);
    };

    // 1. User Preferences dialog on /explore/logs
    await page.goto('/explore/logs', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Logs Explorer Preferences' }).click();
    const prefsPaper = page.locator('.MuiDialog-paper').first();
    await expect(prefsPaper).toBeVisible();
    const prefsBg = await prefsPaper.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(prefsBg).not.toBe('rgb(42, 46, 66)');
    expect(prefsBg).toBe('rgb(17, 24, 39)');
    await assertNoSevereAxe('UserPreferencesDialog');
    await page.keyboard.press('Escape');

    // 2. Add data source dialog on /datasources
    await page.goto('/datasources', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /add data source/i }).click();
    const dsPaper = page.locator('.MuiDialog-paper').first();
    await expect(dsPaper).toBeVisible();
    const dsBg = await dsPaper.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(dsBg).not.toBe('rgb(42, 46, 66)');
    expect(dsBg).toBe('rgb(17, 24, 39)');
    await assertNoSevereAxe('DatasourceDialogs');
    await page.keyboard.press('Escape');

    // 3. Create alert rule dialog on /alerts
    await page.goto('/alerts', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /add rule/i }).click();
    const alertPaper = page.locator('.MuiDialog-paper').first();
    await expect(alertPaper).toBeVisible();
    const alertBg = await alertPaper.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(alertBg).not.toBe('rgb(42, 46, 66)');
    expect(alertBg).toBe('rgb(17, 24, 39)');
    await assertNoSevereAxe('AlertRuleDialogs');
    await page.keyboard.press('Escape');

    // 4. New dashboard dialog (Clone + Import JSON tabs) on /dashboards
    await page.goto('/dashboards', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'New dashboard', exact: true }).click();
    const dashPaper = page.locator('.MuiDialog-paper').first();
    await expect(dashPaper).toBeVisible();
    const dashBg = await dashPaper.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(dashBg).not.toBe('rgb(42, 46, 66)');
    expect(dashBg).toBe('rgb(17, 24, 39)');
    await dashPaper.getByRole('tab', { name: 'Clone Existing' }).click();
    await assertNoSevereAxe('DashboardDialogs (Clone Existing)');
    await dashPaper.getByRole('tab', { name: 'Import JSON' }).click();
    await assertNoSevereAxe('DashboardDialogs (Import JSON)');

    expect(pageErrors).toEqual([]);
  });

  test('collapsed 64px sidebar opens section flyout menu and navigates to child route', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installApiMocks(page, { username: 'admin', themeMode: 'dark' });

    await page.goto('/dashboards', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Collapse navigation' }).click();

    const nav = page.locator('nav').first();
    await expect(nav).toHaveCSS('width', '64px');

    await nav.getByRole('button', { name: 'Integrations' }).click();
    const flyoutPaper = page.locator('.MuiPopover-paper');
    await expect(flyoutPaper).toBeVisible();
    const flyoutBg = await flyoutPaper.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(flyoutBg).not.toBe('rgb(42, 46, 66)');

    await flyoutPaper.getByRole('menuitem', { name: 'Secrets' }).click();
    await expect(page).toHaveURL(/\/secrets/);
    await expect(page.locator('header')).toContainText('Secrets');
  });

  test('interactive TraceDetailDrawer Raw JSON JsonViewer and LogsExplorerView level filter chips', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installApiMocks(page, { username: 'admin', themeMode: 'dark' });

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // TraceDetailDrawer -> dark drawer surface check + axe check + Raw JSON tab -> JsonViewer
    await page.goto('/explore/traces', { waitUntil: 'domcontentloaded' });
    const traceCell = page.getByText(SAMPLE_TRACE_ID.slice(0, 12));
    await expect(traceCell).toBeVisible();
    await traceCell.click();

    const drawerPaper = page.locator('.MuiDrawer-paper').last();
    await expect(drawerPaper).toBeVisible();
    const drawerBg = await drawerPaper.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(drawerBg).not.toBe('rgb(42, 46, 66)');
    expect(drawerBg).toBe('rgb(17, 24, 39)');

    const rawJsonTab = page.getByRole('tab', { name: 'Raw JSON' });
    await expect(rawJsonTab).toBeVisible();
    await rawJsonTab.click();
    await expect(page.getByText('Span Raw JSON')).toBeVisible();
    await expect(page.getByText('"span-root-001"')).toBeVisible();

    const drawerAxe = await new AxeBuilder({ page }).analyze();
    const drawerSevere = drawerAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(
      drawerSevere,
      `Axe serious/critical violations in TraceDetailDrawer: ${JSON.stringify(
        drawerSevere.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 2).map((n) => n.html) })),
      )}`,
    ).toEqual([]);

    // LogsExplorerView -> level filter chips
    await page.goto('/explore/logs', { waitUntil: 'domcontentloaded' });
    const errorChip = page.getByRole('button', { name: /Error \(/ });
    await expect(errorChip).toBeVisible();
    await errorChip.click();
    await expect(page.getByText('Payment gateway timeout while committing checkout transaction')).toBeVisible();
    await expect(page.getByText('Order settlement batch completed successfully')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('workspace-scoped header switch updates scope on /explore and /dashboards', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installApiMocks(page, { username: 'alice', themeMode: 'light', workspaceScoped: true, mockExplorePlugins: true });

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/explore', { waitUntil: 'domcontentloaded' });
    const header = page.locator('header');
    const wsSelect = header.getByRole('combobox');
    await expect(wsSelect).toBeVisible();
    await expect(wsSelect).toContainText('payments-ws');
    await expect(page.getByTestId('mock-prom-panel')).toContainText('scope=global');

    // Select a project Datasource Scope override, then switch workspace in header and verify clean remount/reset
    await page.getByRole('combobox', { name: 'Datasource Scope' }).click();
    await page.getByRole('option', { name: 'Payments Prod' }).click();
    await expect(page.getByTestId('mock-prom-panel')).toContainText('scope=payments-prod');
    await expect(page.getByTestId('mock-prom-panel')).toContainText('Prometheus Payments');

    await wsSelect.click();
    await page.getByRole('option', { name: /orders-ws/ }).click();
    await expect(wsSelect).toContainText('orders-ws');
    await expect(page.getByTestId('mock-prom-panel')).toContainText('scope=global');

    await page.locator('nav').first().getByText('Dashboards', { exact: true }).click();
    await expect(page).toHaveURL(/\/dashboards/);
    await expect(header.getByRole('combobox')).toContainText('orders-ws');

    expect(pageErrors).toEqual([]);
  });

  for (const theme of THEMES) {
    test(`Metrics Explorer renders Explorers sidebar, switches plugins, collapses/expands, switches Datasource Scope, and never clips Datasource Scope label (${theme})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await installApiMocks(page, { username: 'admin', themeMode: theme, mockExplorePlugins: true });

      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(`${err.name}: ${err.message}`));

      await page.goto('/explore', { waitUntil: 'domcontentloaded' });

      const toolbar = page.locator('[data-testid="explore-toolbar"]');
      await expect(toolbar).toBeVisible();
      await expect(page.locator('#explore-project-label')).toHaveText('Datasource Scope');

      const assertLabelNotClipped = async (contextLabel: string) => {
        const clippingInfo = await page.evaluate(() => {
          const label = document.getElementById('explore-project-label');
          if (!label) return { found: false, labelHeight: 0, clippedBy: [] as string[] };
          const labelRect = label.getBoundingClientRect();
          const clippedBy: string[] = [];
          let el: HTMLElement | null = label.parentElement;
          while (el && el !== document.documentElement) {
            const style = getComputedStyle(el);
            const clipsY = ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY);
            const clipsX = ['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowX);
            const rect = el.getBoundingClientRect();
            if (clipsY && (labelRect.top < rect.top - 0.5 || labelRect.bottom > rect.bottom + 0.5)) {
              clippedBy.push(
                `${el.tagName}.${el.className} (overflowY=${style.overflowY}, labelTop=${labelRect.top.toFixed(1)}, parentTop=${rect.top.toFixed(1)})`,
              );
            }
            if (clipsX && (labelRect.left < rect.left - 0.5 || labelRect.right > rect.right + 0.5)) {
              clippedBy.push(
                `${el.tagName}.${el.className} (overflowX=${style.overflowX}, labelLeft=${labelRect.left.toFixed(1)}, parentLeft=${rect.left.toFixed(1)})`,
              );
            }
            el = el.parentElement;
          }
          return { found: true, labelHeight: labelRect.height, clippedBy };
        });
        expect(clippingInfo.found, `${contextLabel}: #explore-project-label not found`).toBe(true);
        expect(clippingInfo.labelHeight, `${contextLabel}: #explore-project-label has collapsed height`).toBeGreaterThan(8);
        expect(clippingInfo.clippedBy, `${contextLabel}: Datasource Scope label clipped`).toEqual([]);
      };

      await assertLabelNotClipped(`${theme}/desktop`);

      // Desktop CollapsibleSidebarCard has "Explorers" title and mounts the default plugin consuming host SDK context
      await expect(page.getByText('Explorers', { exact: true })).toBeVisible();
      const promPanel = page.getByTestId('mock-prom-panel');
      await expect(promPanel).toContainText('Mock Prometheus Explorer Panel');
      await expect(promPanel).toContainText('scope=global');
      await expect(promPanel).toContainText('Prometheus Main');

      // Switch Datasource Scope dropdown from Global Datasources to Payments Prod and verify project datasources resolve
      await page.getByRole('combobox', { name: 'Datasource Scope' }).click();
      await page.getByRole('option', { name: 'Payments Prod' }).click();
      await expect(promPanel).toContainText('scope=payments-prod');
      await expect(promPanel).toContainText('Prometheus Payments');

      // Switch explorer via desktop sidebar
      await page.getByRole('button', { name: 'Traces', exact: true }).click();
      await expect(page.getByText('Mock Tempo Explorer Panel')).toBeVisible();

      // Collapse & expand the Explorers sidebar
      await page.getByRole('button', { name: 'Collapse Explorers sidebar' }).click();
      const expandBtn = page.getByRole('button', { name: 'Expand Explorers sidebar' });
      await expect(expandBtn).toBeVisible();
      await expandBtn.click();
      await expect(page.getByRole('button', { name: 'Collapse Explorers sidebar' })).toBeVisible();

      // Accessibility check with mounted explorer sidebar & plugin (desktop)
      const desktopAxe = await new AxeBuilder({ page }).analyze();
      const desktopSevere = desktopAxe.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical',
      );
      expect(desktopSevere).toEqual([]);

      // Mobile viewport (< 900px): sidebar hides, responsive chip bar switches plugins, no overflow, label clipping, or axe issues
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole('button', { name: 'Collapse Explorers sidebar' })).toBeHidden();
      const metricsMobileChip = page.locator('.MuiChip-clickable', { hasText: 'Metrics' });
      await expect(metricsMobileChip).toBeVisible();
      await metricsMobileChip.click();
      await expect(page.getByTestId('mock-prom-panel')).toContainText('Mock Prometheus Explorer Panel');

      await assertLabelNotClipped(`${theme}/mobile`);

      const mobileAxe = await new AxeBuilder({ page }).analyze();
      const mobileSevere = mobileAxe.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical',
      );
      expect(mobileSevere).toEqual([]);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
      expect(pageErrors).toEqual([]);
    });
  }

  test('Metrics Explorer handles unknown ?explorer query param and recovers from /api/v1/plugins errors', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installApiMocks(page, { username: 'admin', themeMode: 'light', mockExplorePlugins: true });

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(`${err.name}: ${err.message}`));

    // 1. Unknown explorer deep link shows info Alert and recovers when clicking a valid plugin
    await page.goto('/explore?explorer=nonexistent-plugin', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Explorers', { exact: true })).toBeVisible();
    await expect(page.getByText(/Explorer plugin .*nonexistent-plugin.* is not available/)).toBeVisible();
    await page.getByRole('button', { name: 'Metrics', exact: true }).click();
    await expect(page.getByTestId('mock-prom-panel')).toContainText('Mock Prometheus Explorer Panel');

    // 2. Failing /api/v1/plugins shows error Alert with working Retry instead of infinite loading spinner
    let failOnce = true;
    await page.route('**/api/v1/plugins', async (route) => {
      if (failOnce) {
        failOnce = false;
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'plugin registry unavailable' }),
        });
      }
      return route.fallback();
    });

    await page.goto('/explore', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/Failed to load explorer plugins/)).toBeVisible();
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Explorers', { exact: true })).toBeVisible();
    await expect(page.getByTestId('mock-prom-panel')).toContainText('Mock Prometheus Explorer Panel');

    expect(pageErrors).toEqual([]);
  });

  test('Site Settings Public Shares tab lists shares, copies URL, and revokes share with confirmation', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installApiMocks(page, { username: 'admin', themeMode: 'light' });

    let shares = [
      {
        id: 'sh-active-1',
        project: 'observability',
        dashboard: 'cluster-overview',
        panel: 'cpuUsage',
        label: 'NOC TV',
        allowedNamespaces: ['payments-prod'],
        createdBy: 'admin',
        createdAt: '2026-12-05T10:00:00Z',
        expiresAt: '2099-01-01T00:00:00Z',
      },
      {
        id: 'sh-expired-2',
        project: 'observability',
        dashboard: 'logs-overview',
        allowedNamespaces: ['orders-prod'],
        createdBy: 'alice',
        createdAt: '2026-12-01T10:00:00Z',
        expiresAt: '2020-01-01T00:00:00Z',
      },
    ];
    let deletedId: string | null = null;

    await page.route('**/api/shares**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'GET' && url.pathname === '/api/shares') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ shares }),
        });
      }
      if (req.method() === 'DELETE' && url.pathname.startsWith('/api/shares/')) {
        deletedId = decodeURIComponent(url.pathname.slice('/api/shares/'.length));
        shares = shares.filter((s) => s.id !== deletedId);
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    });

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async () => undefined,
        },
        configurable: true,
      });
    });

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(`${err.name}: ${err.message}`));

    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await page.getByText('Public Shares', { exact: true }).and(page.locator(':visible')).click();

    await expect(page.getByRole('table', { name: 'Public shares table' })).toBeVisible();
    await expect(page.getByText('sh-active-1')).toBeVisible();
    await expect(page.getByText('NOC TV')).toBeVisible();
    await expect(page.getByText('Panel: cpuUsage')).toBeVisible();
    await expect(page.getByText('sh-expired-2')).toBeVisible();
    await expect(page.getByText('Total: 2')).toBeVisible();
    await expect(page.getByText('Active: 1')).toBeVisible();
    await expect(page.getByText('Expired: 1')).toBeVisible();

    const axeResults = await new AxeBuilder({ page }).analyze();
    const seriousOrCritical = axeResults.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(seriousOrCritical).toEqual([]);

    // Copy dashboard URL should not trigger clipboard error
    await page.getByRole('button', { name: 'Copy dashboard URL for share sh-active-1' }).click();
    await expect(page.getByText(/Clipboard access failed/)).toHaveCount(0);

    // Cancel revoke keeps share intact
    await page.getByRole('button', { name: 'Revoke share sh-active-1' }).click();
    await expect(page.getByRole('dialog', { name: 'Revoke Public Share?' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog', { name: 'Revoke Public Share?' })).toHaveCount(0);
    await expect(page.getByText('sh-active-1')).toBeVisible();

    // Confirm revoke deletes share and invalidates query
    await page.getByRole('button', { name: 'Revoke share sh-active-1' }).click();
    await page.getByRole('button', { name: 'Revoke Share' }).click();

    await expect(
      page.getByText('Revoked public share sh-active-1 (observability/cluster-overview).'),
    ).toBeVisible();
    expect(deletedId).toBe('sh-active-1');
    await expect(
      page.getByRole('table', { name: 'Public shares table' }).getByText('sh-active-1'),
    ).toHaveCount(0);
    await expect(page.getByText('Total: 1')).toBeVisible();
    await expect(page.getByText('Active: 0')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('unified 34px toolbar control heights, 26px status chips, and ExploreView Card framing', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installApiMocks(page, { username: 'admin', themeMode: 'light', mockExplorePlugins: true });

    const expectHeight = async (locator: ReturnType<Page['locator']>, expected: number, label: string) => {
      await expect(locator, `${label} should be visible`).toBeVisible();
      const box = await locator.boundingBox();
      expect(box, `${label} should have boundingBox`).not.toBeNull();
      expect(Math.round(box!.height), `${label} height`).toBe(expected);
    };

    // 1. Metrics Explorer (/explore): Card wrapper + 34px controls
    await page.goto('/explore', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('explore-toolbar')).toBeVisible();
    const exploreCard = page.locator('.MuiCard-root', { has: page.getByTestId('explore-toolbar') });
    await expect(exploreCard).toHaveCount(1);
    const dsScopeInput = exploreCard.locator('.MuiOutlinedInput-root').first();
    await expectHeight(dsScopeInput, 34, 'Explore Datasource Scope Select');
    await expectHeight(page.locator('.MuiChip-root', { hasText: 'Explore Plugins' }), 34, 'Explore Plugins Chip');
    await expectHeight(exploreCard.getByRole('button', { name: 'Refresh' }), 34, 'Explore TimeRangeControls Refresh');

    // 2. Logs Explorer (/explore/logs)
    await page.goto('/explore/logs', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Query', exact: true })).toBeVisible();
    await expectHeight(page.getByRole('button', { name: 'Query', exact: true }), 34, 'Logs Query button');
    await expectHeight(page.getByRole('button', { name: 'Live', exact: true }), 34, 'Logs Live button');
    await expectHeight(page.getByRole('button', { name: 'Local', exact: true }), 34, 'Logs Local toggle');
    await expectHeight(page.getByRole('button', { name: 'UTC', exact: true }), 34, 'Logs UTC toggle');
    await expectHeight(page.getByRole('button', { name: 'Query History' }), 34, 'Logs History IconButton');
    await expectHeight(page.getByRole('button', { name: 'Logs Explorer Preferences' }), 34, 'Logs Prefs IconButton');
    await expectHeight(page.getByRole('button', { name: /^Fields \(/ }), 34, 'Logs Fields button');
    await expectHeight(page.getByRole('button', { name: 'Original', exact: true }), 34, 'Logs Original toggle');
    await expectHeight(page.getByRole('button', { name: 'Export', exact: true }), 34, 'Logs Export button');

    // 3. Traces Explorer (/explore/traces)
    await page.goto('/explore/traces', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Find Traces' }), 34, 'Traces Find Traces button');
    await expectHeight(page.getByRole('button', { name: 'Lookup Trace' }), 34, 'Traces Lookup Trace button');
    await expectHeight(page.getByRole('button', { name: 'Refresh services, operations and traces' }), 34, 'Traces Refresh IconButton');
    await expectHeight(page.getByPlaceholder('e.g. http.status_code=500 error=true').locator('..'), 34, 'Traces Tags TextField');

    // 4. Alert Rules (/alerts) & Backend Alerts (/alerts/backend) & Cluster Events (/events)
    await page.goto('/alerts', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Refresh alert rules' }), 34, 'Alerts Refresh IconButton');
    await expectHeight(page.getByRole('button', { name: 'Add rule' }), 34, 'Alerts Add rule button');
    await expectHeight(page.getByPlaceholder('Name, group or query...').locator('..'), 34, 'Alerts Search TextField');
    await expectHeight(page.locator('.MuiChip-root', { hasText: 'On-Demand Checks (Client-Evaluated)' }), 26, 'Alerts On-Demand Chip');

    await page.goto('/alerts/backend', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Refresh /api/v1/rules and /api/v1/alerts' }), 34, 'Backend Alerts Refresh IconButton');
    await expectHeight(page.locator('.MuiChip-root', { hasText: /active alerts/ }), 26, 'Backend active alerts Chip');
    await expectHeight(page.locator('.MuiChip-root', { hasText: /backend rules/ }), 26, 'Backend rules Chip');

    await page.goto('/events', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Refresh cluster events' }), 34, 'Events Refresh IconButton');
    await expectHeight(page.getByRole('button', { name: 'Export', exact: true }), 34, 'Events Export button');
    await expectHeight(page.getByPlaceholder('Filter results (pod, reason, message)...').locator('..'), 34, 'Events Search TextField');
    await expectHeight(page.locator('.MuiChip-root', { hasText: /^Events \(6h\):/ }), 26, 'Events count Chip');

    // 5. Hosts (/hosts), Dashboards (/dashboards), Data Sources (/datasources), Secrets (/secrets), Variables (/variables)
    await page.goto('/hosts', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Refresh hosts' }), 34, 'Hosts Refresh IconButton');
    await expectHeight(page.getByPlaceholder('Search multiple keywords with spaces (host, IP, role, GPU)...').locator('..'), 34, 'Hosts Search TextField');
    await expectHeight(page.locator('.MuiChip-root', { hasText: /^Source:/ }), 26, 'Hosts Source Chip');

    await page.goto('/dashboards', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'New project' }), 34, 'Dashboards New project button');
    await expectHeight(page.getByRole('button', { name: 'New dashboard', exact: true }), 34, 'Dashboards New dashboard button');
    await expectHeight(page.getByPlaceholder('Search projects or dashboards...').locator('..'), 34, 'Dashboards Search TextField');

    await page.goto('/datasources', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Test connectivity' }), 34, 'Datasources Test connectivity button');
    await expectHeight(page.getByRole('button', { name: 'Add data source' }), 34, 'Datasources Add button');
    await expectHeight(page.getByPlaceholder('Search name, plugin, or scope...').locator('..'), 34, 'Datasources Search TextField');

    await page.goto('/secrets', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Add secret' }), 34, 'Secrets Add button');
    await expectHeight(page.getByPlaceholder('Search secret name or scope...').locator('..'), 34, 'Secrets Search TextField');

    await page.goto('/variables', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Add variable' }), 34, 'Variables Add button');
    await expectHeight(page.getByPlaceholder('Search variable name, kind, or scope...').locator('..'), 34, 'Variables Search TextField');

    // 6. Users (/users), Roles (/roles), Site Settings (/settings) & Header (28px)
    await page.goto('/users', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: 'Add local user' }), 34, 'Users Add button');
    await expectHeight(page.getByPlaceholder('Username, first name or last name...').locator('..'), 34, 'Users Search TextField');
    await expectHeight(page.locator('.MuiChip-root', { hasText: /^Total .* users$/ }), 26, 'Users Total Chip');
    await expectHeight(page.getByRole('button', { name: 'Sign out' }), 28, 'Header Sign out button');

    await page.goto('/roles', { waitUntil: 'domcontentloaded' });
    await expectHeight(page.getByRole('button', { name: /Add GlobalRole/ }), 34, 'Roles Add button');

    await page.goto('/settings', { waitUntil: 'domcontentloaded' });
    await page.getByText('Query Activity', { exact: true }).and(page.locator(':visible')).click();
    await expectHeight(page.getByRole('button', { name: 'Refresh', exact: true }), 34, 'QueryActivity Refresh button');
    await expectHeight(page.getByRole('button', { name: '24h', exact: true }), 34, 'QueryActivity 24h toggle');

    // 7. Dashboard Detail (/dashboards?project=observability&dashboard=cluster-overview): Card framing + 34px controls in normal & fullscreen
    await page.goto('/dashboards?project=observability&dashboard=cluster-overview', { waitUntil: 'domcontentloaded' });
    const dashToolbar = page.getByTestId('dashboard-toolbar');
    await expect(dashToolbar).toBeVisible();
    await expect(dashToolbar).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(dashToolbar).toHaveCSS('border-top-width', '1px');
    await expect(dashToolbar).toHaveCSS('border-top-style', 'solid');
    await expect(dashToolbar).toHaveCSS('border-top-color', 'rgb(229, 231, 235)');
    await expect(dashToolbar).toHaveCSS('border-radius', '8px');

    await expectHeight(dashToolbar.getByRole('button', { name: 'All Dashboards' }), 34, 'Dashboard All Dashboards button');
    await expectHeight(dashToolbar.getByRole('button', { name: 'Share' }), 34, 'Dashboard Share button');
    await expectHeight(dashToolbar.getByRole('button', { name: 'Fullscreen' }), 34, 'Dashboard Fullscreen button');
    await expectHeight(dashToolbar.getByRole('button', { name: 'Edit', exact: true }), 34, 'Dashboard Edit button');
    await expectHeight(dashToolbar.getByRole('button', { name: 'Refresh' }), 34, 'Dashboard TimeRangeControls Refresh');
    await expectHeight(
      dashToolbar.getByTestId('variable-list').locator('.MuiInputBase-root').nth(0),
      34,
      'Dashboard TextVariable input',
    );
    await expectHeight(
      dashToolbar.getByTestId('variable-list').locator('.MuiInputBase-root').nth(1),
      34,
      'Dashboard single-select ListVariable input',
    );
    await expectHeight(
      dashToolbar.getByTestId('variable-list').locator('.MuiInputBase-root').nth(2),
      34,
      'Dashboard multi-select ListVariable input',
    );
    await expectHeight(
      dashToolbar.getByTestId('variable-list').locator('.MuiIconButton-root:not(.MuiAutocomplete-popupIndicator):not(.MuiAutocomplete-clearIndicator)').first(),
      34,
      'Dashboard Pin IconButton',
    );
    await expectHeight(dashToolbar.locator('#download-dashboard-button'), 34, 'Dashboard Download button');
    await expectHeight(dashToolbar.getByRole('button', { name: /JSON/i }), 34, 'Dashboard View JSON button');

    // Edit mode keeps 34px controls
    await dashToolbar.getByRole('button', { name: 'Edit', exact: true }).click();
    await expectHeight(dashToolbar.getByRole('button', { name: 'Save', exact: true }), 34, 'Dashboard Edit Save button');
    await expectHeight(dashToolbar.getByRole('button', { name: 'Cancel', exact: true }), 34, 'Dashboard Edit Cancel button');
    await expectHeight(dashToolbar.getByRole('button', { name: /Add panel$/i }), 34, 'Dashboard Edit Add Panel button');
    await dashToolbar.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dashToolbar.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();

    // Fullscreen mode keeps Card framing and 34px controls
    await dashToolbar.getByRole('button', { name: 'Fullscreen' }).click();
    await expect(dashToolbar.getByRole('button', { name: 'Exit Fullscreen (Esc)' })).toBeVisible();
    await expect(dashToolbar).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(dashToolbar).toHaveCSS('border-top-color', 'rgb(229, 231, 235)');
    await expectHeight(
      dashToolbar.getByRole('button', { name: 'Exit Fullscreen (Esc)' }),
      34,
      'Dashboard Fullscreen Exit button',
    );
    await expectHeight(dashToolbar.getByRole('button', { name: 'Edit', exact: true }), 34, 'Dashboard Fullscreen Edit button');
    await expectHeight(dashToolbar.getByRole('button', { name: 'Refresh' }), 34, 'Dashboard Fullscreen Refresh');
    await expectHeight(
      dashToolbar.getByTestId('variable-list').locator('.MuiInputBase-root').nth(0),
      34,
      'Dashboard Fullscreen TextVariable input',
    );
    await expectHeight(
      dashToolbar.getByTestId('variable-list').locator('.MuiInputBase-root').nth(1),
      34,
      'Dashboard Fullscreen single-select ListVariable input',
    );
    await expectHeight(
      dashToolbar.getByTestId('variable-list').locator('.MuiInputBase-root').nth(2),
      34,
      'Dashboard Fullscreen multi-select ListVariable input',
    );
      await expectHeight(
      dashToolbar
        .getByTestId('variable-list')
        .locator('.MuiIconButton-root:not(.MuiAutocomplete-popupIndicator):not(.MuiAutocomplete-clearIndicator)')
        .first(),
      34,
      'Dashboard Fullscreen Pin IconButton',
    );
    await dashToolbar.getByRole('button', { name: 'Exit Fullscreen (Esc)' }).click();
    await expect(dashToolbar.getByRole('button', { name: 'Fullscreen' })).toBeVisible();

    // Embed mode remains minimal without Card framing
    await page.goto('/embed/projects/observability/dashboards/cluster-overview', { waitUntil: 'domcontentloaded' });
    const embedToolbar = page.getByTestId('dashboard-toolbar');
    await expect(embedToolbar).toBeVisible();
    await expect(embedToolbar).toHaveCSS('border-top-width', '0px');
    await expect(embedToolbar).toHaveCSS('border-radius', '0px');

    // 8. Responsive DashboardDetailPanel padding, Fullscreen viewport inset, and zero horizontal clipping
    const assertToolbarLayout = async (label: string, expectFullscreenInset = false) => {
      const toolbar = page.getByTestId('dashboard-toolbar');
      await expect(toolbar, `${label}: toolbar visible`).toBeVisible();
      const toolbarBox = await toolbar.boundingBox();
      expect(toolbarBox, `${label}: toolbar boundingBox`).not.toBeNull();

      const rowPadding = await toolbar.evaluate((el) => {
        const cardRect = el.getBoundingClientRect();
        const rows = el.querySelectorAll(':scope > .MuiBox-root');
        const first = rows[0] ? getComputedStyle(rows[0]) : null;
        const last = rows[rows.length - 1] ? getComputedStyle(rows[rows.length - 1]) : null;
        const row0Rect = rows[0] ? rows[0].getBoundingClientRect() : null;
        const row1Rect = rows[rows.length - 1] ? rows[rows.length - 1].getBoundingClientRect() : null;
        const row0Controls = rows[0]
          ? Array.from(rows[0].querySelectorAll('button, input, [role="combobox"], .MuiTypography-root'))
              .map((n) => n.getBoundingClientRect())
              .filter((r) => r.width > 0 && r.height > 0)
          : [];
        const row1Controls = rows[rows.length - 1]
          ? Array.from(rows[rows.length - 1].querySelectorAll('button, input, [role="combobox"]'))
              .map((n) => n.getBoundingClientRect())
              .filter((r) => r.width > 0 && r.height > 0)
          : [];
        const minRow0Top = row0Controls.length ? Math.min(...row0Controls.map((r) => r.top)) : null;
        const maxRow1Bottom = row1Controls.length ? Math.max(...row1Controls.map((r) => r.bottom)) : null;
        return {
          firstPl: first ? parseFloat(first.paddingLeft) : 0,
          firstPr: first ? parseFloat(first.paddingRight) : 0,
          firstPt: first ? parseFloat(first.paddingTop) : 0,
          lastPl: last ? parseFloat(last.paddingLeft) : 0,
          lastPr: last ? parseFloat(last.paddingRight) : 0,
          lastPb: last ? parseFloat(last.paddingBottom) : 0,
          debug: `card=${Math.round(cardRect.top)}..${Math.round(cardRect.bottom)} r0=${row0Rect ? `${Math.round(row0Rect.top)}..${Math.round(row0Rect.bottom)}` : 'null'} r1=${row1Rect ? `${Math.round(row1Rect.top)}..${Math.round(row1Rect.bottom)}` : 'null'}`,
          visualTopGap: minRow0Top !== null ? Math.round(minRow0Top - cardRect.top) : -1,
          visualBottomGap: maxRow1Bottom !== null ? Math.round(cardRect.bottom - maxRow1Bottom) : -1,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        };
      });

      expect(rowPadding.firstPl, `${label}: row 1 paddingLeft >= 20`).toBeGreaterThanOrEqual(20);
      expect(rowPadding.firstPr, `${label}: row 1 paddingRight >= 20`).toBeGreaterThanOrEqual(20);
      expect(rowPadding.lastPl, `${label}: row 2 paddingLeft >= 20`).toBeGreaterThanOrEqual(20);
      expect(rowPadding.lastPr, `${label}: row 2 paddingRight >= 20`).toBeGreaterThanOrEqual(20);
      if (rowPadding.visualTopGap >= 0 && rowPadding.visualBottomGap >= 0) {
        expect(
          Math.abs(rowPadding.visualTopGap - rowPadding.visualBottomGap),
          `${label}: top visual gap (${rowPadding.visualTopGap}px, pt=${rowPadding.firstPt}) should match bottom visual gap (${rowPadding.visualBottomGap}px, pb=${rowPadding.lastPb}) [${rowPadding.debug}]`,
        ).toBeLessThanOrEqual(2);
      }
      expect(rowPadding.scrollWidth, `${label}: no horizontal page overflow`).toBeLessThanOrEqual(
        rowPadding.clientWidth,
      );

      if (expectFullscreenInset) {
        const viewport = page.viewportSize()!;
        expect(toolbarBox!.x, `${label}: fullscreen left inset >= 12`).toBeGreaterThanOrEqual(12);
        expect(toolbarBox!.y, `${label}: fullscreen top inset >= 12`).toBeGreaterThanOrEqual(12);
        expect(
          viewport.width - (toolbarBox!.x + toolbarBox!.width),
          `${label}: fullscreen right inset >= 12`,
        ).toBeGreaterThanOrEqual(12);
      }

      const controls = toolbar.locator('button:visible, input:visible');
      const count = await controls.count();
      expect(count, `${label}: visible toolbar controls`).toBeGreaterThan(0);
      for (let i = 0; i < count; i += 1) {
        const ctrl = controls.nth(i);
        const ctrlBox = await ctrl.boundingBox();
        if (!ctrlBox || ctrlBox.width === 0 || ctrlBox.height === 0) continue;
        const ctrlLabel = await ctrl.evaluate(
          (el) =>
            `${el.tagName.toLowerCase()}[aria-label="${el.getAttribute('aria-label') ?? ''}"][placeholder="${el.getAttribute('placeholder') ?? ''}"]:"${(el.textContent ?? '').trim().slice(0, 24)}"`,
        );
        if (ctrlBox.x + ctrlBox.width > toolbarBox!.x + toolbarBox!.width + 1) {
          const debugInfo = await ctrl.evaluate((el) => {
            const chain: Array<Record<string, string | number>> = [];
            let cur: HTMLElement | null = el as HTMLElement;
            while (cur && chain.length < 10) {
              const cs = getComputedStyle(cur);
              const r = cur.getBoundingClientRect();
              chain.push({
                tag: cur.tagName,
                cls: cur.className.toString().slice(0, 60),
                testId: cur.getAttribute('data-testid') ?? '',
                w: Math.round(r.width),
                x: Math.round(r.x),
                right: Math.round(r.right),
                display: cs.display,
                flexWrap: cs.flexWrap,
                maxWidth: cs.maxWidth,
                overflowX: cs.overflowX,
              });
              cur = cur.parentElement;
            }
            return chain;
          });
          console.log('DEBUG OVERFLOW', label, ctrlLabel, JSON.stringify(debugInfo, null, 2));
        }
        expect(ctrlBox.x, `${label}: control ${i} (${ctrlLabel}) left >= toolbar left`).toBeGreaterThanOrEqual(
          toolbarBox!.x - 1,
        );
        expect(
          ctrlBox.x + ctrlBox.width,
          `${label}: control ${i} (${ctrlLabel}) right <= toolbar right`,
        ).toBeLessThanOrEqual(toolbarBox!.x + toolbarBox!.width + 1);
      }
    };

    const responsiveViewports = [
      { name: 'desktop-1440', width: 1440, height: 900 },
      { name: 'tablet-1024', width: 1024, height: 768 },
      { name: 'tablet-768', width: 768, height: 1024 },
      { name: 'mobile-390', width: 390, height: 844 },
    ];

    for (const vp of responsiveViewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/dashboards?project=observability&dashboard=cluster-overview', { waitUntil: 'domcontentloaded' });
      await assertToolbarLayout(vp.name, false);

      if (vp.width >= 600) {
        await page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Edit', exact: true }).click();
        await expect(page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Save', exact: true })).toBeVisible();
        await assertToolbarLayout(`${vp.name}-edit`, false);
        await page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Cancel', exact: true }).click();
      }

      await page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Fullscreen' }).click();
      await expect(page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Exit Fullscreen (Esc)' })).toBeVisible();
      await assertToolbarLayout(`${vp.name}-fullscreen`, true);
      await page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Exit Fullscreen (Esc)' }).click();
      await expect(page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Fullscreen' })).toBeVisible();
    }

    // 9. ExploreView (/explore) responsive wrapping & zero 8px indent at 768px and 390px
    for (const vp of [
      { name: 'explore-tablet-768', width: 768, height: 1024 },
      { name: 'explore-mobile-390', width: 390, height: 844 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/explore', { waitUntil: 'domcontentloaded' });
      const expCard = page.locator('.MuiCard-root', { has: page.getByTestId('explore-toolbar') });
      await expect(expCard, `${vp.name}: explore card visible`).toBeVisible();
      const expBox = await expCard.boundingBox();
      expect(expBox, `${vp.name}: explore card boundingBox`).not.toBeNull();
      const expOverflow = await expCard.evaluate((el) => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        wrappedIndent: Array.from(
          el.querySelectorAll('[data-testid="explore-toolbar"] > .MuiBox-root > .MuiStack-root > .MuiStack-root > *'),
        ).map((child) => parseFloat(getComputedStyle(child).marginLeft)),
      }));
      expect(expOverflow.scrollWidth, `${vp.name}: no horizontal overflow`).toBeLessThanOrEqual(
        expOverflow.clientWidth,
      );
      for (const ml of expOverflow.wrappedIndent) {
        expect(ml, `${vp.name}: no 8px left-indent on wrapped TimeRangeControls items`).toBe(0);
      }
      const expControls = expCard.locator('button:visible, input:visible');
      const expCount = await expControls.count();
      for (let i = 0; i < expCount; i += 1) {
        const ctrlBox = await expControls.nth(i).boundingBox();
        if (!ctrlBox || ctrlBox.width === 0 || ctrlBox.height === 0) continue;
        expect(ctrlBox.x + ctrlBox.width, `${vp.name}: control ${i} right <= card right`).toBeLessThanOrEqual(
          expBox!.x + expBox!.width + 1,
        );
      }
    }

    // 10. Long dashboard title, long variable value, and scrolled sticky AppBar (MuiPaper-elevation4) at 390px and 768px
    await page.route('**/api/v1/projects/observability/dashboards/cluster-overview', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'Dashboard',
          metadata: {
            name: 'cluster-overview',
            project: 'observability',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            version: 1,
          },
          spec: {
            display: {
              name: 'Very Long Observability Cluster Overview Dashboard Title That Must Truncate Cleanly With Ellipsis On Small Screens',
            },
            duration: '1h',
            variables: [
              {
                kind: 'TextVariable',
                spec: {
                  name: 'env',
                  display: { name: 'Environment' },
                  value: 'production-us-east-1-kubernetes-cluster-primary-workload-namespace-very-long-value',
                },
              },
              {
                kind: 'ListVariable',
                spec: {
                  name: 'region',
                  display: { name: 'Region' },
                  allowMultiple: false,
                  allowAllValue: true,
                  plugin: { kind: 'StaticListVariable', spec: { values: ['us-east', 'us-west'] } },
                },
              },
              {
                kind: 'ListVariable',
                spec: {
                  name: 'services',
                  display: { name: 'Services' },
                  allowMultiple: true,
                  allowAllValue: true,
                  plugin: { kind: 'StaticListVariable', spec: { values: ['api', 'worker', 'db'] } },
                },
              },
            ],
            layouts: [
              {
                kind: 'Grid',
                spec: {
                  display: { title: 'Tall Section' },
                  items: [
                    { x: 0, y: 0, width: 24, height: 24, content: { $ref: '#/spec/panels/tallPanel' } },
                    { x: 0, y: 24, width: 24, height: 24, content: { $ref: '#/spec/panels/tallPanel' } },
                  ],
                },
              },
            ],
            panels: {
              tallPanel: {
                kind: 'Panel',
                spec: {
                  display: { name: 'Tall Panel' },
                  plugin: { kind: 'Markdown', spec: { text: 'Spacer panel for sticky scroll verification' } },
                },
              },
            },
          },
        }),
      });
    });

    for (const vp of [
      { name: 'edge-tablet-768', width: 768, height: 1024 },
      { name: 'edge-mobile-390', width: 390, height: 844 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/dashboards?project=observability&dashboard=cluster-overview', { waitUntil: 'domcontentloaded' });
      await assertToolbarLayout(vp.name, false);

      // Verify long title truncates with ellipsis rather than overflowing
      const titleBox = await page
        .getByTestId('dashboard-toolbar')
        .locator('h6, .MuiTypography-subtitle1')
        .first()
        .evaluate((el) => {
          const cs = getComputedStyle(el);
          return {
            textOverflow: cs.textOverflow,
            overflow: cs.overflow,
            whiteSpace: cs.whiteSpace,
            clientWidth: el.clientWidth,
            scrollWidth: el.scrollWidth,
          };
        });
      expect(titleBox.textOverflow, `${vp.name}: title textOverflow`).toBe('ellipsis');
      expect(titleBox.whiteSpace, `${vp.name}: title whiteSpace`).toBe('nowrap');

      // Scroll down to trigger sticky AppBar (MuiPaper-elevation4)
      await page.evaluate(() => {
        const main = document.querySelector('main');
        if (main && main.scrollHeight > main.clientHeight) {
          main.scrollTop = 600;
        } else {
          window.scrollTo(0, 600);
        }
      });
      const stickyBar = page.locator('[data-testid="dashboard-toolbar"] .MuiAppBar-root.MuiPaper-elevation4');
      await expect(stickyBar, `${vp.name}: sticky MuiPaper-elevation4 visible after scroll`).toBeVisible();
      const stickyMetrics = await stickyBar.evaluate((el) => {
        const cs = getComputedStyle(el);
        const inner = el.querySelector(':scope > .MuiBox-root > .MuiBox-root:first-of-type');
        const innerCs = inner ? getComputedStyle(inner) : null;
        const rect = el.getBoundingClientRect();
        return {
          pl: parseFloat(cs.paddingLeft),
          pr: parseFloat(cs.paddingRight),
          pt: parseFloat(cs.paddingTop),
          pb: parseFloat(cs.paddingBottom),
          innerFlexWrap: innerCs?.flexWrap ?? '',
          innerOverflowX: innerCs?.overflowX ?? '',
          right: rect.right,
          left: rect.left,
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        };
      });
      expect(stickyMetrics.pl, `${vp.name}: sticky AppBar paddingLeft >= 20`).toBeGreaterThanOrEqual(20);
      expect(stickyMetrics.pr, `${vp.name}: sticky AppBar paddingRight >= 20`).toBeGreaterThanOrEqual(20);
      expect(stickyMetrics.pt, `${vp.name}: sticky AppBar paddingTop >= 8`).toBeGreaterThanOrEqual(8);
      expect(stickyMetrics.pb, `${vp.name}: sticky AppBar paddingBottom >= 8`).toBeGreaterThanOrEqual(8);
      expect(stickyMetrics.innerFlexWrap, `${vp.name}: sticky AppBar inner flexWrap`).toBe('wrap');
      expect(stickyMetrics.innerOverflowX, `${vp.name}: sticky AppBar inner overflowX`).toBe('visible');
      expect(stickyMetrics.scrollWidth, `${vp.name}: sticky scrollWidth <= clientWidth`).toBeLessThanOrEqual(
        stickyMetrics.clientWidth,
      );

      // Verify tall dashboard still scrolls inside DashboardApp in Fullscreen without outer window scroll
      await page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Fullscreen' }).click();
      await expect(page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Exit Fullscreen (Esc)' })).toBeVisible();
      const fsDashMetrics = await page.evaluate(() => {
        const outerScrollHeight = document.documentElement.scrollHeight;
        const outerClientHeight = document.documentElement.clientHeight;
        const candidates = Array.from(document.querySelectorAll('div')).filter(
          (el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto',
        );
        const dashScroller = candidates.find((el) => el.querySelector('[data-testid="dashboard-toolbar"]'));
        let innerScrollHeight = 0;
        let innerClientHeight = 0;
        let innerScrollTop = 0;
        if (dashScroller) {
          innerScrollHeight = dashScroller.scrollHeight;
          innerClientHeight = dashScroller.clientHeight;
          dashScroller.scrollTop = 200;
          innerScrollTop = dashScroller.scrollTop;
        }
        return {
          outerScrollHeight,
          outerClientHeight,
          windowScrollY: window.scrollY,
          innerScrollHeight,
          innerClientHeight,
          innerScrollTop,
        };
      });
      expect(fsDashMetrics.outerScrollHeight, `${vp.name}: fullscreen outer scrollHeight <= clientHeight`).toBeLessThanOrEqual(
        fsDashMetrics.outerClientHeight,
      );
      expect(fsDashMetrics.windowScrollY, `${vp.name}: fullscreen window.scrollY === 0`).toBe(0);
      expect(fsDashMetrics.innerScrollHeight, `${vp.name}: fullscreen dashboard inner scrollable`).toBeGreaterThan(
        fsDashMetrics.innerClientHeight,
      );
      expect(fsDashMetrics.innerScrollTop, `${vp.name}: fullscreen dashboard inner scrollTop > 0`).toBeGreaterThan(0);
      await page.getByTestId('dashboard-toolbar').getByRole('button', { name: 'Exit Fullscreen (Esc)' }).click();
    }
  });
});
