import { Alert, Box, Button, Card, Chip, FormControl, InputLabel, MenuItem, Select, Stack } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { DatasourceApi, ProjectResource } from '@perses-dev/client';
import {
  ChartsProvider,
  ErrorAlert,
  ErrorBoundary,
  getResourceDisplayName,
  useChartsTheme,
} from '@perses-dev/components';
import {
  DEFAULT_DASHBOARD_DURATION,
  DEFAULT_REFRESH_INTERVAL,
  DatasourceStoreProvider,
  VariableProvider,
} from '@perses-dev/dashboards';
import {
  ExploreToolbar,
  ExplorerManagerProviderWithQueryParams,
  getExplorerKey,
  useExplorerManagerContext,
  useSortedExplorerPlugins,
} from '@perses-dev/explore';
import {
  PluginLoaderComponent,
  TimeRangeProviderWithQueryParams,
  useInitialRefreshInterval,
  useInitialTimeRange,
  useListPluginMetadata,
  usePluginRegistry,
} from '@perses-dev/plugin-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { CollapsibleSidebarCard } from '@/components/ui/CollapsibleSidebarCard';
import { ViewLoadingState } from '@/components/ui/ViewStates';
import { useDatasourceTargets, usePersesDatasourceApi } from '@/lib/api/datasources';
import { fetchProjects } from '@/lib/api/projects';
import { queryKeys } from '@/lib/api/queryKeys';

