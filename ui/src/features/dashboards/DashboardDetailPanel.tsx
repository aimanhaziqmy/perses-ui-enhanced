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
import { ForbiddenError, UnauthorizedError, UserFriendlyError, getActivePublicShareToken } from '@/lib/api/http';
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
        <Alert severity="error">
          {isEmbed &&
          (Boolean(getActivePublicShareToken()) || activeDashboardError instanceof UnauthorizedError) &&
          (activeDashboardError instanceof UnauthorizedError ||
            activeDashboardError instanceof ForbiddenError ||
            (activeDashboardError instanceof UserFriendlyError &&
              [401, 403, 404].includes(activeDashboardError.statusCode)))
            ? 'This public share link has expired, been revoked, or is invalid.'
            : `Failed to load dashboard payload: ${activeDashboardError.message}`}
        </Alert>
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
          sx={(theme) => ({
            flex: 1,
            minHeight: 0,
            ...(isFullscreen
              ? {
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                  ...(!isEmbed ? { p: { xs: 1.5, md: 2 } } : {}),
                }
              : {}),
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
            // Standardize DashboardToolbar with Card framing and 34px control heights in
            // both normal and fullscreen non-embed modes (purely via wrapper, no SDK patches).
            ...(!isEmbed
              ? {
                  '& [data-testid="dashboard-toolbar"]': {
                    flexShrink: 0,
                    backgroundColor: theme.palette.surface.bgSurface,
                    border: `1px solid ${theme.palette.surface.borderSubtle}`,
                    borderRadius: 1,
                    boxShadow:
                      theme.palette.mode === 'light' ? '0 1px 2px rgba(15, 23, 42, 0.04)' : 'none',
                    overflow: 'hidden',
                    mb: 1.5,
                  },
                  '& [data-testid="dashboard-toolbar"] > .MuiBox-root:first-of-type': {
                    px: 2.5,
                    pt: 2,
                    pb: 0.75,
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    rowGap: 1.25,
                    columnGap: 2,
                  },
                  '& [data-testid="dashboard-toolbar"] > .MuiBox-root:first-of-type > .MuiStack-root:not(:first-of-type)': {
                    flexWrap: 'wrap',
                    gap: 1,
                    maxWidth: '100%',
                    '& > :not(style) ~ :not(style)': {
                      ml: 0,
                    },
                    '& > .MuiStack-root': {
                      flexWrap: 'wrap',
                      gap: 1,
                      ml: 0,
                      whiteSpace: 'normal',
                      maxWidth: '100%',
                      '& > :not(style) ~ :not(style)': {
                        ml: 0,
                      },
                    },
                  },
                  '& [data-testid="dashboard-toolbar"] > .MuiBox-root:last-of-type': {
                    px: 2.5,
                    pt: 0.5,
                    pb: 2,
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 1.5,
                  },
                  '& [data-testid="dashboard-toolbar"] > .MuiBox-root:last-of-type > .MuiBox-root:first-of-type': {
                    width: { xs: '100%', md: 'auto' },
                    flex: { xs: '0 0 auto', md: '1 1 280px' },
                    minWidth: 0,
                  },
                  '& [data-testid="dashboard-toolbar"] > .MuiBox-root:last-of-type > .MuiStack-root': {
                    maxWidth: '100%',
                    flexWrap: 'wrap',
                    gap: 1,
                    justifyContent: { xs: 'flex-start', md: 'flex-end' },
                    ml: { xs: 0, md: 'auto' },
                    '& > .MuiStack-root': {
                      flexWrap: 'wrap',
                      gap: 1,
                      mt: 0,
                      ml: 0,
                      maxWidth: '100%',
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
                  },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"]': {
                    mb: 0,
                    maxWidth: '100%',
                  },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] .MuiAppBar-root.MuiPaper-elevation0':
                    {
                      border: 'none',
                      boxShadow: 'none',
                      backgroundColor: 'transparent',
                    },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] .MuiAppBar-root > .MuiBox-root > .MuiBox-root:first-of-type':
                    {
                      pt: 0,
                      flexWrap: 'wrap',
                      maxWidth: '100%',
                      overflowX: 'visible',
                    },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] [data-testid^="variable-"]':
                    {
                      maxWidth: '100%',
                      '& .MuiFormControl-root, & .MuiAutocomplete-root': {
                        maxWidth: '100%',
                      },
                    },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] .MuiAppBar-root.MuiPaper-elevation4':
                    {
                      backgroundColor: theme.palette.surface.bgSurface,
                      px: 2.5,
                      py: 1,
                    },
                  '& [data-testid="dashboard-toolbar"] .MuiButton-root': {
                    height: 34,
                    minHeight: 34,
                    paddingTop: '5px',
                    paddingBottom: '5px',
                  },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] .MuiInputBase-root': {
                    minHeight: 34,
                  },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] .MuiInputBase-root:not(.MuiAutocomplete-inputRoot)':
                    {
                      height: 34,
                    },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] .MuiInputBase-input': {
                    paddingTop: '5px',
                    paddingBottom: '5px',
                  },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] .MuiInputLabel-root:not(.MuiInputLabel-shrink)':
                    {
                      transform: 'translate(14px, 7px) scale(1)',
                    },
                  '& [data-testid="dashboard-toolbar"] [data-testid="variable-list"] .MuiIconButton-root:not(.MuiAutocomplete-popupIndicator):not(.MuiAutocomplete-clearIndicator)':
                    {
                      padding: '5px',
                    },
                  // Avoid double outer/inner horizontal padding on the panel grid when App.tsx <main> or fullscreen wrapper already applies outer padding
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
          })}
        >
          <ErrorBoundary FallbackComponent={ErrorAlert}>
            <ViewDashboard
              key={`${displayedDashboard.metadata.project}/${displayedDashboard.metadata.name}/${embedPanelKey}/${workspaceScopeKey || 'default'}`}
              dashboardResource={displayedDashboard}
              datasourceApi={datasourceApi}
              userPreferenceTimezone={userPreferenceTimezone}
              dashboardTitleComponent={
                isEmbed ? undefined : (
                  <Stack
                    direction="row"
                    spacing={1}
                    alignItems="center"
                    flexWrap="wrap"
                    useFlexGap
                    sx={{ minWidth: 0, flex: '1 1 auto', maxWidth: '100%' }}
                  >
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
                    <Typography variant="subtitle1" fontWeight={700} noWrap sx={{ minWidth: 0, maxWidth: '100%' }}>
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
