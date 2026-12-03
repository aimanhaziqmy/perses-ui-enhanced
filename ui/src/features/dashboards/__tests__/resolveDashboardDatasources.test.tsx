import { ThemeProvider } from '@mui/material/styles';
import type { DashboardResource, DatasourceResource, GlobalDatasourceResource } from '@perses-dev/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { createAppTheme } from '@/theme/appTheme';
import { DashboardDatasourcesIndicator } from '../DashboardDatasourcesIndicator';
import { resolveDashboardDatasources } from '../resolveDashboardDatasources';

function makeDashboard(
  panels: NonNullable<DashboardResource['spec']['panels']>,
  datasources?: DashboardResource['spec']['datasources'],
): DashboardResource {
  return {
    kind: 'Dashboard',
    metadata: { name: 'test-dash', project: 'payments-prod' },
    spec: {
      duration: '1h',
      variables: [],
      layouts: [],
      datasources,
      panels,
    },
  };
}

const projectDatasources: DatasourceResource[] = [
  {
    kind: 'Datasource',
    metadata: { name: 'prom-proj-default', project: 'payments-prod' },
    spec: {
      default: true,
      display: { name: 'Payments Prometheus' },
      plugin: { kind: 'PrometheusDatasource', spec: {} },
    },
  },
  {
    kind: 'Datasource',
    metadata: { name: 'prom-proj-secondary', project: 'payments-prod' },
    spec: {
      default: false,
      display: { name: 'Payments Secondary Prom' },
      plugin: { kind: 'PrometheusDatasource', spec: {} },
    },
  },
];

const globalDatasources: GlobalDatasourceResource[] = [
  {
    kind: 'GlobalDatasource',
    metadata: { name: 'prom-global-default' },
    spec: {
      default: true,
      display: { name: 'Global Prometheus' },
      plugin: { kind: 'PrometheusDatasource', spec: {} },
    },
  },
  {
    kind: 'GlobalDatasource',
    metadata: { name: 'vlogs-global' },
    spec: {
      default: true,
      display: { name: 'Cluster VictoriaLogs' },
      plugin: { kind: 'VictoriaLogsDatasource', spec: {} },
    },
  },
  {
    kind: 'GlobalDatasource',
    metadata: { name: 'tempo-global' },
    spec: {
      default: false,
      display: { name: 'Central Tempo' },
      plugin: { kind: 'TempoDatasource', spec: {} },
    },
  },
];

