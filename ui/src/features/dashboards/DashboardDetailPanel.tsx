import { Alert, Box, Button, Card, CardContent, CircularProgress, Stack, Typography } from '@mui/material';
import type { DashboardResource, ProjectResource } from '@perses-dev/client';
import { ErrorAlert, ErrorBoundary, getResourceDisplayName } from '@perses-dev/components';
import { ViewDashboard } from '@perses-dev/dashboards';
import ArrowLeft from 'mdi-material-ui/ArrowLeft';
import FolderPlusOutline from 'mdi-material-ui/FolderPlusOutline';
import Fullscreen from 'mdi-material-ui/Fullscreen';
import FullscreenExit from 'mdi-material-ui/FullscreenExit';
import Plus from 'mdi-material-ui/Plus';
import ShareVariantOutline from 'mdi-material-ui/ShareVariantOutline';
import { useMemo } from 'react';

import { usePersesDatasourceApi, useScopedDatasources } from '@/lib/api/datasources';
import { ForbiddenError } from '@/lib/api/http';
import { DashboardDatasourcesIndicator } from './DashboardDatasourcesIndicator';
import { resolveDashboardDatasources } from './resolveDashboardDatasources';

export interface DashboardDetailPanelProps {
  isEmbed: boolean;
  isFullscreen: boolean;
  embedPanelKey: string;
  embedBare: boolean;
  workspaceScopeKey: string;
  projects: ProjectResource[] | undefined;
  selectedProject: string;
  dashboards: DashboardResource[] | undefined;
  loadingDashboards: boolean;
  dashboardsError: Error | null;
  loadingActiveDashboard: boolean;
  activeDashboardError: Error | null;
  displayedDashboard: DashboardResource | undefined;
  userPreferenceTimezone: string;
  startInEditMode: boolean;
  canManageDashboards: (project?: string) => boolean;
  onOpenCreateProject: () => void;
  onOpenCreateDashboard: () => void;
  onBackToList: () => void;
  onOpenShareModal: (projectName: string, dash: DashboardResource) => void;
  onToggleFullscreen?: () => void;
  onSaveDashboard: (updated: DashboardResource) => Promise<DashboardResource>;
}

