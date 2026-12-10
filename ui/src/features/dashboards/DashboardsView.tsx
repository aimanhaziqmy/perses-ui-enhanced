import { Alert, CircularProgress, Stack } from '@mui/material';
import type { DashboardResource, FolderResource, ProjectResource } from '@perses-dev/client';
import { getResourceDisplayName } from '@perses-dev/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import {
  DEFAULT_EXPLORER_DEFAULTS,
  LOGS_PREFS_UPDATED_EVENT,
  fetchExplorerDefaultsConfig,
  getLocalExplorerDefaults,
  loadLogsExplorerPrefs,
} from '@/lib/api/explorerDefaults';
import { fetchFolders } from '@/lib/api/folders';
import { ForbiddenError } from '@/lib/api/http';
import { fetchProjects } from '@/lib/api/projects';
import { resolvePublicShare } from '@/lib/api/publicShares';
import { queryKeys } from '@/lib/api/queryKeys';
import { DashboardBrowserCard } from './DashboardBrowserCard';
import { DashboardDetailPanel } from './DashboardDetailPanel';
import { DashboardDialogs } from './DashboardDialogs';
import { fetchDashboard, fetchDashboards } from './api/dashboards';
import { useDashboardMutations } from './hooks/useDashboardMutations';
import { useDashboardSharing } from './hooks/useDashboardSharing';