function ExploreWorkspace({
  exploreTitleComponent,
  explorerPlugins,
  pluginsError,
  onRetryPlugins,
  projectName,
}: {
  exploreTitleComponent: ReactNode;
  explorerPlugins: ReturnType<typeof useSortedExplorerPlugins>;
  pluginsError: Error | null;
  onRetryPlugins: () => void;
  projectName?: string;
}) {
  const theme = useTheme();
  const { explorer, setExplorer } = useExplorerManagerContext();
  const { pluginsBaseURL } = usePluginRegistry();
  const currentPlugin = explorer
    ? explorerPlugins?.find((plugin) => getExplorerKey(plugin) === explorer)
    : undefined;
  const hasPlugins = Boolean(explorerPlugins && explorerPlugins.length > 0);

  return (
    <Stack spacing={1.5} sx={{ width: '100%' }}>
      <Card
        sx={{
          px: 1.75,
          py: 1.5,
          // Ensure ExploreToolbar and its TimeRangeControls wrap cleanly on narrow viewports
          '& [data-testid="explore-toolbar"] > .MuiBox-root': {
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 1.25,
          },
          '& [data-testid="explore-toolbar"] > .MuiBox-root > .MuiStack-root': {
            maxWidth: '100%',
          },
          '& [data-testid="explore-toolbar"] > .MuiBox-root > .MuiStack-root > .MuiStack-root': {
            flexWrap: 'wrap',
            gap: 1,
            alignItems: 'center',
            '& > :not(style) ~ :not(style)': {
              ml: 0,
            },
            '& > .MuiStack-root': {
              flexWrap: 'wrap',
              gap: 1,
              maxWidth: '100%',
              alignItems: 'center',
              '& > :not(style) ~ :not(style)': {
                ml: 0,
              },
            },
          },
        }}
      >
        <ExploreToolbar exploreTitleComponent={exploreTitleComponent} />
      </Card>

      {pluginsError ? (
        <Alert
          severity="error"
          action={
            <Button size="small" color="inherit" onClick={onRetryPlugins}>
              Retry
            </Button>
          }
        >
          Failed to load explorer plugins: {pluginsError.message}
        </Alert>
      ) : explorerPlugins === undefined ? (
        <ViewLoadingState message="Loading explorer plugins..." minHeight={260} />
      ) : !hasPlugins || !explorer ? (
        <Alert severity="info">No explorer plugin available.</Alert>
      ) : (
        <Box
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', md: 'row' },
            gap: 2,
            alignItems: 'stretch',
            minHeight: 460,
          }}
        >
          {/* Mobile Explorer Selector Bar (when CollapsibleSidebarCard is hidden < 900px) */}
          <Card
            sx={{
              display: { xs: 'flex', md: 'none' },
              alignItems: 'center',
              gap: 0.75,
              p: 1,
              overflowX: 'auto',
              flexShrink: 0,
            }}
          >
            {explorerPlugins.map((plugin) => {
              const pluginKey = getExplorerKey(plugin);
              const selected = explorer === pluginKey;
              return (
                <Chip
                  key={pluginKey}
                  size="small"
                  label={plugin.spec.display.name}
                  clickable
                  aria-pressed={selected}
                  color={selected ? 'primary' : 'default'}
                  variant={selected ? 'filled' : 'outlined'}
                  onClick={() => setExplorer(pluginKey)}
                  sx={{ flexShrink: 0, fontWeight: selected ? 600 : 500 }}
                />
              );
            })}
          </Card>

          {/* Desktop Collapsible Explorer Sidebar */}
          <CollapsibleSidebarCard
            title="Explorers"
            storageKey="perses.sidebar.explore.open"
          >
            <Stack spacing={0.5}>
              {explorerPlugins.map((plugin) => {
                const pluginKey = getExplorerKey(plugin);
                const selected = explorer === pluginKey;
                return (
                  <Box
                    key={pluginKey}
                    component="button"
                    type="button"
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => setExplorer(pluginKey)}
                    sx={{
                      width: '100%',
                      border: 'none',
                      textAlign: 'left',
                      font: 'inherit',
                      pl: 2,
                      pr: 1.25,
                      py: 0.75,
                      borderRadius: 1.25,
                      cursor: 'pointer',
                      position: 'relative',
                      fontSize: 13,
                      fontWeight: selected ? 600 : 400,
                      bgcolor: selected ? theme.palette.surface.bgActiveNav : 'transparent',
                      color: selected ? 'primary.main' : 'text.secondary',
                      transition: 'background-color 0.12s ease, color 0.12s ease',
                      '&:hover': {
                        bgcolor: selected
                          ? theme.palette.surface.bgActiveNav
                          : theme.palette.surface.bgHover,
                        color: selected ? 'primary.main' : 'text.primary',
                      },
                      '&:focus-visible': {
                        outline: `2px solid ${theme.palette.primary.main}`,
                        outlineOffset: -2,
                      },
                      '&::before': selected
                        ? {
                            content: '""',
                            position: 'absolute',
                            left: 6,
                            top: 7,
                            bottom: 7,
                            width: 2.5,
                            borderRadius: 2,
                            bgcolor: 'primary.main',
                          }
                        : undefined,
                    }}
                  >
                    {plugin.spec.display.name}
                  </Box>
                );
              })}
            </Stack>
          </CollapsibleSidebarCard>

          {/* Right Explorer Plugin Content Pane */}
          <Card sx={{ p: 2, flex: 1, minWidth: 0 }}>
            <ErrorBoundary FallbackComponent={ErrorAlert} resetKeys={[explorer, projectName]}>
              {currentPlugin ? (
                <PluginLoaderComponent
                  key={getExplorerKey(currentPlugin)}
                  plugin={{
                    name: currentPlugin.spec.name,
                    moduleName: currentPlugin.module.name,
                    version: currentPlugin.module.version,
                    registry: currentPlugin.module.registry,
                    baseURL: pluginsBaseURL,
                  }}
                />
              ) : (
                <Alert severity="info">
                  Explorer plugin &ldquo;{explorer}&rdquo; is not available. Select an installed explorer to continue.
                </Alert>
              )}
            </ErrorBoundary>
          </Card>
        </Box>
      )}
    </Stack>
  );
}

function ExploreSdkApp({
  exploreTitleComponent,
  projectName,
}: {
  exploreTitleComponent: ReactNode;
  projectName?: string;
}) {
  const chartsTheme = useChartsTheme();
  const pluginsQuery = useListPluginMetadata(['Explore']);
  const explorerPlugins = useSortedExplorerPlugins();
  const defaultExplorer = explorerPlugins?.[0] ? getExplorerKey(explorerPlugins[0]) : undefined;
  const pluginsError =
    pluginsQuery.isError
      ? pluginsQuery.error instanceof Error
        ? pluginsQuery.error
        : new Error(String(pluginsQuery.error))
      : null;

  return (
    <Box
      sx={{
        flexGrow: 1,
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
      }}
    >
      <ChartsProvider chartsTheme={chartsTheme} enablePinning={false}>
        <ExplorerManagerProviderWithQueryParams defaultExplorer={defaultExplorer}>
          <ExploreWorkspace
            exploreTitleComponent={exploreTitleComponent}
            explorerPlugins={explorerPlugins}
            pluginsError={pluginsError}
            onRetryPlugins={() => {
              void pluginsQuery.refetch();
            }}
            projectName={projectName}
          />
        </ExplorerManagerProviderWithQueryParams>
      </ChartsProvider>
    </Box>
  );
}