export function DashboardDetailPanel({
  isEmbed,
  isFullscreen,
  embedPanelKey,
  embedBare,
  workspaceScopeKey,
  projects,
  selectedProject,
  dashboards,
  loadingDashboards,
  dashboardsError,
  loadingActiveDashboard,
  activeDashboardError,
  displayedDashboard,
  userPreferenceTimezone,
  startInEditMode,
  canManageDashboards,
  onOpenCreateProject,
  onOpenCreateDashboard,
  onBackToList,
  onOpenShareModal,
  onToggleFullscreen,
  onSaveDashboard,
}: DashboardDetailPanelProps) {
  const datasourceApi = usePersesDatasourceApi(selectedProject || undefined);
  const effectiveProject = displayedDashboard?.metadata.project || selectedProject || undefined;
  const { globalDatasources, projectDatasources, isPreviousProjectDatasources, isLoadingDatasources } =
    useScopedDatasources(effectiveProject, !isEmbed);

  const resolvedDatasources = useMemo(
    () =>
      isEmbed || isLoadingDatasources
        ? []
        : resolveDashboardDatasources(
            displayedDashboard,
            !isPreviousProjectDatasources ? (projectDatasources ?? []) : [],
            globalDatasources ?? [],
          ),
    [displayedDashboard, globalDatasources, isEmbed, isLoadingDatasources, isPreviousProjectDatasources, projectDatasources],
  );

  return (
    <>
      {!isEmbed && (!projects || projects.length === 0) && (
        <Card>
          <CardContent sx={{ py: 6, textAlign: 'center' }}>
            <Stack spacing={1.5} alignItems="center">
              <Typography variant="subtitle1" fontWeight={700}>
                No Perses projects exist yet
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Create a project to organize dashboards, project datasources, and project-scoped RBAC roles.
              </Typography>
              <Button variant="contained" startIcon={<FolderPlusOutline />} onClick={onOpenCreateProject}>
                Create first project
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}

      {dashboardsError && (
        <Alert severity={dashboardsError instanceof ForbiddenError ? 'warning' : 'error'}>
          {dashboardsError instanceof ForbiddenError
            ? dashboardsError.message
            : `Failed to load dashboards: ${dashboardsError.message}`}
        </Alert>
      )}
      {activeDashboardError && (
        <Alert severity="error">Failed to load dashboard payload: {activeDashboardError.message}</Alert>
      )}

      {(loadingDashboards || loadingActiveDashboard) && selectedProject && (
        <Stack alignItems="center" justifyContent="center" sx={{ py: 8 }}>
          <CircularProgress />
        </Stack>
      )}

      {selectedProject && !loadingDashboards && dashboards && dashboards.length === 0 && (
        <Card>
          <CardContent sx={{ py: 6, textAlign: 'center' }}>
            <Stack spacing={1.5} alignItems="center">
              <Typography variant="subtitle1" fontWeight={700}>
                Project &ldquo;{selectedProject}&rdquo; has no dashboards yet
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Create a blank dashboard, clone an existing one, or import Perses dashboard JSON.
              </Typography>
              <Button variant="contained" startIcon={<Plus />} onClick={onOpenCreateDashboard}>
                Create dashboard
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}

      {displayedDashboard && (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            // Fix upstream @perses-dev/dashboards@0.55.1 PanelActions layout bug where
            // hovering sets --panel-hover: block and OverflowMenu renders a block Box
            // with background.default, forcing a line break inside the panel header.
            '& .MuiCard-root:hover': {
              '--panel-hover': 'inline-flex',
            },
            '& .MuiCardHeader-root .MuiBox-root:has(> .show-actions)': {
              display: 'inline-flex',
              alignItems: 'center',
              background: 'transparent',
            },
            // Avoid double outer/inner horizontal padding when App.tsx <main> already applies outer padding
            ...(!isEmbed && !isFullscreen
              ? {
                  '& [data-testid="dashboard-toolbar"] > .MuiBox-root': {
                    px: 0,
                  },
                  '& [data-testid="dashboard-toolbar"] > .MuiBox-root:first-of-type': {
                    pt: 0,
                  },
                  '& [data-testid="dashboard-toolbar"] + .MuiBox-root': {
                    px: 0,
                  },
                }
              : {}),
            // In embed mode:
            // - ?bare=1 hides the entire DashboardToolbar so only the chart/dashboard renders.
            // - Standard embed hides the title + Edit button row and any empty variable bar
            //   while keeping TimeRangeControls, refresh, download, and active variable filters.
            ...(isEmbed && embedBare
              ? {
                  '& [data-testid="dashboard-toolbar"]': {
                    display: 'none',
                  },
                }
              : isEmbed
                ? {
                    '& [data-testid="dashboard-toolbar"] > .MuiBox-root:first-of-type': {
                      display: 'none',
                    },
                    '& [data-testid="dashboard-toolbar"] > .MuiBox-root:last-of-type > .MuiBox-root:first-of-type:not(:has(input, button, [role="combobox"]))': {
                      display: 'none',
                    },
                  }
                : {}),
          }}
        >
          <ErrorBoundary FallbackComponent={ErrorAlert}>
            <ViewDashboard
              key={`${displayedDashboard.metadata.project}/${displayedDashboard.metadata.name}/${embedPanelKey}/${workspaceScopeKey || 'default'}`}
              dashboardResource={displayedDashboard}
              datasourceApi={datasourceApi}
              userPreferenceTimezone={userPreferenceTimezone}
              dashboardTitleComponent={
                isEmbed ? undefined : (
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    {!isFullscreen && (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<ArrowLeft />}
                        onClick={onBackToList}
                      >
                        All Dashboards
                      </Button>
                    )}
                    <Typography variant="subtitle1" fontWeight={700} noWrap>
                      {selectedProject} / {getResourceDisplayName(displayedDashboard)}
                    </Typography>
                    <DashboardDatasourcesIndicator datasources={resolvedDatasources} />
                    {!isFullscreen && (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<ShareVariantOutline fontSize="small" />}
                        onClick={() => onOpenShareModal(selectedProject, displayedDashboard)}
                      >
                        Share
                      </Button>
                    )}
                    {onToggleFullscreen && (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={isFullscreen ? <FullscreenExit fontSize="small" /> : <Fullscreen fontSize="small" />}
                        onClick={onToggleFullscreen}
                      >
                        {isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen'}
                      </Button>
                    )}
                  </Stack>
                )
              }
              isInitialVariableSticky={!isEmbed}
              isAnnotationEnabled={!isEmbed}
              isReadonly={isEmbed || !canManageDashboards(selectedProject)}
              isEditing={isEmbed || !canManageDashboards(selectedProject) ? false : startInEditMode}
              isVariableEnabled={!isEmbed || !embedPanelKey}
              isDatasourceEnabled={!isEmbed}
              onSave={onSaveDashboard}
            />
          </ErrorBoundary>
        </Box>
      )}
    </>
  );
}
