import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { DashboardResource, FolderResource, ProjectResource } from '@perses-dev/client';
import { ErrorAlert, ErrorBoundary, getResourceDisplayName } from '@perses-dev/components';
import { ViewDashboard } from '@perses-dev/dashboards';
import ArrowLeft from 'mdi-material-ui/ArrowLeft';
import ChevronDown from 'mdi-material-ui/ChevronDown';
import ChevronRight from 'mdi-material-ui/ChevronRight';
import ContentCopy from 'mdi-material-ui/ContentCopy';
import DeleteOutline from 'mdi-material-ui/DeleteOutline';
import DownloadOutline from 'mdi-material-ui/DownloadOutline';
import EyeOutline from 'mdi-material-ui/EyeOutline';
import FolderOpenOutline from 'mdi-material-ui/FolderOpenOutline';
import FolderOutline from 'mdi-material-ui/FolderOutline';
import FolderPlusOutline from 'mdi-material-ui/FolderPlusOutline';
import Fullscreen from 'mdi-material-ui/Fullscreen';
import FullscreenExit from 'mdi-material-ui/FullscreenExit';
import Magnify from 'mdi-material-ui/Magnify';
import PencilOutline from 'mdi-material-ui/PencilOutline';
import Plus from 'mdi-material-ui/Plus';
import Refresh from 'mdi-material-ui/Refresh';
import ShareVariantOutline from 'mdi-material-ui/ShareVariantOutline';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { DashboardDialogs } from './DashboardDialogs';