function ExploreSdkProviders({
  datasourceApi,
  projectName,
  exploreTitleComponent,
}: {
  datasourceApi: DatasourceApi;
  projectName?: string;
  exploreTitleComponent: ReactNode;
}) {
  const initialTimeRange = useInitialTimeRange(DEFAULT_DASHBOARD_DURATION);
  const initialRefreshInterval = useInitialRefreshInterval(DEFAULT_REFRESH_INTERVAL);

  return (
    <DatasourceStoreProvider datasourceApi={datasourceApi} projectName={projectName}>
      <TimeRangeProviderWithQueryParams
        initialTimeRange={initialTimeRange}
        initialRefreshInterval={initialRefreshInterval}
      >
        <VariableProvider>
          <Box sx={{ display: 'flex', width: '100%', height: '100%', position: 'relative' }}>
            <ErrorBoundary FallbackComponent={ErrorAlert}>
              <ExploreSdkApp exploreTitleComponent={exploreTitleComponent} projectName={projectName} />
            </ErrorBoundary>
          </Box>
        </VariableProvider>
      </TimeRangeProviderWithQueryParams>
    </DatasourceStoreProvider>
  );
}

export function ExploreView({
  defaultProject = '',
  workspaceScopeKey = '',
}: {
  defaultProject?: string;
  workspaceScopeKey?: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const scopeResetKey = `${workspaceScopeKey}::${defaultProject}`;
  const [projectOverride, setProjectOverride] = useState<{ scopeKey: string; value: string } | null>(null);
  const projectName =
    projectOverride && projectOverride.scopeKey === scopeResetKey ? projectOverride.value : defaultProject;

  const prevProjectNameRef = useRef<string>(projectName);
  useEffect(() => {
    if (prevProjectNameRef.current !== projectName) {
      prevProjectNameRef.current = projectName;
      void queryClient.invalidateQueries({ queryKey: ['getDatasourceClient'] });
      void queryClient.invalidateQueries({ queryKey: ['getDatasource'] });
    }
  }, [projectName, queryClient]);

  const { data: projects, error: projectsError } = useQuery<ProjectResource[], Error>({
    queryKey: queryKeys.projects,
    queryFn: fetchProjects,
  });

  const { targets: allDatasources, isLoading: loadingDatasources } = useDatasourceTargets();
  const datasourceApi = usePersesDatasourceApi(projectName || undefined);
  const hasMatchingProjectOption = !projectName || (projects ?? []).some((p) => p.metadata.name === projectName);

  const exploreTitleComponent = (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
      <FormControl size="small" sx={{ minWidth: 190 }}>
        <InputLabel id="explore-project-label" shrink>
          Datasource Scope
        </InputLabel>
        <Select
          labelId="explore-project-label"
          label="Datasource Scope"
          displayEmpty
          value={projectName}
          onChange={(e) => setProjectOverride({ scopeKey: scopeResetKey, value: e.target.value })}
        >
          <MenuItem value="">Global Datasources</MenuItem>
          {!hasMatchingProjectOption && <MenuItem value={projectName}>{projectName}</MenuItem>}
          {(projects ?? []).map((p) => (
            <MenuItem key={p.metadata.name} value={p.metadata.name}>
              {getResourceDisplayName(p)}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      <Chip
        size="small"
        variant="outlined"
        label="Explore Plugins"
        sx={{ height: 34, fontSize: 12, fontFamily: 'monospace' }}
      />
    </Stack>
  );

  return (
    <Stack spacing={1.5} sx={{ height: '100%' }}>
      {projectsError && <Alert severity="error">Failed to load project scopes: {projectsError.message}</Alert>}

      {!loadingDatasources && allDatasources.length === 0 ? (
        <Alert
          severity="info"
          action={
            <Button size="small" color="inherit" onClick={() => navigate('/datasources')}>
              Add Data Source
            </Button>
          }
        >
          No data sources are configured yet. Add a Prometheus, VictoriaLogs, or Tempo data source in Integrations →
          Data Sources to use Explore Plugins.
        </Alert>
      ) : (
        <Box sx={{ flex: 1, minHeight: 540 }}>
          <ErrorBoundary FallbackComponent={ErrorAlert}>
            <ExploreSdkProviders
              key={workspaceScopeKey || 'default'}
              datasourceApi={datasourceApi}
              projectName={projectName || undefined}
              exploreTitleComponent={exploreTitleComponent}
            />
          </ErrorBoundary>
        </Box>
      )}
    </Stack>
  );
}
