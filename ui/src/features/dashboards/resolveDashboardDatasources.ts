import type { DashboardResource, DatasourceResource, GlobalDatasourceResource } from '@perses-dev/client';

export type ResolvedDatasourceScope = 'dashboard' | 'project' | 'global' | 'unresolved';

export interface ResolvedDatasourcePanelRef {
  key: string;
  title: string;
}

export interface ResolvedDashboardDatasource {
  id: string;
  name: string;
  displayName: string;
  pluginKind: string;
  scope: ResolvedDatasourceScope;
  project?: string;
  viaDefaultFallback: boolean;
  resolved: boolean;
  queryCount: number;
  panels: ResolvedDatasourcePanelRef[];
}

const QUERY_PLUGIN_KIND_PREFIXES: Array<[string, string]> = [
  ['Prometheus', 'PrometheusDatasource'],
  ['VictoriaLogs', 'VictoriaLogsDatasource'],
  ['Tempo', 'TempoDatasource'],
  ['Jaeger', 'JaegerDatasource'],
  ['Loki', 'LokiDatasource'],
  ['Pyroscope', 'PyroscopeDatasource'],
  ['ClickHouse', 'ClickHouseDatasource'],
  ['Elastic', 'ElasticDatasource'],
];

export function inferDatasourceKindFromQueryPlugin(pluginKind?: string): string | undefined {
  if (!pluginKind) return undefined;
  const trimmed = pluginKind.trim();
  if (!trimmed) return undefined;
  for (const [prefix, dsKind] of QUERY_PLUGIN_KIND_PREFIXES) {
    if (trimmed.startsWith(prefix)) {
      return dsKind;
    }
  }
  return undefined;
}

export function formatDatasourceKindLabel(kind: string): string {
  return kind.endsWith('Datasource') ? kind.slice(0, -'Datasource'.length) || kind : kind;
}

interface DatasourceResolutionCandidate {
  name: string;
  displayName: string;
  pluginKind: string;
  scope: ResolvedDatasourceScope;
  project?: string;
  viaDefaultFallback: boolean;
  resolved: boolean;
}

