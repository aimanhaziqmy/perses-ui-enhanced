import { ThemeProvider } from '@mui/material/styles';
import { ChartsProvider } from '@perses-dev/components';
import { PluginRegistry, type PluginLoader } from '@perses-dev/plugin-system';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryParamProvider } from 'use-query-params';
import { ReactRouter6Adapter } from 'use-query-params/adapters/react-router-6';
import { describe, expect, it, vi } from 'vitest';

import { AlertRulesView } from '@/features/alerts/AlertRulesView';
import { BackendAlertsPanel } from '@/features/alerts/BackendAlertsPanel';
import { DatasourcesView } from '@/features/datasources/DatasourcesView';
import { HostsView } from '@/features/hosts/HostsView';
import { ExploreView } from '@/features/metrics-explore/ExploreView';
import { RolesView } from '@/features/roles/RolesView';
import { DEFAULT_SITE_BRANDING } from '@/lib/api/branding';
import type { DatasourceTarget } from '@/lib/api/datasources';
import type { LiveHostRecord } from '@/lib/api/metrics';
import { queryKeys } from '@/lib/api/queryKeys';
import { getUiCapabilities } from '@/lib/api/rbac';
import { type AppViewKey, DEFAULT_ROLE_VIEW_PERMISSIONS } from '@/lib/api/viewPermissions';
import { createPersesChartsTheme, createPersesTheme } from '@/theme/persesTheme';
import { AppRoutes } from '../../router/routes';
import { AppHeader } from '../Header';
import { NAV_SECTIONS, Sidebar } from '../Sidebar';
import { NAV_MANIFEST, ROUTE_TITLES, navKeyFromPath, viewKeyFromNavKey } from '../nav';

describe('navKeyFromPath, viewKeyFromNavKey, and single Title Case nav manifest', () => {
  it('maps dedicated alerts and integrations routes to distinct NavKeys', () => {
    expect(navKeyFromPath('/alerts')).toBe('alerts');
    expect(navKeyFromPath('/alerts/')).toBe('alerts');
    expect(navKeyFromPath('/alerts/backend')).toBe('alerts-backend');
    expect(navKeyFromPath('/alerts/backend/sub')).toBe('alerts-backend');
    expect(navKeyFromPath('/events')).toBe('events');
    expect(navKeyFromPath('/datasources')).toBe('datasources');
    expect(navKeyFromPath('/secrets')).toBe('secrets');
    expect(navKeyFromPath('/variables')).toBe('variables');
    expect(navKeyFromPath('/unknown-route')).toBe('dashboards');
  });

  it('maps NavKeys to AppViewKeys for RBAC view permission checks', () => {
    expect(viewKeyFromNavKey('alerts')).toBe('alerts');
    expect(viewKeyFromNavKey('alerts-backend')).toBe('alerts');
    expect(viewKeyFromNavKey('events')).toBe('events');
    expect(viewKeyFromNavKey('datasources')).toBe('datasources');
    expect(viewKeyFromNavKey('secrets')).toBe('datasources');
    expect(viewKeyFromNavKey('variables')).toBe('datasources');
  });

  it('derives identical Title Case labels for ROUTE_TITLES and NAV_SECTIONS from NAV_MANIFEST', () => {
    const manifestItems = NAV_MANIFEST.flatMap((section) => section.items);
    const sidebarItems = NAV_SECTIONS.flatMap((section) => section.items);

    expect(new Set(manifestItems.map((item) => item.key)).size).toBe(manifestItems.length);
    expect(sidebarItems.map((item) => [item.key, item.label])).toEqual(
      manifestItems.map((item) => [item.key, item.label]),
    );

    for (const item of manifestItems) {
      expect(ROUTE_TITLES[item.key]).toBe(item.label);
    }

    expect(ROUTE_TITLES).toEqual({
      metrics: 'Metrics Explorer',
      logs: 'Logs Explorer',
      traces: 'Traces Explorer',
      dashboards: 'Dashboards',
      alerts: 'Alert Rules',
      'alerts-backend': 'Backend Rules & Alerts',
      events: 'Cluster Events',
      hosts: 'Hosts',
      datasources: 'Data Sources',
      secrets: 'Secrets',
      variables: 'Variables',
      users: 'Users',
      roles: 'Roles & Permissions',
      settings: 'Site Settings',
      about: 'About',
    });
  });
});