export function DashboardsView({
  isEmbed = false,
  isFullscreen = false,
  onToggleFullscreen,
  defaultProject = '',
  workspaceScopeKey = '',
  canCreateProject = true,
  canDeleteProject = () => true,
  canManageDashboards = () => true,
  canManageFolders = () => true,
  isSiteAdmin = false,
  workspaceIsolationEnabled = false,
  availableNamespaces = [],
}: {
  isEmbed?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  defaultProject?: string;
  workspaceScopeKey?: string;
  canCreateProject?: boolean;
  canDeleteProject?: (project?: string) => boolean;
  canManageDashboards?: (project?: string) => boolean;
  canManageFolders?: (project?: string) => boolean;
  isSiteAdmin?: boolean;
  workspaceIsolationEnabled?: boolean;
  availableNamespaces?: string[];
}) {
  const queryClient = useQueryClient();
  const location = useLocation();

  const embedMatch = location.pathname.match(/^\/embed\/projects\/([^/]+)\/dashboards\/([^/]+)/);
  const embedSearchParams = new URLSearchParams(location.search);
  const embedProject = embedMatch ? decodeURIComponent(embedMatch[1]) : embedSearchParams.get('project') || '';
  const embedDashboard = embedMatch ? decodeURIComponent(embedMatch[2]) : embedSearchParams.get('dashboard') || '';
  const embedPanelKey = isEmbed ? embedSearchParams.get('panel') || '' : '';
  const embedBare = isEmbed && embedSearchParams.get('bare') === '1';
  const embedShareToken = isEmbed ? (embedSearchParams.get('share') || '').trim() : '';

  const [viewMode, setViewMode] = useState<'list' | 'detail'>(() =>
    isEmbed || (embedProject && embedDashboard) ? 'detail' : 'list',
  );
  const [searchText, setSearchText] = useState<string>('');
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>(() =>
    defaultProject ? { [defaultProject]: true } : {},
  );
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [projectPage, setProjectPage] = useState<number>(0);
  const [projectsPerPage, setProjectsPerPage] = useState<number>(10);
  const [selectedProject, setSelectedProject] = useState<string>(() => embedProject || defaultProject);
  const [selectedDashboardName, setSelectedDashboardName] = useState<string>(() => embedDashboard);
  const [startInEditMode, setStartInEditMode] = useState<boolean>(false);
  const prevHasDeepLinkRef = useRef<boolean>(Boolean(embedProject && embedDashboard));

  useEffect(() => {
    if (isEmbed) return;
    const hasDeepLink = Boolean(embedProject && embedDashboard);
    if (hasDeepLink) {
      setSelectedProject(embedProject);
      setSelectedDashboardName(embedDashboard);
      setStartInEditMode(false);
      setViewMode('detail');
    } else if (prevHasDeepLinkRef.current) {
      setViewMode('list');
    }
    prevHasDeepLinkRef.current = hasDeepLink;
  }, [isEmbed, embedProject, embedDashboard]);

  useEffect(() => {
    if (isEmbed || (embedProject && embedDashboard)) return;
    if (!defaultProject) return;
    setSelectedProject(defaultProject);
    setExpandedProjects((prev) => (prev[defaultProject] ? prev : { ...prev, [defaultProject]: true }));
  }, [defaultProject, isEmbed, embedProject, embedDashboard]);

  const { data: clusterExplorerDefaults = DEFAULT_EXPLORER_DEFAULTS } = useQuery({
    queryKey: queryKeys.explorerDefaultsConfig,
    queryFn: fetchExplorerDefaultsConfig,
    staleTime: 60_000,
  });

  const [useUtcPreference, setUseUtcPreference] = useState<boolean>(
    () => loadLogsExplorerPrefs(undefined, getLocalExplorerDefaults()).useUtc,
  );

  useEffect(() => {
    const syncTimezonePref = () => {
      setUseUtcPreference(loadLogsExplorerPrefs(undefined, clusterExplorerDefaults).useUtc);
    };
    syncTimezonePref();
    window.addEventListener(LOGS_PREFS_UPDATED_EVENT, syncTimezonePref);
    window.addEventListener('storage', syncTimezonePref);
    return () => {
      window.removeEventListener(LOGS_PREFS_UPDATED_EVENT, syncTimezonePref);
      window.removeEventListener('storage', syncTimezonePref);
    };
  }, [clusterExplorerDefaults]);

  const userPreferenceTimezone = useUtcPreference ? 'UTC' : 'local';
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null);

  const {
    data: projects,
    isInitialLoading: loadingProjects,
    error: projectsError,
  } = useQuery<ProjectResource[], Error>({
    queryKey: ['perses', 'projects'],
    queryFn: fetchProjects,
    enabled: !isEmbed,
  });

  useEffect(() => {
    if (isEmbed) return;
    if (!projects || projects.length === 0) {
      setSelectedProject('');
      return;
    }
    if (!selectedProject || !projects.some((p) => p.metadata.name === selectedProject)) {
      setSelectedProject(projects[0].metadata.name);
    }
  }, [projects, selectedProject, isEmbed]);

  const projectNamesKey = (projects ?? []).map((p) => p.metadata.name).join(',');
  const {
    data: allDashboardsByProject = {},
    isInitialLoading: loadingAllDashboards,
    refetch: refetchAllDashboards,
  } = useQuery<Record<string, DashboardResource[]>, Error>({
    queryKey: ['perses', 'all-dashboards', projectNamesKey],
    queryFn: async () => {
      const list = projects ?? [];
      const entries = await Promise.all(
        list.map(async (p) => {
          try {
            const items = await fetchDashboards(p.metadata.name);
            return [p.metadata.name, items] as const;
          } catch {
            return [p.metadata.name, [] as DashboardResource[]] as const;
          }
        }),
      );
      return Object.fromEntries(entries);
    },
    enabled: Boolean(projects && projects.length > 0) && !isEmbed,
  });

  const {
    data: allFoldersByProject = {},
    refetch: refetchAllFolders,
  } = useQuery<Record<string, FolderResource[]>, Error>({
    queryKey: queryKeys.allFolders(projectNamesKey),
    queryFn: async () => {
      const list = projects ?? [];
      const entries = await Promise.all(
        list.map(async (p) => {
          try {
            const items = await fetchFolders(p.metadata.name);
            return [p.metadata.name, items] as const;
          } catch {
            return [p.metadata.name, [] as FolderResource[]] as const;
          }
        }),
      );
      return Object.fromEntries(entries);
    },
    enabled: Boolean(projects && projects.length > 0) && !isEmbed,
  });

  const {
    data: dashboards,
    isInitialLoading: loadingDashboards,
    error: dashboardsError,
  } = useQuery<DashboardResource[], Error>({
    queryKey: ['perses', 'dashboards', selectedProject],
    queryFn: () => fetchDashboards(selectedProject),
    enabled: Boolean(selectedProject) && !isEmbed,
  });

  useEffect(() => {
    if (isEmbed) return;
    if (!dashboards || dashboards.length === 0) {
      setSelectedDashboardName('');
      return;
    }
    if (!selectedDashboardName || !dashboards.some((d) => d.metadata.name === selectedDashboardName)) {
      setSelectedDashboardName(dashboards[0].metadata.name);
    }
  }, [dashboards, selectedDashboardName, isEmbed]);

  const {
    data: resolvedPublicShare,
    isInitialLoading: resolvingPublicShare,
    error: publicShareResolveError,
  } = useQuery({
    queryKey: queryKeys.publicShareResolve(embedShareToken),
    queryFn: () => resolvePublicShare(embedShareToken),
    enabled: isEmbed && Boolean(embedShareToken),
    retry: false,
  });

  const {
    data: activeDashboard,
    isInitialLoading: loadingActiveDashboard,
    error: activeDashboardError,
  } = useQuery<DashboardResource, Error>({
    queryKey: ['perses', 'dashboard', selectedProject, selectedDashboardName],
    queryFn: () => fetchDashboard(selectedProject, selectedDashboardName),
    enabled:
      (viewMode === 'detail' || isEmbed) &&
      Boolean(selectedProject && selectedDashboardName) &&
      (!embedShareToken || Boolean(resolvedPublicShare)),
  });

  const displayedDashboard = useMemo(() => {
    if (!activeDashboard) return undefined;
    if (!isEmbed || !embedPanelKey) return activeDashboard;
    const panel = activeDashboard.spec?.panels?.[embedPanelKey];
    if (!panel) return activeDashboard;
    return {
      ...activeDashboard,
      spec: {
        ...activeDashboard.spec,
        panels: { [embedPanelKey]: panel },
        layouts: [
          {
            kind: 'Grid' as const,
            spec: {
              display: { title: '' },
              items: [
                {
                  x: 0,
                  y: 0,
                  width: 24,
                  height: 12,
                  content: { $ref: `#/spec/panels/${embedPanelKey}` as `#/spec/panels/${string}` },
                },
              ],
            },
          },
        ],
      },
    };
  }, [activeDashboard, isEmbed, embedPanelKey]);

  const sharing = useDashboardSharing({
    isEmbed,
    isSiteAdmin,
    availableNamespaces,
  });

  const mutations = useDashboardMutations({
    selectedProject,
    setSelectedProject,
    selectedDashboardName,
    setSelectedDashboardName,
    setViewMode,
    setStartInEditMode,
    setExpandedProjects,
    setExpandedFolders,
    allFoldersByProject,
    setFeedback,
  });

  const openDashboardDetail = (projectName: string, dashboardName: string, editMode = false) => {
    setSelectedProject(projectName);
    setSelectedDashboardName(dashboardName);
    setStartInEditMode(editMode);
    setViewMode('detail');
  };

  const normalizedSearch = searchText.trim().toLowerCase();
  const filteredProjectRows = useMemo(() => {
    const list = projects ?? [];
    return list
      .map((proj) => {
        const projDashboards = allDashboardsByProject[proj.metadata.name] ?? [];
        const projMatches =
          !normalizedSearch ||
          proj.metadata.name.toLowerCase().includes(normalizedSearch) ||
          getResourceDisplayName(proj).toLowerCase().includes(normalizedSearch);
        const matchingDashboards = !normalizedSearch
          ? projDashboards
          : projDashboards.filter(
              (d) =>
                d.metadata.name.toLowerCase().includes(normalizedSearch) ||
                getResourceDisplayName(d).toLowerCase().includes(normalizedSearch) ||
                (d.spec?.display?.description ?? '').toLowerCase().includes(normalizedSearch),
            );
        if (normalizedSearch && !projMatches && matchingDashboards.length === 0) {
          return null;
        }
        return {
          project: proj,
          dashboards: projMatches && matchingDashboards.length === 0 ? projDashboards : matchingDashboards,
          autoExpand: Boolean(normalizedSearch && matchingDashboards.length > 0),
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);
  }, [projects, allDashboardsByProject, normalizedSearch]);

  const pagedProjectRows = useMemo(() => {
    const start = projectPage * projectsPerPage;
    return filteredProjectRows.slice(start, start + projectsPerPage);
  }, [filteredProjectRows, projectPage, projectsPerPage]);

  if (!isEmbed && loadingProjects) {
    return (
      <Stack alignItems="center" justifyContent="center" sx={{ py: 8 }}>
        <CircularProgress />
      </Stack>
    );
  }

  if (projectsError) {
    return (
      <Alert severity={projectsError instanceof ForbiddenError ? 'warning' : 'error'}>
        {projectsError instanceof ForbiddenError
          ? projectsError.message
          : `Failed to load Perses projects: ${projectsError.message}`}
      </Alert>
    );
  }

  const toggleProjectExpand = (projName: string) => {
    setExpandedProjects((prev) => ({ ...prev, [projName]: !prev[projName] }));
  };

  const setAllExpanded = (expand: boolean) => {
    const next: Record<string, boolean> = {};
    for (const row of filteredProjectRows) {
      next[row.project.metadata.name] = expand;
    }
    setExpandedProjects(next);
  };

  const formatShortDate = (iso?: string) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toISOString().replace('T', ' ').slice(0, 19);
  };

  return (
    <Stack
      spacing={1.75}
      sx={{
        height: '100%',
        ...(isFullscreen
          ? viewMode === 'detail'
            ? { minHeight: 0, overflow: 'hidden' }
            : { minHeight: 0, overflowY: 'auto' }
          : {}),
      }}
    >
      {feedback && (
        <Alert severity={feedback.kind} onClose={() => setFeedback(null)} sx={{ flexShrink: 0 }}>
          {feedback.text}
        </Alert>
      )}

      {viewMode === 'list' ? (
        <DashboardBrowserCard
          projects={projects}
          selectedProject={selectedProject}
          searchText={searchText}
          onSearchTextChange={(value) => {
            setSearchText(value);
            setProjectPage(0);
          }}
          filteredProjectRows={filteredProjectRows}
          pagedProjectRows={pagedProjectRows}
          allFoldersByProject={allFoldersByProject}
          expandedProjects={expandedProjects}
          expandedFolders={expandedFolders}
          loadingAllDashboards={loadingAllDashboards}
          projectPage={projectPage}
          projectsPerPage={projectsPerPage}
          onProjectPageChange={setProjectPage}
          onProjectsPerPageChange={(next) => {
            setProjectsPerPage(next);
            setProjectPage(0);
          }}
          onRefresh={() => {
            void queryClient.invalidateQueries({ queryKey: ['perses', 'projects'] });
            void refetchAllDashboards();
            void refetchAllFolders();
          }}
          onSetAllExpanded={setAllExpanded}
          onToggleProjectExpand={toggleProjectExpand}
          onToggleFolderExpand={(fKey, fExpanded) =>
            setExpandedFolders((prev) => ({ ...prev, [fKey]: !fExpanded }))
          }
          canCreateProject={canCreateProject}
          canManageDashboards={canManageDashboards}
          canManageFolders={canManageFolders}
          canDeleteProject={canDeleteProject}
          onOpenCreateProject={() => {
            mutations.setProjError(null);
            mutations.setCreateProjOpen(true);
          }}
          onOpenDeleteProject={(pName) => {
            setSelectedProject(pName);
            mutations.setDeleteProjOpen(true);
          }}
          onOpenCreateFolder={mutations.openCreateFolderInProject}
          onOpenDeleteFolder={(project, folder) => mutations.setDeleteFolderTarget({ project, folder })}
          onOpenCreateDashboard={mutations.openCreateInProject}
          onOpenDashboardDetail={openDashboardDetail}
          onOpenShareModal={sharing.openShareModal}
          onExportDashboardJson={mutations.handleExportDashboardJson}
          onOpenDeleteDashboard={(pName, dName) => {
            setSelectedProject(pName);
            setSelectedDashboardName(dName);
            mutations.setDeleteDashOpen(true);
          }}
          formatShortDate={formatShortDate}
        />
      ) : (
        <DashboardDetailPanel
          isEmbed={isEmbed}
          isFullscreen={isFullscreen}
          embedPanelKey={embedPanelKey}
          embedBare={embedBare}
          workspaceScopeKey={workspaceScopeKey}
          projects={projects}
          selectedProject={selectedProject}
          dashboards={dashboards}
          loadingDashboards={loadingDashboards}
          dashboardsError={dashboardsError}
          loadingActiveDashboard={loadingActiveDashboard || (isEmbed && Boolean(embedShareToken) && resolvingPublicShare)}
          activeDashboardError={publicShareResolveError instanceof Error ? publicShareResolveError : activeDashboardError}
          displayedDashboard={displayedDashboard}
          userPreferenceTimezone={userPreferenceTimezone}
          startInEditMode={startInEditMode}
          canManageDashboards={canManageDashboards}
          onOpenCreateProject={() => {
            mutations.setProjError(null);
            mutations.setCreateProjOpen(true);
          }}
          onOpenCreateDashboard={mutations.openCreateDashboardModal}
          onBackToList={() => {
            setStartInEditMode(false);
            setViewMode('list');
          }}
          onOpenShareModal={sharing.openShareModal}
          onToggleFullscreen={onToggleFullscreen}
          onSaveDashboard={mutations.handleSaveDashboard}
        />
      )}

      <DashboardDialogs
        createProjOpen={mutations.createProjOpen}
        onCloseCreateProj={() => mutations.setCreateProjOpen(false)}
        onCreateProject={mutations.handleCreateProject}
        projError={mutations.projError}
        projName={mutations.projName}
        onChangeProjName={mutations.setProjName}
        projDisplayName={mutations.projDisplayName}
        onChangeProjDisplayName={mutations.setProjDisplayName}
        projSaving={mutations.projSaving}
        deleteProjOpen={mutations.deleteProjOpen}
        onCloseDeleteProj={() => mutations.setDeleteProjOpen(false)}
        onDeleteProject={mutations.handleDeleteProject}
        selectedProject={selectedProject}
        createDashOpen={mutations.createDashOpen}
        onCloseCreateDash={() => mutations.setCreateDashOpen(false)}
        onCreateDashboard={mutations.handleCreateDashboard}
        createMode={mutations.createMode}
        onChangeCreateMode={mutations.setCreateMode}
        dashError={mutations.dashError}
        onClearDashError={() => mutations.setDashError(null)}
        dashName={mutations.dashName}
        onChangeDashName={mutations.setDashName}
        dashDisplayName={mutations.dashDisplayName}
        onChangeDashDisplayName={mutations.setDashDisplayName}
        projects={projects ?? []}
        cloneSourceProject={mutations.cloneSourceProject}
        onChangeCloneSourceProject={mutations.setCloneSourceProject}
        cloneSourceDashboard={mutations.cloneSourceDashboard}
        onChangeCloneSourceDashboard={mutations.setCloneSourceDashboard}
        cloneProjectDashboards={mutations.cloneProjectDashboards}
        detectedImportFormat={mutations.detectedImportFormat}
        onImportFile={mutations.handleImportFile}
        migratingGrafana={mutations.migratingGrafana}
        onPreviewMigrateGrafana={() => void mutations.handlePreviewMigrateGrafana()}
        importJsonText={mutations.importJsonText}
        onChangeImportJsonText={mutations.setImportJsonText}
        useDefaultDatasource={mutations.useDefaultDatasource}
        onChangeUseDefaultDatasource={mutations.setUseDefaultDatasource}
        dashSaving={mutations.dashSaving}
        deleteDashOpen={mutations.deleteDashOpen}
        onCloseDeleteDash={() => mutations.setDeleteDashOpen(false)}
        onDeleteDashboard={mutations.handleDeleteDashboard}
        selectedDashboardName={selectedDashboardName}
        projectFolders={allFoldersByProject[selectedProject] ?? []}
        selectedFolder={mutations.selectedFolder}
        onChangeSelectedFolder={canManageFolders(selectedProject) ? mutations.setSelectedFolder : undefined}
        createFolderOpen={mutations.createFolderOpen}
        onCloseCreateFolder={() => mutations.setCreateFolderOpen(false)}
        onCreateFolder={mutations.handleCreateFolder}
        folderError={mutations.folderError}
        folderName={mutations.folderName}
        onChangeFolderName={mutations.setFolderName}
        folderDisplayName={mutations.folderDisplayName}
        onChangeFolderDisplayName={mutations.setFolderDisplayName}
        folderSaving={mutations.folderSaving}
        deleteFolderTarget={mutations.deleteFolderTarget}
        onCloseDeleteFolder={() => mutations.setDeleteFolderTarget(null)}
        onDeleteFolder={mutations.handleDeleteFolder}
        shareTarget={sharing.shareTarget}
        onCloseShare={() => {
          sharing.setShareTarget(null);
          sharing.setCreatedShareToken(null);
        }}
        shareScope={sharing.shareScope}
        onChangeShareScope={sharing.setShareScope}
        sharePanelKey={sharing.sharePanelKey}
        onChangeSharePanelKey={sharing.setSharePanelKey}
        shareVisibility={sharing.shareVisibility}
        onChangeShareVisibility={sharing.setShareVisibility}
        shareBare={sharing.shareBare}
        onChangeShareBare={sharing.setShareBare}
        shareCopied={sharing.shareCopied}
        onSetShareCopied={sharing.setShareCopied}
        isSiteAdmin={isSiteAdmin}
        workspaceIsolationEnabled={workspaceIsolationEnabled}
        availableNamespaces={availableNamespaces}
        shareNamespaceScope={sharing.shareNamespaceScope}
        onChangeShareNamespaceScope={sharing.setShareNamespaceScope}
        shareLabel={sharing.shareLabel}
        onChangeShareLabel={sharing.setShareLabel}
        shareExpirationPreset={sharing.shareExpirationPreset}
        onChangeShareExpirationPreset={sharing.setShareExpirationPreset}
        availableDatasources={sharing.availableDatasources}
        shareAllowedDatasources={sharing.shareAllowedDatasources}
        onChangeShareAllowedDatasources={sharing.setShareAllowedDatasources}
        activePublicShare={sharing.activePublicShare}
        createdShareToken={
          sharing.activePublicShare && sharing.createdShareToken?.id === sharing.activePublicShare.id
            ? sharing.createdShareToken.token
            : null
        }
        shareSaving={sharing.shareSaving}
        shareError={sharing.shareError}
        onPublishPublicShare={() => void sharing.handlePublishPublicShare()}
        onRevokePublicShare={() => void sharing.handleRevokePublicShare()}
      />
    </Stack>
  );
}