function resolveSingleQueryDatasource(
  queryPluginKind: string | undefined,
  selector: { kind?: string; name?: string } | undefined,
  dashboardDatasources: Record<string, { display?: { name?: string }; default?: boolean; plugin?: { kind?: string } }>,
  projectDatasources: DatasourceResource[],
  globalDatasources: GlobalDatasourceResource[],
): DatasourceResolutionCandidate {
  const explicitKind = selector?.kind?.trim() || undefined;
  const explicitName = selector?.name?.trim() || undefined;
  const targetKind = explicitKind || inferDatasourceKindFromQueryPlugin(queryPluginKind);
  const dashboardEntries = Object.entries(dashboardDatasources);

  if (explicitName) {
    const lowerName = explicitName.toLowerCase();

    const localMatch = dashboardEntries.find(([key, spec]) => {
      if (key.toLowerCase() !== lowerName) return false;
      if (targetKind && spec?.plugin?.kind && spec.plugin.kind !== targetKind) return false;
      return true;
    });
    if (localMatch) {
      const [key, spec] = localMatch;
      return {
        name: key,
        displayName: spec?.display?.name?.trim() || key,
        pluginKind: spec?.plugin?.kind || targetKind || 'Datasource',
        scope: 'dashboard',
        viaDefaultFallback: false,
        resolved: true,
      };
    }

    const projectMatch = projectDatasources.find((ds) => {
      if (ds.metadata.name.toLowerCase() !== lowerName) return false;
      if (targetKind && ds.spec.plugin.kind !== targetKind) return false;
      return true;
    });
    if (projectMatch) {
      return {
        name: projectMatch.metadata.name,
        displayName: projectMatch.spec.display?.name?.trim() || projectMatch.metadata.name,
        pluginKind: projectMatch.spec.plugin.kind,
        scope: 'project',
        project: projectMatch.metadata.project,
        viaDefaultFallback: false,
        resolved: true,
      };
    }

    const globalMatch = globalDatasources.find((ds) => {
      if (ds.metadata.name.toLowerCase() !== lowerName) return false;
      if (targetKind && ds.spec.plugin.kind !== targetKind) return false;
      return true;
    });
    if (globalMatch) {
      return {
        name: globalMatch.metadata.name,
        displayName: globalMatch.spec.display?.name?.trim() || globalMatch.metadata.name,
        pluginKind: globalMatch.spec.plugin.kind,
        scope: 'global',
        viaDefaultFallback: false,
        resolved: true,
      };
    }

    return {
      name: explicitName,
      displayName: explicitName,
      pluginKind: targetKind || 'Datasource',
      scope: 'unresolved',
      viaDefaultFallback: false,
      resolved: false,
    };
  }

  // No explicit datasource name -> resolve via default fallback (dashboard -> project -> global)
  if (targetKind) {
    const localDefault = dashboardEntries.find(
      ([, spec]) => Boolean(spec?.default) && spec?.plugin?.kind === targetKind,
    );
    if (localDefault) {
      const [key, spec] = localDefault;
      return {
        name: key,
        displayName: spec?.display?.name?.trim() || key,
        pluginKind: spec?.plugin?.kind || targetKind,
        scope: 'dashboard',
        viaDefaultFallback: true,
        resolved: true,
      };
    }

    const projectDefault = projectDatasources.find(
      (ds) => Boolean(ds.spec.default) && ds.spec.plugin.kind === targetKind,
    );
    if (projectDefault) {
      return {
        name: projectDefault.metadata.name,
        displayName: projectDefault.spec.display?.name?.trim() || projectDefault.metadata.name,
        pluginKind: projectDefault.spec.plugin.kind,
        scope: 'project',
        project: projectDefault.metadata.project,
        viaDefaultFallback: true,
        resolved: true,
      };
    }

    const globalDefault = globalDatasources.find(
      (ds) => Boolean(ds.spec.default) && ds.spec.plugin.kind === targetKind,
    );
    if (globalDefault) {
      return {
        name: globalDefault.metadata.name,
        displayName: globalDefault.spec.display?.name?.trim() || globalDefault.metadata.name,
        pluginKind: globalDefault.spec.plugin.kind,
        scope: 'global',
        viaDefaultFallback: true,
        resolved: true,
      };
    }
  }

  return {
    name: targetKind ? `default:${targetKind}` : 'default',
    displayName: targetKind ? `Default ${formatDatasourceKindLabel(targetKind)} (unset)` : 'Default datasource (unset)',
    pluginKind: targetKind || queryPluginKind || 'Datasource',
    scope: 'unresolved',
    viaDefaultFallback: true,
    resolved: false,
  };
}

export function resolveDashboardDatasources(
  dashboard: DashboardResource | undefined,
  projectDatasources: DatasourceResource[] = [],
  globalDatasources: GlobalDatasourceResource[] = [],
): ResolvedDashboardDatasource[] {
  if (!dashboard?.spec?.panels) return [];

  const dashboardDatasources = dashboard.spec.datasources ?? {};
  const map = new Map<string, ResolvedDashboardDatasource>();

  for (const [panelKey, panel] of Object.entries(dashboard.spec.panels)) {
    const panelTitle = panel?.spec?.display?.name?.trim() || panelKey;
    const queries = panel?.spec?.queries ?? [];

    for (const query of queries) {
      const plugin = query?.spec?.plugin;
      if (!plugin) continue;

      const pluginSpec = plugin.spec as { datasource?: { kind?: string; name?: string } } | undefined;
      const candidate = resolveSingleQueryDatasource(
        plugin.kind,
        pluginSpec?.datasource,
        dashboardDatasources,
        projectDatasources,
        globalDatasources,
      );

      const id = `${candidate.scope}:${candidate.project ?? ''}:${candidate.pluginKind}:${candidate.name.toLowerCase()}`;
      const existing = map.get(id);
      if (existing) {
        existing.queryCount += 1;
        existing.viaDefaultFallback = existing.viaDefaultFallback || candidate.viaDefaultFallback;
        if (!existing.panels.some((p) => p.key === panelKey)) {
          existing.panels.push({ key: panelKey, title: panelTitle });
        }
      } else {
        map.set(id, {
          id,
          ...candidate,
          queryCount: 1,
          panels: [{ key: panelKey, title: panelTitle }],
        });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.resolved !== b.resolved) return a.resolved ? -1 : 1;
    if (a.panels.length !== b.panels.length) return b.panels.length - a.panels.length;
    return a.displayName.localeCompare(b.displayName);
  });
}