describe('resolveDashboardDatasources', () => {
  it('returns an empty list when dashboard is undefined or has no queries', () => {
    expect(resolveDashboardDatasources(undefined, projectDatasources, globalDatasources)).toEqual([]);

    const markdownOnly = makeDashboard({
      notes: {
        kind: 'Panel',
        spec: {
          display: { name: 'Notes' },
          plugin: { kind: 'Markdown', spec: { text: 'Hello' } },
        },
      },
    });
    expect(resolveDashboardDatasources(markdownOnly, projectDatasources, globalDatasources)).toEqual([]);
  });

  it('resolves dashboard-level spec.datasources before project and global datasources', () => {
    const dash = makeDashboard(
      {
        cpu: {
          kind: 'Panel',
          spec: {
            display: { name: 'CPU Usage' },
            plugin: { kind: 'TimeSeriesChart', spec: {} },
            queries: [
              {
                kind: 'TimeSeriesQuery',
                spec: {
                  plugin: {
                    kind: 'PrometheusTimeSeriesQuery',
                    spec: {
                      query: 'up',
                      datasource: { kind: 'PrometheusDatasource', name: 'local-prom' },
                    },
                  },
                },
              },
            ],
          },
        },
      },
      {
        'local-prom': {
          display: { name: 'Dashboard Local Prom' },
          default: false,
          plugin: { kind: 'PrometheusDatasource', spec: {} },
        },
      },
    );

    const resolved = resolveDashboardDatasources(dash, projectDatasources, globalDatasources);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({
      name: 'local-prom',
      displayName: 'Dashboard Local Prom',
      scope: 'dashboard',
      resolved: true,
      viaDefaultFallback: false,
      queryCount: 1,
      panels: [{ key: 'cpu', title: 'CPU Usage' }],
    });
  });

  it('falls back to project default before global default when query omits explicit datasource', () => {
    const dash = makeDashboard({
      cpu: {
        kind: 'Panel',
        spec: {
          display: { name: 'CPU' },
          plugin: { kind: 'TimeSeriesChart', spec: {} },
          queries: [
            {
              kind: 'TimeSeriesQuery',
              spec: {
                plugin: {
                  kind: 'PrometheusTimeSeriesQuery',
                  spec: { query: 'up' },
                },
              },
            },
          ],
        },
      },
      logs: {
        kind: 'Panel',
        spec: {
          display: { name: 'Pod Logs' },
          plugin: { kind: 'LogsTable', spec: {} },
          queries: [
            {
              kind: 'LogQuery',
              spec: {
                plugin: {
                  kind: 'VictoriaLogsLogQuery',
                  spec: { query: '*' },
                },
              },
            },
          ],
        },
      },
    });

    const resolved = resolveDashboardDatasources(dash, projectDatasources, globalDatasources);
    expect(resolved).toHaveLength(2);

    const prom = resolved.find((d) => d.pluginKind === 'PrometheusDatasource');
    expect(prom).toMatchObject({
      name: 'prom-proj-default',
      displayName: 'Payments Prometheus',
      scope: 'project',
      project: 'payments-prod',
      viaDefaultFallback: true,
      resolved: true,
    });

    const vlogs = resolved.find((d) => d.pluginKind === 'VictoriaLogsDatasource');
    expect(vlogs).toMatchObject({
      name: 'vlogs-global',
      displayName: 'Cluster VictoriaLogs',
      scope: 'global',
      viaDefaultFallback: true,
      resolved: true,
    });
  });

  it('deduplicates panels and marks unresolved references clearly', () => {
    const dash = makeDashboard({
      p1: {
        kind: 'Panel',
        spec: {
          display: { name: 'Panel One' },
          plugin: { kind: 'TimeSeriesChart', spec: {} },
          queries: [
            {
              kind: 'TimeSeriesQuery',
              spec: {
                plugin: {
                  kind: 'PrometheusTimeSeriesQuery',
                  spec: { datasource: { kind: 'PrometheusDatasource', name: 'PROM-PROJ-SECONDARY' } },
                },
              },
            },
            {
              kind: 'TimeSeriesQuery',
              spec: {
                plugin: {
                  kind: 'PrometheusTimeSeriesQuery',
                  spec: { datasource: { kind: 'PrometheusDatasource', name: 'prom-proj-secondary' } },
                },
              },
            },
          ],
        },
      },
      p2: {
        kind: 'Panel',
        spec: {
          display: { name: 'Panel Two' },
          plugin: { kind: 'TimeSeriesChart', spec: {} },
          queries: [
            {
              kind: 'TimeSeriesQuery',
              spec: {
                plugin: {
                  kind: 'PrometheusTimeSeriesQuery',
                  spec: { datasource: { kind: 'PrometheusDatasource', name: 'prom-proj-secondary' } },
                },
              },
            },
          ],
        },
      },
      p3: {
        kind: 'Panel',
        spec: {
          display: { name: 'Missing DS Panel' },
          plugin: { kind: 'TraceTable', spec: {} },
          queries: [
            {
              kind: 'TraceQuery',
              spec: {
                plugin: {
                  kind: 'TempoTraceQuery',
                  spec: { datasource: { kind: 'TempoDatasource', name: 'deleted-tempo' } },
                },
              },
            },
          ],
        },
      },
    });

    const resolved = resolveDashboardDatasources(dash, projectDatasources, globalDatasources);
    expect(resolved).toHaveLength(2);
    expect(resolved[0]).toMatchObject({
      name: 'prom-proj-secondary',
      scope: 'project',
      resolved: true,
      queryCount: 3,
      panels: [
        { key: 'p1', title: 'Panel One' },
        { key: 'p2', title: 'Panel Two' },
      ],
    });
    expect(resolved[1]).toMatchObject({
      name: 'deleted-tempo',
      scope: 'unresolved',
      resolved: false,
      panels: [{ key: 'p3', title: 'Missing DS Panel' }],
    });
  });

  it('prefers dashboard-local default datasource over project and global defaults', () => {
    const dash = makeDashboard(
      {
        cpu: {
          kind: 'Panel',
          spec: {
            display: { name: 'CPU' },
            plugin: { kind: 'TimeSeriesChart', spec: {} },
            queries: [
              {
                kind: 'TimeSeriesQuery',
                spec: {
                  plugin: {
                    kind: 'PrometheusTimeSeriesQuery',
                    spec: { query: 'up' },
                  },
                },
              },
            ],
          },
        },
      },
      {
        'local-default-prom': {
          display: { name: 'Local Default Prom' },
          default: true,
          plugin: { kind: 'PrometheusDatasource', spec: {} },
        },
      },
    );

    const resolved = resolveDashboardDatasources(dash, projectDatasources, globalDatasources);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({
      name: 'local-default-prom',
      displayName: 'Local Default Prom',
      scope: 'dashboard',
      viaDefaultFallback: true,
      resolved: true,
    });
  });
});