import { usePersesDatasourceApi } from '@/lib/api/datasources';
import {
  DEFAULT_EXPLORER_DEFAULTS,
  LOGS_PREFS_UPDATED_EVENT,
  fetchExplorerDefaultsConfig,
  getLocalExplorerDefaults,
  loadLogsExplorerPrefs,
} from '@/lib/api/explorerDefaults';
import {
  addDashboardToFolderItems,
  collectFolderDashboardNames,
  createFolder,
  deleteFolder,
  fetchFolders,
  groupProjectDashboardsByFolder,
  removeDashboardFromFolderItems,
  updateFolder,
} from '@/lib/api/folders';
import { ForbiddenError } from '@/lib/api/http';
import { createProject, deleteProject, fetchProjects } from '@/lib/api/projects';
import {
  type PublicSharesConfig,
  createPublicShare,
  deletePublicShare,
  fetchPublicShares,
  findShareForTarget,
  isPublicShareFeatureEnabled,
} from '@/lib/api/publicShares';
import { queryKeys } from '@/lib/api/queryKeys';
import {
  countUnsupportedMigratedQueries,
  createDashboard,
  deleteDashboard,
  fetchDashboard,
  fetchDashboards,
  isGrafanaDashboardJson,
  migrateGrafanaDashboard,
  unwrapGrafanaDashboard,
  updateDashboard,
} from './api/dashboards';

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
  const muiTheme = useTheme();
  const queryClient = useQueryClient();
  const location = useLocation();

  const embedMatch = location.pathname.match(/^\/embed\/projects\/([^/]+)\/dashboards\/([^/]+)/);
  const embedSearchParams = new URLSearchParams(location.search);
  const embedProject = embedMatch ? decodeURIComponent(embedMatch[1]) : embedSearchParams.get('project') || '';
  const embedDashboard = embedMatch ? decodeURIComponent(embedMatch[2]) : embedSearchParams.get('dashboard') || '';
  const embedPanelKey = isEmbed ? embedSearchParams.get('panel') || '' : '';
  const embedBare = isEmbed && embedSearchParams.get('bare') === '1';

  const [viewMode, setViewMode] = useState<'list' | 'detail'>(() =>
    isEmbed || (embedProject && embedDashboard) ? 'detail' : 'list',
  );
  const [searchText, setSearchText] = useState<string>('');
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>(() =>
    defaultProject ? { [defaultProject]: true } : {},
  );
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

  // Share & Embed modal state
  const [shareTarget, setShareTarget] = useState<{ project: string; dashboard: DashboardResource } | null>(null);
  const [shareScope, setShareScope] = useState<'dashboard' | 'panel'>('dashboard');
  const [sharePanelKey, setSharePanelKey] = useState<string>('');
  const [shareVisibility, setShareVisibility] = useState<'private' | 'public'>('private');
  const [shareBare, setShareBare] = useState<boolean>(false);
  const [shareNamespaceScope, setShareNamespaceScope] = useState<string>('*');
  const [shareSaving, setShareSaving] = useState<boolean>(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState<'url' | 'iframe' | null>(null);
  const [createdShareToken, setCreatedShareToken] = useState<{ id: string; token: string } | null>(null);

  // Project create/delete dialogs
  const [createProjOpen, setCreateProjOpen] = useState(false);
  const [projName, setProjName] = useState('');
  const [projDisplayName, setProjDisplayName] = useState('');
  const [projError, setProjError] = useState<string | null>(null);
  const [projSaving, setProjSaving] = useState(false);
  const [deleteProjOpen, setDeleteProjOpen] = useState(false);

  // Dashboard create/delete dialogs
  const [createDashOpen, setCreateDashOpen] = useState(false);
  const [createMode, setCreateMode] = useState<'blank' | 'clone' | 'import'>('blank');
  const [dashName, setDashName] = useState('');
  const [dashDisplayName, setDashDisplayName] = useState('');
  const [cloneSourceProject, setCloneSourceProject] = useState('');
  const [cloneSourceDashboard, setCloneSourceDashboard] = useState('');
  const [importJsonText, setImportJsonText] = useState('');
  const [useDefaultDatasource, setUseDefaultDatasource] = useState(true);
  const [migratingGrafana, setMigratingGrafana] = useState(false);
  const [dashError, setDashError] = useState<string | null>(null);
  const [dashSaving, setDashSaving] = useState(false);
  const [deleteDashOpen, setDeleteDashOpen] = useState(false);

  // Folder state & dialogs
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderDisplayName, setFolderDisplayName] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [folderSaving, setFolderSaving] = useState(false);
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<{ project: string; folder: FolderResource } | null>(null);

  const detectedImportFormat = useMemo<'empty' | 'grafana' | 'perses' | 'invalid'>(() => {
    const trimmed = importJsonText.trim();
    if (!trimmed) return 'empty';
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'invalid';
      return isGrafanaDashboardJson(parsed as Record<string, unknown>) ? 'grafana' : 'perses';
    } catch {
      return 'invalid';
    }
  }, [importJsonText]);

  const {
    data: projects,
    isInitialLoading: loadingProjects,
    error: projectsError,
  } = useQuery<ProjectResource[], Error>({
    queryKey: ['perses', 'projects'],
    queryFn: fetchProjects,
    enabled: !isEmbed,
  });

  const publicShareEnabled = isPublicShareFeatureEnabled();
  const { data: publicSharesConfig = { shares: [] } } = useQuery<PublicSharesConfig, Error>({
    queryKey: queryKeys.publicShares,
    queryFn: fetchPublicShares,
    enabled: !isEmbed && isSiteAdmin && publicShareEnabled,
    retry: false,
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

  const { data: cloneProjectDashboards = [] } = useQuery<DashboardResource[], Error>({
    queryKey: ['perses', 'dashboards', cloneSourceProject],
    queryFn: () => fetchDashboards(cloneSourceProject),
    enabled: createDashOpen && createMode === 'clone' && Boolean(cloneSourceProject),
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
    data: activeDashboard,
    isInitialLoading: loadingActiveDashboard,
    error: activeDashboardError,
  } = useQuery<DashboardResource, Error>({
    queryKey: ['perses', 'dashboard', selectedProject, selectedDashboardName],
    queryFn: () => fetchDashboard(selectedProject, selectedDashboardName),
    enabled: (viewMode === 'detail' || isEmbed) && Boolean(selectedProject && selectedDashboardName),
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

  const activePublicShare = useMemo(() => {
    if (!shareTarget) return undefined;
    return findShareForTarget(
      publicSharesConfig,
      shareTarget.project,
      shareTarget.dashboard.metadata.name,
      shareScope === 'panel' ? sharePanelKey : undefined,
    );
  }, [publicSharesConfig, shareTarget, shareScope, sharePanelKey]);

  useEffect(() => {
    if (activePublicShare) {
      setShareNamespaceScope(activePublicShare.allowedNamespaces[0] || (workspaceIsolationEnabled ? '' : '*'));
    }
  }, [activePublicShare, workspaceIsolationEnabled]);

  const openShareModal = (projectName: string, dash: DashboardResource) => {
    setShareTarget({ project: projectName, dashboard: dash });
    setShareScope('dashboard');
    const firstPanel = Object.keys(dash.spec?.panels ?? {})[0] ?? '';
    setSharePanelKey(firstPanel);
    setShareVisibility('private');
    setShareBare(false);
    setShareNamespaceScope(availableNamespaces[0] || (workspaceIsolationEnabled ? '' : '*'));
    setShareError(null);
    setShareCopied(null);
    setCreatedShareToken(null);
  };

  const handlePublishPublicShare = async () => {
    if (!shareTarget || !isSiteAdmin) return;
    if (!publicShareEnabled) {
      setShareError('Public unauthenticated dashboard shares are currently disabled.');
      return;
    }
    const trimmedScope = shareNamespaceScope.trim();
    if (!trimmedScope || (workspaceIsolationEnabled && trimmedScope === '*')) {
      setShareError('Select an explicit namespace scope before publishing.');
      return;
    }
    setShareSaving(true);
    setShareError(null);
    try {
      if (activePublicShare) {
        await deletePublicShare(activePublicShare.id);
      }
      const created = await createPublicShare({
        project: shareTarget.project,
        dashboard: shareTarget.dashboard.metadata.name,
        panel: shareScope === 'panel' ? sharePanelKey : undefined,
        allowedNamespaces: [trimmedScope],
      });
      setCreatedShareToken({ id: created.share.id, token: created.token });
      await queryClient.invalidateQueries({ queryKey: queryKeys.publicShares });
    } catch (err) {
      setShareError(err instanceof Error ? err.message : String(err));
    } finally {
      setShareSaving(false);
    }
  };

  const handleRevokePublicShare = async () => {
    if (!activePublicShare || !isSiteAdmin) return;
    setShareSaving(true);
    setShareError(null);
    try {
      await deletePublicShare(activePublicShare.id);
      setCreatedShareToken(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.publicShares });
    } catch (err) {
      setShareError(err instanceof Error ? err.message : String(err));
    } finally {
      setShareSaving(false);
    }
  };

  const datasourceApi = usePersesDatasourceApi(selectedProject || undefined);

  const handleSaveDashboard = async (updated: DashboardResource) => {
    setFeedback(null);
    const payload: DashboardResource = {
      ...updated,
      metadata: {
        ...updated.metadata,
        project: selectedProject,
      },
    };
    try {
      const saved = await updateDashboard(selectedProject, payload);
      queryClient.setQueryData(
        ['perses', 'dashboard', selectedProject, saved.metadata.name],
        saved,
      );
      await queryClient.invalidateQueries({ queryKey: ['perses', 'dashboards', selectedProject] });
      setStartInEditMode(false);
      setFeedback({
        kind: 'success',
        text: `Dashboard "${getResourceDisplayName(saved)}" saved to Perses.`,
      });
      return saved;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ kind: 'error', text: msg });
      throw err;
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = projName.trim();
    if (!slug) {
      setProjError('Project ID is required.');
      return;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
      setProjError('Project ID can only contain letters, numbers, ".", "_", and "-".');
      return;
    }
    setProjSaving(true);
    setProjError(null);
    setFeedback(null);
    try {
      const created = await createProject({
        kind: 'Project',
        metadata: { name: slug },
        spec: {
          display: {
            name: projDisplayName.trim() || slug,
          },
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'projects'] });
      setSelectedProject(created.metadata.name);
      setSelectedDashboardName('');
      setCreateProjOpen(false);
      setProjName('');
      setProjDisplayName('');
      setFeedback({ kind: 'success', text: `Created project "${created.metadata.name}".` });
    } catch (err) {
      setProjError(err instanceof Error ? err.message : String(err));
    } finally {
      setProjSaving(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!selectedProject) return;
    setProjSaving(true);
    setFeedback(null);
    try {
      const deleted = selectedProject;
      await deleteProject(deleted);
      await queryClient.invalidateQueries({ queryKey: ['perses', 'projects'] });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-dashboards'] });
      setDeleteProjOpen(false);
      setSelectedProject('');
      setSelectedDashboardName('');
      setViewMode('list');
      setFeedback({ kind: 'success', text: `Deleted project "${deleted}".` });
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
      setDeleteProjOpen(false);
    } finally {
      setProjSaving(false);
    }
  };

  const openCreateDashboardModal = () => {
    setDashError(null);
    setCreateMode('blank');
    setDashName('');
    setDashDisplayName('');
    setSelectedFolder('');
    setCloneSourceProject(selectedProject);
    setCloneSourceDashboard(selectedDashboardName);
    setImportJsonText('');
    setCreateDashOpen(true);
  };

  const openDashboardDetail = (projectName: string, dashboardName: string, editMode = false) => {
    setSelectedProject(projectName);
    setSelectedDashboardName(dashboardName);
    setStartInEditMode(editMode);
    setViewMode('detail');
  };

  const openCreateInProject = (
    projectName: string,
    mode: 'blank' | 'clone' | 'import' = 'blank',
    sourceDashName = '',
    folder = '',
  ) => {
    setSelectedProject(projectName);
    setDashError(null);
    setCreateMode(mode);
    setDashName(mode === 'clone' && sourceDashName ? `${sourceDashName}-copy` : '');
    setDashDisplayName('');
    setSelectedFolder(folder);
    setCloneSourceProject(projectName);
    setCloneSourceDashboard(sourceDashName);
    setImportJsonText('');
    setCreateDashOpen(true);
  };

  const openCreateFolderInProject = (projectName: string) => {
    setSelectedProject(projectName);
    setFolderName('');
    setFolderDisplayName('');
    setFolderError(null);
    setCreateFolderOpen(true);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    const slug = folderName.trim();
    if (!slug) {
      setFolderError('Folder ID is required.');
      return;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
      setFolderError('Folder ID can only contain letters, numbers, ".", "_", and "-".');
      return;
    }
    setFolderSaving(true);
    setFolderError(null);
    setFeedback(null);
    try {
      const created = await createFolder(selectedProject, {
        kind: 'Folder',
        metadata: { name: slug, project: selectedProject },
        spec: {
          display: { name: folderDisplayName.trim() || slug },
          items: [],
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-folders'] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.projectFolders(selectedProject) });
      setExpandedProjects((prev) => ({ ...prev, [selectedProject]: true }));
      setExpandedFolders((prev) => ({ ...prev, [`${selectedProject}/${created.metadata.name}`]: true }));
      setCreateFolderOpen(false);
      setFeedback({
        kind: 'success',
        text: `Created folder "${created.spec?.display?.name || created.metadata.name}" in "${selectedProject}".`,
      });
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : String(err));
    } finally {
      setFolderSaving(false);
    }
  };

  const handleDeleteFolder = async () => {
    if (!deleteFolderTarget) return;
    setFolderSaving(true);
    setFeedback(null);
    try {
      const { project, folder } = deleteFolderTarget;
      await deleteFolder(project, folder.metadata.name);
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-folders'] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.projectFolders(project) });
      setDeleteFolderTarget(null);
      setFeedback({
        kind: 'success',
        text: `Deleted folder "${folder.spec?.display?.name || folder.metadata.name}".`,
      });
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
      setDeleteFolderTarget(null);
    } finally {
      setFolderSaving(false);
    }
  };

  const attachDashboardToSelectedFolder = async (
    project: string,
    dashboardName: string,
  ): Promise<string | null> => {
    if (!selectedFolder) return null;
    const folders = allFoldersByProject[project] ?? [];
    const targetFolder = folders.find((f) => f.metadata.name === selectedFolder);
    if (!targetFolder) return null;
    try {
      const nextItems = addDashboardToFolderItems(targetFolder.spec?.items, dashboardName);
      await updateFolder(project, {
        ...targetFolder,
        spec: {
          ...targetFolder.spec,
          items: nextItems,
        },
      });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-folders'] });
      await queryClient.invalidateQueries({ queryKey: queryKeys.projectFolders(project) });
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };

  const handleExportDashboardJson = (dash: DashboardResource) => {
    const blob = new Blob([JSON.stringify(dash, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${dash.metadata.name}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportJsonText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handlePreviewMigrateGrafana = async () => {
    setDashError(null);
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(importJsonText) as Record<string, unknown>;
    } catch {
      setDashError('Invalid JSON payload.');
      return;
    }
    setMigratingGrafana(true);
    try {
      const migrated = await migrateGrafanaDashboard(parsed, useDefaultDatasource);
      const unwrapped = unwrapGrafanaDashboard(parsed);
      if (!dashName.trim()) {
        const candidateSlug = String(migrated.metadata?.name || unwrapped.uid || unwrapped.title || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, '-')
          .replace(/^-+|-+$/g, '');
        if (candidateSlug) setDashName(candidateSlug);
      }
      if (!dashDisplayName.trim() && migrated.spec?.display?.name) {
        setDashDisplayName(migrated.spec.display.name);
      }
      setImportJsonText(JSON.stringify(migrated, null, 2));
      const unsupported = countUnsupportedMigratedQueries(migrated);
      if (unsupported > 0) {
        setDashError(
          `Converted to Perses JSON, but ${unsupported} panel query slot(s) could not be auto-translated (marked "migration_from_grafana_not_supported"). You can still create the dashboard and adjust those queries in Edit mode.`,
        );
      }
    } catch (err) {
      setDashError(`Grafana migration failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setMigratingGrafana(false);
    }
  };

  const handleCreateDashboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    setDashError(null);
    setFeedback(null);

    let payload: DashboardResource;

    if (createMode === 'blank') {
      const slug = dashName.trim();
      if (!slug) {
        setDashError('Dashboard ID is required.');
        return;
      }
      if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
        setDashError('Dashboard ID can only contain letters, numbers, ".", "_", and "-".');
        return;
      }
      payload = {
        kind: 'Dashboard',
        metadata: { name: slug, project: selectedProject },
        spec: {
          display: { name: dashDisplayName.trim() || slug },
          duration: '1h',
          refreshInterval: '0s',
          variables: [],
          panels: {},
          layouts: [],
        },
      };
    } else if (createMode === 'clone') {
      const slug = dashName.trim();
      if (!slug) {
        setDashError('New dashboard ID is required.');
        return;
      }
      if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
        setDashError('Dashboard ID can only contain letters, numbers, ".", "_", and "-".');
        return;
      }
      if (!cloneSourceProject || !cloneSourceDashboard) {
        setDashError('Select a source project and dashboard to clone.');
        return;
      }
      setDashSaving(true);
      try {
        const source = await fetchDashboard(cloneSourceProject, cloneSourceDashboard);
        payload = {
          kind: 'Dashboard',
          metadata: { name: slug, project: selectedProject },
          spec: {
            ...JSON.parse(JSON.stringify(source.spec)),
            display: {
              ...source.spec.display,
              name: dashDisplayName.trim() || `${getResourceDisplayName(source)} (Copy)`,
            },
          },
        };
      } catch (err) {
        setDashSaving(false);
        setDashError(err instanceof Error ? err.message : String(err));
        return;
      }
    } else {
      // Import Perses JSON or auto-migrate Grafana JSON
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(importJsonText) as Record<string, unknown>;
      } catch {
        setDashError('Invalid JSON payload. Paste a valid Perses or Grafana Dashboard JSON object.');
        return;
      }

      let sourceDashboard: DashboardResource | null = null;
      let unsupportedCount = 0;

      if (isGrafanaDashboardJson(parsed)) {
        setDashSaving(true);
        try {
          sourceDashboard = await migrateGrafanaDashboard(parsed, useDefaultDatasource);
          unsupportedCount = countUnsupportedMigratedQueries(sourceDashboard);
        } catch (err) {
          setDashSaving(false);
          setDashError(`Grafana migration failed: ${err instanceof Error ? err.message : String(err)}`);
          return;
        }
      }

      const rawMeta = (
        sourceDashboard?.metadata ??
        (parsed.metadata && typeof parsed.metadata === 'object' ? parsed.metadata : {})
      ) as Partial<DashboardResource['metadata']>;
      const rawSpec = (
        sourceDashboard?.spec ??
        (parsed.spec && typeof parsed.spec === 'object' ? parsed.spec : parsed)
      ) as DashboardResource['spec'];

      const unwrappedGrafana = unwrapGrafanaDashboard(parsed);
      const fallbackSlugSource = String(
        rawMeta.name || unwrappedGrafana.uid || unwrappedGrafana.title || '',
      )
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');

      const slug = dashName.trim() || String(rawMeta.name ?? '').trim() || fallbackSlugSource;
      if (!slug) {
        setDashSaving(false);
        setDashError('Dashboard ID is required (enter an ID above or include metadata.name / uid in JSON).');
        return;
      }
      if (!/^[a-zA-Z0-9._-]+$/.test(slug)) {
        setDashSaving(false);
        setDashError('Dashboard ID can only contain letters, numbers, ".", "_", and "-".');
        return;
      }
      if (!rawSpec || typeof rawSpec !== 'object' || !rawSpec.panels || !rawSpec.layouts) {
        setDashSaving(false);
        setDashError('JSON must contain a Perses dashboard spec with "panels" and "layouts", or a Grafana dashboard JSON.');
        return;
      }
      payload = {
        kind: 'Dashboard',
        metadata: { name: slug, project: selectedProject },
        spec: {
          ...rawSpec,
          duration: rawSpec.duration || '1h',
          variables: Array.isArray(rawSpec.variables) ? rawSpec.variables : [],
          display: dashDisplayName.trim()
            ? { ...rawSpec.display, name: dashDisplayName.trim() }
            : rawSpec.display ?? { name: slug },
        },
      };

      unsupportedCount = unsupportedCount || countUnsupportedMigratedQueries(payload);
      setDashSaving(true);
      try {
        const created = await createDashboard(selectedProject, payload);
        const folderAttachError = await attachDashboardToSelectedFolder(selectedProject, created.metadata.name);
        await queryClient.invalidateQueries({ queryKey: ['perses', 'dashboards', selectedProject] });
        await queryClient.invalidateQueries({ queryKey: ['perses', 'all-dashboards'] });
        setSelectedDashboardName(created.metadata.name);
        setStartInEditMode(unsupportedCount > 0);
        setViewMode('detail');
        setCreateDashOpen(false);
        setFeedback(
          unsupportedCount > 0
            ? {
                kind: 'warning',
                text: `Imported dashboard "${getResourceDisplayName(created)}", but ${unsupportedCount} query slot(s) need manual update in Edit mode.`,
              }
            : folderAttachError
              ? {
                  kind: 'warning',
                  text: `Created dashboard "${getResourceDisplayName(created)}", but could not attach to folder "${selectedFolder}": ${folderAttachError}`,
                }
              : {
                  kind: 'success',
                  text: `Created dashboard "${getResourceDisplayName(created)}" in project "${selectedProject}".`,
                },
        );
      } catch (err) {
        setDashError(err instanceof Error ? err.message : String(err));
      } finally {
        setDashSaving(false);
      }
      return;
    }

    setDashSaving(true);
    try {
      const created = await createDashboard(selectedProject, payload);
      const folderAttachError = await attachDashboardToSelectedFolder(selectedProject, created.metadata.name);
      await queryClient.invalidateQueries({ queryKey: ['perses', 'dashboards', selectedProject] });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-dashboards'] });
      setSelectedDashboardName(created.metadata.name);
      setStartInEditMode(createMode === 'blank');
      setViewMode('detail');
      setCreateDashOpen(false);
      setFeedback(
        folderAttachError
          ? {
              kind: 'warning',
              text: `Created dashboard "${getResourceDisplayName(created)}", but could not attach to folder "${selectedFolder}": ${folderAttachError}`,
            }
          : {
              kind: 'success',
              text: `Created dashboard "${getResourceDisplayName(created)}" in project "${selectedProject}".`,
            },
      );
    } catch (err) {
      setDashError(err instanceof Error ? err.message : String(err));
    } finally {
      setDashSaving(false);
    }
  };

  const handleDeleteDashboard = async () => {
    if (!selectedProject || !selectedDashboardName) return;
    setDashSaving(true);
    setFeedback(null);
    try {
      const deleted = selectedDashboardName;
      await deleteDashboard(selectedProject, deleted);
      const affectedFolders = (allFoldersByProject[selectedProject] ?? []).filter((f) =>
        collectFolderDashboardNames(f.spec?.items).includes(deleted),
      );
      if (affectedFolders.length > 0) {
        await Promise.allSettled(
          affectedFolders.map((f) =>
            updateFolder(selectedProject, {
              ...f,
              spec: {
                ...f.spec,
                items: removeDashboardFromFolderItems(f.spec?.items, deleted),
              },
            }),
          ),
        );
        await queryClient.invalidateQueries({ queryKey: ['perses', 'all-folders'] });
        await queryClient.invalidateQueries({ queryKey: queryKeys.projectFolders(selectedProject) });
      }
      await queryClient.invalidateQueries({ queryKey: ['perses', 'dashboards', selectedProject] });
      await queryClient.invalidateQueries({ queryKey: ['perses', 'all-dashboards'] });
      setSelectedDashboardName('');
      setDeleteDashOpen(false);
      setViewMode('list');
      setFeedback({ kind: 'success', text: `Deleted dashboard "${deleted}".` });
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
      setDeleteDashOpen(false);
    } finally {
      setDashSaving(false);
    }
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
    <Stack spacing={1.75} sx={{ height: '100%' }}>
      {feedback && (
        <Alert severity={feedback.kind} onClose={() => setFeedback(null)}>
          {feedback.text}
        </Alert>
      )}

      {viewMode === 'list' ? (
        <Card sx={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <Box
            sx={{
              px: 2,
              py: 1.5,
              borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 1.25,
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Tooltip title="Refresh projects & dashboards">
                <IconButton
                  size="small"
                  onClick={() => {
                    void queryClient.invalidateQueries({ queryKey: ['perses', 'projects'] });
                    void refetchAllDashboards();
                    void refetchAllFolders();
                  }}
                  sx={{ border: `1px solid ${muiTheme.palette.surface.borderSubtle}`, borderRadius: 1 }}
                >
                  <Refresh fontSize="small" />
                </IconButton>
              </Tooltip>
              <TextField
                size="small"
                placeholder="Search projects or dashboards..."
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setProjectPage(0);
                }}
                sx={{ width: { xs: '100%', sm: 290 } }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <Magnify fontSize="small" />
                    </InputAdornment>
                  ),
                }}
              />
              <Button size="small" variant="text" onClick={() => setAllExpanded(true)}>
                Expand all
              </Button>
              <Button size="small" variant="text" onClick={() => setAllExpanded(false)}>
                Collapse all
              </Button>
            </Stack>

            <Stack direction="row" spacing={1} alignItems="center">
              {canCreateProject && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<FolderPlusOutline />}
                  onClick={() => {
                    setProjError(null);
                    setCreateProjOpen(true);
                  }}
                >
                  New project
                </Button>
              )}
              {canManageDashboards(selectedProject || undefined) && (
                <Button
                  size="small"
                  variant="contained"
                  startIcon={<Plus />}
                  disabled={!projects || projects.length === 0}
                  onClick={() => openCreateInProject(selectedProject || projects?.[0]?.metadata.name || '')}
                >
                  New dashboard
                </Button>
              )}
            </Stack>
          </Box>

          <TableContainer tabIndex={0} aria-label="Projects and dashboards table" sx={{ flex: 1, overflowX: 'auto' }}>
            <Table size="small" stickyHeader sx={{ minWidth: 860 }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ width: 42 }} />
                  <TableCell sx={{ minWidth: 260 }}>Project / Dashboard</TableCell>
                  <TableCell sx={{ minWidth: 180 }}>Details / Panels</TableCell>
                  <TableCell sx={{ minWidth: 165, whiteSpace: 'nowrap' }}>Updated</TableCell>
                  <TableCell align="right" sx={{ minWidth: 180, whiteSpace: 'nowrap' }}>
                    Operations
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {loadingAllDashboards && filteredProjectRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} align="center" sx={{ py: 6 }}>
                      <CircularProgress size={26} />
                    </TableCell>
                  </TableRow>
                ) : pagedProjectRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} align="center" sx={{ py: 6 }}>
                      <Typography variant="body2" color="text.secondary">
                        {projects && projects.length > 0
                          ? 'No projects or dashboards match your search.'
                          : 'No Perses projects exist yet. Click "New project" to create one.'}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  pagedProjectRows.map(({ project, dashboards: projDashboards, autoExpand }) => {
                    const pName = project.metadata.name;
                    const isExpanded = Boolean(expandedProjects[pName] ?? autoExpand);
                    return (
                      <React.Fragment key={pName}>
                        <TableRow
                          hover
                          onClick={() => toggleProjectExpand(pName)}
                          sx={{
                            cursor: 'pointer',
                            bgcolor: muiTheme.palette.surface.bgSubtle,
                            '& td': { fontWeight: 600 },
                          }}
                        >
                          <TableCell>
                            <IconButton
                              size="small"
                              aria-label={isExpanded ? `Collapse project ${pName}` : `Expand project ${pName}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleProjectExpand(pName);
                              }}
                            >
                              {isExpanded ? <ChevronDown fontSize="small" /> : <ChevronRight fontSize="small" />}
                            </IconButton>
                          </TableCell>
                          <TableCell>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <Typography variant="body2" fontWeight={700}>
                                {getResourceDisplayName(project)}
                              </Typography>
                              <Chip
                                size="small"
                                label={pName}
                                variant="outlined"
                                sx={{ height: 20, fontSize: 11, fontFamily: 'monospace' }}
                              />
                            </Stack>
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              color={projDashboards.length > 0 ? 'primary' : 'default'}
                              variant="outlined"
                              label={`${projDashboards.length} dashboard${projDashboards.length === 1 ? '' : 's'}`}
                              sx={{ height: 22, fontSize: 11 }}
                            />
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                              {formatShortDate(project.metadata.updatedAt ?? project.metadata.createdAt)}
                            </Typography>
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                            <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                              {canManageFolders(pName) && (
                                <Tooltip title={`New folder in "${pName}"`}>
                                  <IconButton size="small" onClick={() => openCreateFolderInProject(pName)}>
                                    <FolderPlusOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              )}
                              {canManageDashboards(pName) && (
                                <Tooltip title={`New dashboard in "${pName}"`}>
                                  <IconButton size="small" color="primary" onClick={() => openCreateInProject(pName)}>
                                    <Plus fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              )}
                              {canDeleteProject(pName) && (
                                <Tooltip title={`Delete project "${pName}"`}>
                                  <IconButton
                                    size="small"
                                    color="error"
                                    onClick={() => {
                                      setSelectedProject(pName);
                                      setDeleteProjOpen(true);
                                    }}
                                  >
                                    <DeleteOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              )}
                            </Stack>
                          </TableCell>
                        </TableRow>

                        {isExpanded && (() => {
                          const projFolders = allFoldersByProject[pName] ?? [];
                          const { folderGroups, unfoldered } = groupProjectDashboardsByFolder(projDashboards, projFolders);
                          const renderDashboardRow = (dash: DashboardResource, indentPl: number) => {
                            const dName = dash.metadata.name;
                            const panelCount = Object.keys(dash.spec?.panels ?? {}).length;
                            const dsCount = Object.keys(dash.spec?.datasources ?? {}).length;
                            return (
                              <TableRow key={`${pName}/${dName}`} hover>
                                <TableCell />
                                <TableCell sx={{ pl: indentPl }}>
                                  <Typography
                                    variant="body2"
                                    fontWeight={600}
                                    color="primary.main"
                                    sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                                    onClick={() => openDashboardDetail(pName, dName, false)}
                                  >
                                    {getResourceDisplayName(dash)}
                                  </Typography>
                                  <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                    {dName}
                                    {dash.spec?.display?.description ? ` · ${dash.spec.display.description}` : ''}
                                  </Typography>
                                </TableCell>
                                <TableCell>
                                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                                    <Chip
                                      size="small"
                                      variant="outlined"
                                      label={`${panelCount} panel${panelCount === 1 ? '' : 's'}`}
                                      sx={{ height: 20, fontSize: 11 }}
                                    />
                                    {dsCount > 0 && (
                                      <Chip
                                        size="small"
                                        variant="outlined"
                                        label={`${dsCount} ds`}
                                        sx={{ height: 20, fontSize: 11 }}
                                      />
                                    )}
                                  </Stack>
                                </TableCell>
                                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                  <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                    {formatShortDate(dash.metadata.updatedAt ?? dash.metadata.createdAt)}
                                  </Typography>
                                </TableCell>
                                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                  <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                                    <Tooltip title="View dashboard">
                                      <IconButton size="small" onClick={() => openDashboardDetail(pName, dName, false)}>
                                        <EyeOutline fontSize="small" />
                                      </IconButton>
                                    </Tooltip>
                                    {canManageDashboards(pName) && (
                                      <>
                                        <Tooltip title="Edit dashboard">
                                          <IconButton size="small" color="primary" onClick={() => openDashboardDetail(pName, dName, true)}>
                                            <PencilOutline fontSize="small" />
                                          </IconButton>
                                        </Tooltip>
                                        <Tooltip title="Clone dashboard">
                                          <IconButton size="small" onClick={() => openCreateInProject(pName, 'clone', dName)}>
                                            <ContentCopy fontSize="small" />
                                          </IconButton>
                                        </Tooltip>
                                      </>
                                    )}
                                    <Tooltip title="Share / Embed iframe">
                                      <IconButton size="small" onClick={() => openShareModal(pName, dash)}>
                                        <ShareVariantOutline fontSize="small" />
                                      </IconButton>
                                    </Tooltip>
                                    <Tooltip title="Export JSON">
                                      <IconButton size="small" onClick={() => handleExportDashboardJson(dash)}>
                                        <DownloadOutline fontSize="small" />
                                      </IconButton>
                                    </Tooltip>
                                    {canManageDashboards(pName) && (
                                      <Tooltip title="Delete dashboard">
                                        <IconButton
                                          size="small"
                                          color="error"
                                          onClick={() => {
                                            setSelectedProject(pName);
                                            setSelectedDashboardName(dName);
                                            setDeleteDashOpen(true);
                                          }}
                                        >
                                          <DeleteOutline fontSize="small" />
                                        </IconButton>
                                      </Tooltip>
                                    )}
                                  </Stack>
                                </TableCell>
                              </TableRow>
                            );
                          };

                          if (projDashboards.length === 0 && folderGroups.length === 0) {
                            return (
                              <TableRow>
                                <TableCell />
                                <TableCell colSpan={4}>
                                  <Typography variant="caption" color="text.secondary" sx={{ pl: 2 }}>
                                    No dashboards in this project yet. Click + on the right to create or import one.
                                  </Typography>
                                </TableCell>
                              </TableRow>
                            );
                          }

                          return (
                            <>
                              {folderGroups.map(({ folder, dashboards: folderDashes }) => {
                                const fName = folder.metadata.name;
                                const fKey = `${pName}/${fName}`;
                                const fExpanded = Boolean(expandedFolders[fKey] ?? true);
                                return (
                                  <React.Fragment key={`folder:${fKey}`}>
                                    <TableRow
                                      hover
                                      onClick={() =>
                                        setExpandedFolders((prev) => ({ ...prev, [fKey]: !fExpanded }))
                                      }
                                      sx={{ cursor: 'pointer' }}
                                    >
                                      <TableCell />
                                      <TableCell sx={{ pl: 3 }}>
                                        <Stack direction="row" spacing={1} alignItems="center">
                                          <IconButton
                                            size="small"
                                            aria-label={fExpanded ? `Collapse folder ${fName}` : `Expand folder ${fName}`}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setExpandedFolders((prev) => ({ ...prev, [fKey]: !fExpanded }));
                                            }}
                                          >
                                            {fExpanded ? (
                                              <ChevronDown fontSize="small" />
                                            ) : (
                                              <ChevronRight fontSize="small" />
                                            )}
                                          </IconButton>
                                          {fExpanded ? (
                                            <FolderOpenOutline fontSize="small" color="action" />
                                          ) : (
                                            <FolderOutline fontSize="small" color="action" />
                                          )}
                                          <Typography variant="body2" fontWeight={600}>
                                            {folder.spec?.display?.name || fName}
                                          </Typography>
                                          <Chip
                                            size="small"
                                            label={fName}
                                            variant="outlined"
                                            sx={{ height: 18, fontSize: 10.5, fontFamily: 'monospace' }}
                                          />
                                        </Stack>
                                      </TableCell>
                                      <TableCell>
                                        <Chip
                                          size="small"
                                          variant="outlined"
                                          label={`${folderDashes.length} dashboard${folderDashes.length === 1 ? '' : 's'}`}
                                          sx={{ height: 20, fontSize: 11 }}
                                        />
                                      </TableCell>
                                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
                                          {formatShortDate(folder.metadata.updatedAt ?? folder.metadata.createdAt)}
                                        </Typography>
                                      </TableCell>
                                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }} onClick={(e) => e.stopPropagation()}>
                                        <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                                          {canManageDashboards(pName) && (
                                            <Tooltip title={`New dashboard in folder "${fName}"`}>
                                              <IconButton
                                                size="small"
                                                color="primary"
                                                onClick={() => openCreateInProject(pName, 'blank', '', fName)}
                                              >
                                                <Plus fontSize="small" />
                                              </IconButton>
                                            </Tooltip>
                                          )}
                                          {canManageFolders(pName) && (
                                            <Tooltip title={`Delete folder "${fName}"`}>
                                              <IconButton
                                                size="small"
                                                color="error"
                                                onClick={() => setDeleteFolderTarget({ project: pName, folder })}
                                              >
                                                <DeleteOutline fontSize="small" />
                                              </IconButton>
                                            </Tooltip>
                                          )}
                                        </Stack>
                                      </TableCell>
                                    </TableRow>
                                    {fExpanded &&
                                      (folderDashes.length === 0 ? (
                                        <TableRow>
                                          <TableCell />
                                          <TableCell colSpan={4}>
                                            <Typography variant="caption" color="text.secondary" sx={{ pl: 6 }}>
                                              Empty folder.
                                            </Typography>
                                          </TableCell>
                                        </TableRow>
                                      ) : (
                                        folderDashes.map((dash) => renderDashboardRow(dash, 7))
                                      ))}
                                  </React.Fragment>
                                );
                              })}
                              {unfoldered.map((dash) => renderDashboardRow(dash, 4))}
                            </>
                          );
                        })()}
                      </React.Fragment>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </TableContainer>

          <TablePagination
            component="div"
            count={filteredProjectRows.length}
            page={projectPage}
            onPageChange={(_, p) => setProjectPage(p)}
            rowsPerPage={projectsPerPage}
            onRowsPerPageChange={(e) => {
              setProjectsPerPage(parseInt(e.target.value, 10));
              setProjectPage(0);
            }}
            rowsPerPageOptions={[10, 25, 50]}
          />
        </Card>
      ) : (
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
              <Button
                variant="contained"
                startIcon={<FolderPlusOutline />}
                onClick={() => {
                  setProjError(null);
                  setCreateProjOpen(true);
                }}
              >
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
              <Button variant="contained" startIcon={<Plus />} onClick={openCreateDashboardModal}>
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
                              onClick={() => {
                                setStartInEditMode(false);
                                setViewMode('list');
                              }}
                            >
                              All Dashboards
                            </Button>
                          )}
                          <Typography variant="subtitle1" fontWeight={700} noWrap>
                            {selectedProject} / {getResourceDisplayName(displayedDashboard)}
                          </Typography>
                          {!isFullscreen && (
                            <Button
                              size="small"
                              variant="outlined"
                              startIcon={<ShareVariantOutline fontSize="small" />}
                              onClick={() => openShareModal(selectedProject, displayedDashboard)}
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
                    onSave={handleSaveDashboard}
                  />
          </ErrorBoundary>
        </Box>
      )}
        </>
      )}

      <DashboardDialogs
        createProjOpen={createProjOpen}
        onCloseCreateProj={() => setCreateProjOpen(false)}
        onCreateProject={handleCreateProject}
        projError={projError}
        projName={projName}
        onChangeProjName={setProjName}
        projDisplayName={projDisplayName}
        onChangeProjDisplayName={setProjDisplayName}
        projSaving={projSaving}
        deleteProjOpen={deleteProjOpen}
        onCloseDeleteProj={() => setDeleteProjOpen(false)}
        onDeleteProject={handleDeleteProject}
        selectedProject={selectedProject}
        createDashOpen={createDashOpen}
        onCloseCreateDash={() => setCreateDashOpen(false)}
        onCreateDashboard={handleCreateDashboard}
        createMode={createMode}
        onChangeCreateMode={setCreateMode}
        dashError={dashError}
        onClearDashError={() => setDashError(null)}
        dashName={dashName}
        onChangeDashName={setDashName}
        dashDisplayName={dashDisplayName}
        onChangeDashDisplayName={setDashDisplayName}
        projects={projects ?? []}
        cloneSourceProject={cloneSourceProject}
        onChangeCloneSourceProject={setCloneSourceProject}
        cloneSourceDashboard={cloneSourceDashboard}
        onChangeCloneSourceDashboard={setCloneSourceDashboard}
        cloneProjectDashboards={cloneProjectDashboards}
        detectedImportFormat={detectedImportFormat}
        onImportFile={handleImportFile}
        migratingGrafana={migratingGrafana}
        onPreviewMigrateGrafana={() => void handlePreviewMigrateGrafana()}
        importJsonText={importJsonText}
        onChangeImportJsonText={setImportJsonText}
        useDefaultDatasource={useDefaultDatasource}
        onChangeUseDefaultDatasource={setUseDefaultDatasource}
        dashSaving={dashSaving}
        deleteDashOpen={deleteDashOpen}
        onCloseDeleteDash={() => setDeleteDashOpen(false)}
        onDeleteDashboard={handleDeleteDashboard}
        selectedDashboardName={selectedDashboardName}
        projectFolders={allFoldersByProject[selectedProject] ?? []}
        selectedFolder={selectedFolder}
        onChangeSelectedFolder={canManageFolders(selectedProject) ? setSelectedFolder : undefined}
        createFolderOpen={createFolderOpen}
        onCloseCreateFolder={() => setCreateFolderOpen(false)}
        onCreateFolder={handleCreateFolder}
        folderError={folderError}
        folderName={folderName}
        onChangeFolderName={setFolderName}
        folderDisplayName={folderDisplayName}
        onChangeFolderDisplayName={setFolderDisplayName}
        folderSaving={folderSaving}
        deleteFolderTarget={deleteFolderTarget}
        onCloseDeleteFolder={() => setDeleteFolderTarget(null)}
        onDeleteFolder={handleDeleteFolder}
        shareTarget={shareTarget}
        onCloseShare={() => {
          setShareTarget(null);
          setCreatedShareToken(null);
        }}
        shareScope={shareScope}
        onChangeShareScope={setShareScope}
        sharePanelKey={sharePanelKey}
        onChangeSharePanelKey={setSharePanelKey}
        shareVisibility={shareVisibility}
        onChangeShareVisibility={setShareVisibility}
        shareBare={shareBare}
        onChangeShareBare={setShareBare}
        shareCopied={shareCopied}
        onSetShareCopied={setShareCopied}
        isSiteAdmin={isSiteAdmin}
        workspaceIsolationEnabled={workspaceIsolationEnabled}
        availableNamespaces={availableNamespaces}
        shareNamespaceScope={shareNamespaceScope}
        onChangeShareNamespaceScope={setShareNamespaceScope}
        activePublicShare={activePublicShare}
        createdShareToken={
          activePublicShare && createdShareToken?.id === activePublicShare.id ? createdShareToken.token : null
        }
        shareSaving={shareSaving}
        shareError={shareError}
        onPublishPublicShare={() => void handlePublishPublicShare()}
        onRevokePublicShare={() => void handleRevokePublicShare()}
      />
    </Stack>
  );
}
