import type { DashboardResource, FolderResource } from '@perses-dev/client';
import { getResourceDisplayName } from '@perses-dev/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type React from 'react';
import { useMemo, useState } from 'react';

import { collectFolderDashboardNames, removeDashboardFromFolderItems, updateFolder } from '@/lib/api/folders';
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
} from '../api/dashboards';
import { useProjectFolderMutations } from './useProjectFolderMutations';

export function useDashboardMutations({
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
}: {
  selectedProject: string;
  setSelectedProject: (project: string) => void;
  selectedDashboardName: string;
  setSelectedDashboardName: (name: string) => void;
  setViewMode: (mode: 'list' | 'detail') => void;
  setStartInEditMode: (edit: boolean) => void;
  setExpandedProjects: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setExpandedFolders: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  allFoldersByProject: Record<string, FolderResource[]>;
  setFeedback: (fb: { kind: 'success' | 'warning' | 'error'; text: string } | null) => void;
}) {
  const queryClient = useQueryClient();

  const pf = useProjectFolderMutations({
    selectedProject,
    setSelectedProject,
    setSelectedDashboardName,
    setViewMode,
    setExpandedProjects,
    setExpandedFolders,
    allFoldersByProject,
    setFeedback,
  });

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

  const { data: cloneProjectDashboards = [] } = useQuery<DashboardResource[], Error>({
    queryKey: ['perses', 'dashboards', cloneSourceProject],
    queryFn: () => fetchDashboards(cloneSourceProject),
    enabled: createDashOpen && createMode === 'clone' && Boolean(cloneSourceProject),
  });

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
      queryClient.setQueryData(['perses', 'dashboard', selectedProject, saved.metadata.name], saved);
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

  const openCreateDashboardModal = () => {
    setDashError(null);
    setCreateMode('blank');
    setDashName('');
    setDashDisplayName('');
    pf.setSelectedFolder('');
    setCloneSourceProject(selectedProject);
    setCloneSourceDashboard(selectedDashboardName);
    setImportJsonText('');
    setCreateDashOpen(true);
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
    pf.setSelectedFolder(folder);
    setCloneSourceProject(projectName);
    setCloneSourceDashboard(sourceDashName);
    setImportJsonText('');
    setCreateDashOpen(true);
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
      const fallbackSlugSource = String(rawMeta.name || unwrappedGrafana.uid || unwrappedGrafana.title || '')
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
        const folderAttachError = await pf.attachDashboardToSelectedFolder(selectedProject, created.metadata.name);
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
                  text: `Created dashboard "${getResourceDisplayName(created)}", but could not attach to folder "${pf.selectedFolder}": ${folderAttachError}`,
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
      const folderAttachError = await pf.attachDashboardToSelectedFolder(selectedProject, created.metadata.name);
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
              text: `Created dashboard "${getResourceDisplayName(created)}", but could not attach to folder "${pf.selectedFolder}": ${folderAttachError}`,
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

  return {
    ...pf,
    createDashOpen,
    setCreateDashOpen,
    createMode,
    setCreateMode,
    dashName,
    setDashName,
    dashDisplayName,
    setDashDisplayName,
    cloneSourceProject,
    setCloneSourceProject,
    cloneSourceDashboard,
    setCloneSourceDashboard,
    cloneProjectDashboards,
    importJsonText,
    setImportJsonText,
    useDefaultDatasource,
    setUseDefaultDatasource,
    migratingGrafana,
    dashError,
    setDashError,
    dashSaving,
    deleteDashOpen,
    setDeleteDashOpen,
    detectedImportFormat,
    handleSaveDashboard,
    openCreateDashboardModal,
    openCreateInProject,
    handleExportDashboardJson,
    handleImportFile,
    handlePreviewMigrateGrafana,
    handleCreateDashboard,
    handleDeleteDashboard,
  };
}