describe('DashboardDatasourcesIndicator', () => {
  it('renders individual chips for 1-2 datasources and a compact summary chip for 3+ datasources', () => {
    const darkTheme = createAppTheme('dark');
    const lightTheme = createAppTheme('light');

    const twoItems = resolveDashboardDatasources(
      makeDashboard({
        p1: {
          kind: 'Panel',
          spec: {
            display: { name: 'CPU' },
            plugin: { kind: 'TimeSeriesChart', spec: {} },
            queries: [
              {
                kind: 'TimeSeriesQuery',
                spec: { plugin: { kind: 'PrometheusTimeSeriesQuery', spec: {} } },
              },
            ],
          },
        },
        p2: {
          kind: 'Panel',
          spec: {
            display: { name: 'Logs' },
            plugin: { kind: 'LogsTable', spec: {} },
            queries: [
              {
                kind: 'LogQuery',
                spec: { plugin: { kind: 'VictoriaLogsLogQuery', spec: {} } },
              },
            ],
          },
        },
      }),
      projectDatasources,
      globalDatasources,
    );

    const htmlTwo = renderToStaticMarkup(
      <ThemeProvider theme={darkTheme}>
        <DashboardDatasourcesIndicator datasources={twoItems} />
      </ThemeProvider>,
    );
    expect(htmlTwo).toContain('Payments Prometheus (Project)');
    expect(htmlTwo).toContain('Cluster VictoriaLogs (Global)');

    const threeItems = resolveDashboardDatasources(
      makeDashboard({
        p1: {
          kind: 'Panel',
          spec: {
            display: { name: 'CPU' },
            plugin: { kind: 'TimeSeriesChart', spec: {} },
            queries: [{ kind: 'TimeSeriesQuery', spec: { plugin: { kind: 'PrometheusTimeSeriesQuery', spec: {} } } }],
          },
        },
        p2: {
          kind: 'Panel',
          spec: {
            display: { name: 'Logs' },
            plugin: { kind: 'LogsTable', spec: {} },
            queries: [{ kind: 'LogQuery', spec: { plugin: { kind: 'VictoriaLogsLogQuery', spec: {} } } }],
          },
        },
        p3: {
          kind: 'Panel',
          spec: {
            display: { name: 'Traces' },
            plugin: { kind: 'TraceTable', spec: {} },
            queries: [
              {
                kind: 'TraceQuery',
                spec: {
                  plugin: {
                    kind: 'TempoTraceQuery',
                    spec: { datasource: { kind: 'TempoDatasource', name: 'tempo-global' } },
                  },
                },
              },
            ],
          },
        },
      }),
      projectDatasources,
      globalDatasources,
    );

    const htmlThree = renderToStaticMarkup(
      <ThemeProvider theme={lightTheme}>
        <DashboardDatasourcesIndicator datasources={threeItems} />
      </ThemeProvider>,
    );
    expect(htmlThree).toContain('Datasources (3)');
    expect(htmlThree).toContain('aria-label="Inspect 3 dashboard datasources"');
    expect(htmlThree).toContain('aria-haspopup="dialog"');
  });
});