describe('Sidebar navigation items, footer deduplication, and collapsed flyout accessibility', () => {
  const theme = createPersesTheme('dark');

  const renderSidebar = (overrides: Partial<React.ComponentProps<typeof Sidebar>> = {}) =>
    renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(Sidebar, {
          activeKey: 'alerts-backend',
          collapsed: false,
          isMobileDrawer: false,
          branding: DEFAULT_SITE_BRANDING,
          currentUsername: 'admin',
          isSiteAdmin: true,
          canManageUsers: true,
          hideClusterInfra: false,
          onNavigate: () => {},
          onToggleCollapse: () => {},
          ...overrides,
        }),
      ),
    );

  it('renders standardized Title Case items in the expanded sidebar', () => {
    const html = renderSidebar();
    expect(html).toContain('Metrics Explorer');
    expect(html).toContain('Logs Explorer');
    expect(html).toContain('Traces Explorer');
    expect(html).toContain('Dashboards');
    expect(html).toContain('Alert Rules');
    expect(html).toContain('Backend Rules &amp; Alerts');
    expect(html).toContain('Cluster Events');
    expect(html).toContain('Hosts');
    expect(html).toContain('Data Sources');
    expect(html).toContain('Secrets');
    expect(html).toContain('Variables');
    expect(html).toContain('Users');
    expect(html).toContain('Roles &amp; Permissions');
    expect(html).toContain('Site Settings');
    expect(html).toContain('About');
  });

  it('removes duplicate theme toggle and Site Settings gear buttons from the sidebar footer', () => {
    const html = renderSidebar();
    expect(html).toContain('admin');
    expect(html).toContain(DEFAULT_SITE_BRANDING.orgName);
    expect(html).not.toContain('Site settings (Logo, Name, Description)');
    expect(html).not.toContain('Switch to Light theme');
    expect(html).not.toContain('Switch to Dark theme');
  });

  it('renders accessible section flyout triggers when collapsed and omits inline child links', () => {
    const html = renderSidebar({ collapsed: true });
    expect(html).toContain('aria-label="Expand navigation"');
    expect(html).toContain('aria-label="Explorer"');
    expect(html).toContain('aria-label="Alerts &amp; Notifications"');
    expect(html).toContain('aria-label="Infrastructure"');
    expect(html).toContain('aria-label="Integrations"');
    expect(html).toContain('aria-label="Organization"');
    expect(html).toContain('aria-label="System"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    // Inline child item labels are hidden until a flyout popover is opened
    expect(html).not.toContain('Backend Rules &amp; Alerts');
    expect(html).not.toContain('Metrics Explorer');

    const scopedCollapsed = renderSidebar({
      collapsed: true,
      canManageUsers: false,
      hideClusterInfra: true,
    });
    expect(scopedCollapsed).not.toContain('aria-label="Infrastructure"');
    expect(scopedCollapsed).not.toContain('aria-label="Integrations"');
    expect(scopedCollapsed).not.toContain('aria-label="Organization"');
    expect(scopedCollapsed).toContain('aria-label="Explorer"');
  });

  it('filters items by allowedViews and hideClusterInfra', () => {
    const withoutAlerts = renderSidebar({
      allowedViews: new Set<AppViewKey>(['dashboards', 'events', 'datasources']),
    });
    expect(withoutAlerts).not.toContain('Alert Rules');
    expect(withoutAlerts).not.toContain('Backend Rules &amp; Alerts');
    expect(withoutAlerts).toContain('Cluster Events');
    expect(withoutAlerts).toContain('Data Sources');
    expect(withoutAlerts).toContain('Secrets');
    expect(withoutAlerts).toContain('Variables');

    const namespaceScoped = renderSidebar({ hideClusterInfra: true });
    expect(namespaceScoped).not.toContain('Data Sources');
    expect(namespaceScoped).not.toContain('Secrets');
    expect(namespaceScoped).not.toContain('Variables');
  });

  it('renders Title Case header titles and keeps the theme toggle in AppHeader', () => {
    for (const [key, expectedTitle] of [
      ['metrics', 'Metrics Explorer'],
      ['logs', 'Logs Explorer'],
      ['traces', 'Traces Explorer'],
      ['alerts', 'Alert Rules'],
      ['alerts-backend', 'Backend Rules &amp; Alerts'],
      ['events', 'Cluster Events'],
      ['datasources', 'Data Sources'],
      ['secrets', 'Secrets'],
      ['variables', 'Variables'],
      ['users', 'Users'],
      ['roles', 'Roles &amp; Permissions'],
      ['settings', 'Site Settings'],
      ['about', 'About'],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(
          ThemeProvider,
          { theme },
          createElement(AppHeader, {
            activeKey: key,
            themeMode: 'dark',
            health: undefined,
            isNamespaceScoped: false,
            userWorkspaces: [],
            selectedWorkspaceNs: '',
            onSelectWorkspaceNs: () => {},
            onOpenMobileMenu: () => {},
            onToggleTheme: () => {},
            onLogout: () => {},
          }),
        ),
      );
      expect(html).toContain(expectedTitle);
      expect(html).toContain('Switch to Light mode');
    }
  });
});

describe('AlertRulesView, BackendAlertsPanel, and DatasourcesView rendering', () => {
  const theme = createPersesTheme('dark');

  function createSeededQueryClient() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['perses', 'projects'], []);
    qc.setQueryData(['perses', 'globaldatasources'], []);
    qc.setQueryData(['perses', 'global-secrets'], []);
    qc.setQueryData(['perses', 'global-variables'], []);
    qc.setQueryData(['perses', 'alert-rules-config'], []);
    return qc;
  }

  it('renders AlertRulesView for rules, backend, and events without a tablist', () => {
    const qc = createSeededQueryClient();
    const renderAlerts = (defaultSubTab: 'rules' | 'backend' | 'events') =>
      renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(
            MemoryRouter,
            null,
            createElement(
              ThemeProvider,
              { theme },
              createElement(AlertRulesView, { defaultSubTab }),
            ),
          ),
        ),
      );

    const rulesHtml = renderAlerts('rules');
    expect(rulesHtml).not.toContain('role="tablist"');
    expect(rulesHtml).toContain('Rule filters');
    expect(rulesHtml).toContain('Add rule');

    const backendHtml = renderAlerts('backend');
    expect(backendHtml).not.toContain('role="tablist"');
    expect(backendHtml).not.toContain('Rule filters');

    const eventsHtml = renderAlerts('events');
    expect(eventsHtml).not.toContain('role="tablist"');
    expect(eventsHtml).toContain('Event LogsQL query');
  });

  it('renders ViewLoadingState while datasources are loading and uses arrow typography when empty in BackendAlertsPanel', () => {
    const loadingQc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const loadingHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: loadingQc },
        createElement(ThemeProvider, { theme }, createElement(BackendAlertsPanel)),
      ),
    );
    expect(loadingHtml).toContain('Loading data sources...');
    expect(loadingHtml).not.toContain('No Prometheus data source configured');

    const emptyQc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    emptyQc.setQueryData(queryKeys.allDatasourceTargets, []);
    const emptyHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: emptyQc },
        createElement(ThemeProvider, { theme }, createElement(BackendAlertsPanel)),
      ),
    );
    expect(emptyHtml).toContain('No Prometheus data source configured');
    expect(emptyHtml).toContain('Integrations → Data Sources');
    expect(emptyHtml).not.toContain('-&gt;');
  });

  it('renders DatasourcesView for datasources, secrets, and variables without a tablist', () => {
    const qc = createSeededQueryClient();
    const renderDs = (defaultTab: 'datasources' | 'secrets' | 'variables') =>
      renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(
            MemoryRouter,
            null,
            createElement(
              ThemeProvider,
              { theme },
              createElement(
                DatasourcesView as React.ComponentType<{ defaultTab?: 'datasources' | 'secrets' | 'variables' }>,
                { defaultTab },
              ),
            ),
          ),
        ),
      );

    const dsHtml = renderDs('datasources');
    expect(dsHtml).not.toContain('role="tablist"');
    expect(dsHtml).toContain('Add data source');

    const secretsHtml = renderDs('secrets');
    expect(secretsHtml).not.toContain('role="tablist"');
    expect(secretsHtml).toContain('Add secret');

    const varsHtml = renderDs('variables');
    expect(varsHtml).not.toContain('role="tablist"');
    expect(varsHtml).toContain('Add variable');
  });

  it('renders accurate route-specific forbidden copy for /secrets, /variables, and /settings', () => {
    const renderRoute = (initialEntry: string) =>
      renderToStaticMarkup(
        createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          createElement(
            ThemeProvider,
            { theme },
            createElement(AppRoutes, {
              isFullscreen: false,
              onToggleFullscreen: () => {},
              workspaceContext: { project: '', namespace: '' },
              logsInitialQuery: '*',
              isNamespaceScoped: true,
              isSiteAdmin: false,
              currentUsername: 'viewer',
              availableNamespaces: [],
              guestDashboardsEnabled: false,
              loadingPermissions: false,
              capabilities: getUiCapabilities(undefined, true),
              branding: DEFAULT_SITE_BRANDING,
              onSaveBranding: async () => {},
              roleViewPermissions: DEFAULT_ROLE_VIEW_PERMISSIONS,
              onSaveRolePermissions: async () => {},
              health: undefined,
              config: undefined,
              defaultAllowedPath: '/dashboards',
              onNavigate: () => {},
            }),
          ),
        ),
      );

    expect(renderRoute('/datasources')).toContain('Cluster data source endpoints are restricted to site administrators.');
    const secretsHtml = renderRoute('/secrets');
    expect(secretsHtml).toContain('Cluster secret endpoints are restricted to site administrators.');
    expect(secretsHtml).not.toContain('data source endpoints');
    const variablesHtml = renderRoute('/variables');
    expect(variablesHtml).toContain('Cluster variable endpoints are restricted to site administrators.');
    expect(variablesHtml).not.toContain('data source endpoints');
    expect(renderRoute('/settings')).toContain('Only site administrators can access Site Settings.');
  });

  it('renders Title Case multi-plugin empty-state copy in ExploreView', () => {
    const qc = createSeededQueryClient();
    qc.setQueryData(queryKeys.allDatasourceTargets, []);

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MemoryRouter,
          null,
          createElement(ThemeProvider, { theme }, createElement(ExploreView)),
        ),
      ),
    );

    expect(html).toContain('Add Data Source');
    expect(html).toContain('Integrations → Data Sources');
    expect(html).toContain('Explore Plugins');
  });

  it('renders ExploreView Datasource Scope fallback option without MUI out-of-range warnings before projects load', () => {
    const qc = createSeededQueryClient();
    const promTarget: DatasourceTarget = {
      scope: 'global',
      name: 'prom-main',
      displayName: 'Prometheus Main',
      pluginKind: 'PrometheusDatasource',
      isDefault: true,
      proxyUrl: '/proxy/globaldatasources/prom-main',
    };
    qc.setQueryData(queryKeys.allDatasourceTargets, [promTarget]);
    const stubLoader: PluginLoader = {
      getInstalledPlugins: async () => [],
      importPluginModule: async () => ({}),
    };
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const html = renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(
            MemoryRouter,
            { initialEntries: ['/explore'] },
            createElement(QueryParamProvider, {
              adapter: ReactRouter6Adapter,
              children: createElement(
                ThemeProvider,
                { theme },
                createElement(
                  ChartsProvider,
                  { chartsTheme: createPersesChartsTheme(theme, 'light') },
                  createElement(
                    PluginRegistry,
                    { pluginLoader: stubLoader },
                    createElement(ExploreView, {
                      defaultProject: 'payments-prod',
                      workspaceScopeKey: 'payments-ws:payments-prod',
                    }),
                  ),
                ),
              ),
            }),
          ),
        ),
      );

      expect(html).toContain('Datasource Scope');
      expect(html).toContain('payments-prod');
      const outOfRangeWarnings = warnSpy.mock.calls.filter((args) =>
        args.some((a) => String(a).includes('out-of-range value')),
      );
      expect(outOfRangeWarnings).toEqual([]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('renders mobile filter chip bars in HostsView and AlertRulesView and keeps RolesView in-card tabs', () => {
    const qc = createSeededQueryClient();
    const promTarget: DatasourceTarget = {
      scope: 'global',
      name: 'prom-main',
      displayName: 'Prometheus Main',
      pluginKind: 'PrometheusDatasource',
      isDefault: true,
      proxyUrl: '/proxy/globaldatasources/prom-main',
    };
    const sampleHost: LiveHostRecord = {
      hostname: 'node-1',
      ip: '10.0.0.1',
      os: 'Linux',
      osImage: 'Ubuntu 24.04',
      arch: 'amd64',
      cores: 8,
      kubeletVersion: 'v1.31.0',
      kernelVersion: '6.8.0',
      online: true,
      memoryPct: 42,
      memoryTotalBytes: 16 * 1024 ** 3,
      cpuPct: 25,
      uptimeSeconds: 3600,
      roles: ['worker'],
      gpus: [],
      tags: ['role=worker'],
      groups: ['Kubernetes Cluster - Worker Nodes'],
    };
    qc.setQueryData(queryKeys.allDatasourceTargets, [promTarget]);
    qc.setQueryData(queryKeys.clusterHosts(''), [sampleHost]);
    qc.setQueryData(queryKeys.alertRulesConfig, [
      {
        id: 'gpu-temp',
        name: 'High GPU Temp',
        group: 'GPU & AI Compute',
        datasourceType: 'prometheus',
        query: 'DCGM_FI_DEV_GPU_TEMP',
        conditionOp: '>',
        threshold: 85,
        thresholdLabel: '> 85',
        severity: 'warning',
        enabled: true,
        lookbackMinutes: 15,
        updatedBy: 'admin',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]);
    qc.setQueryData(queryKeys.globalRoles, []);

    const chartsTheme = createPersesChartsTheme(theme, 'dark');
    const hostsHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MemoryRouter,
          null,
          createElement(
            ThemeProvider,
            { theme },
            createElement(ChartsProvider, { chartsTheme }, createElement(HostsView)),
          ),
        ),
      ),
    );
    expect(hostsHtml).toContain('All hosts (1)');
    expect(hostsHtml).toContain('Worker Nodes');
    expect(hostsHtml).toContain('MuiChip-clickable');

    const alertsHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MemoryRouter,
          null,
          createElement(ThemeProvider, { theme }, createElement(AlertRulesView, { defaultSubTab: 'rules' })),
        ),
      ),
    );
    expect(alertsHtml).toContain('All (1)');
    expect(alertsHtml).toContain('GPU &amp; AI Compute');
    expect(alertsHtml).toContain('MuiChip-clickable');

    const rolesHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(ThemeProvider, { theme }, createElement(RolesView)),
      ),
    );
    expect(rolesHtml).toContain('role="tablist"');
    expect(rolesHtml).toContain('Global Roles (0)');
    expect(rolesHtml).toContain('Project Roles');
  });
});
