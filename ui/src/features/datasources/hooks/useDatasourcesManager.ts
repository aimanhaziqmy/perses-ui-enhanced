import type { DatasourceResource, GlobalDatasourceResource, ProjectResource } from '@perses-dev/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { DatasourceProbeResult } from '@/lib/api/datasources';
import {
  createGlobalDatasource,
  createProjectDatasource,
  datasourceTargetKey,
  deleteGlobalDatasource,
  deleteProjectDatasource,
  fetchGlobalDatasources,
  fetchProjectDatasources,
  probeDatasource,
  updateGlobalDatasource,
  updateProjectDatasource,
} from '@/lib/api/datasources';
import { getResourceDisplayName } from '@/lib/api/http';
import type { DatasourceFormState, UnifiedDatasourceItem } from '../DatasourceDialogs';
import { extractPluginInfo } from '../DatasourcesTabCard';

const DEFAULT_FORM_STATE: DatasourceFormState = {
  mode: 'create',
  scope: 'global',
  project: '',
  name: '',
  displayName: '',
  description: '',
  pluginKind: 'PrometheusDatasource',
  accessMode: 'proxy',
  url: '',
  secretName: '',
  isDefault: true,
};

function buildDatasourceSpec(form: DatasourceFormState): GlobalDatasourceResource['spec'] {
  const trimmedUrl = form.url.trim();
  const pluginSpec: Record<string, unknown> =
    form.accessMode === 'direct'
      ? { directUrl: trimmedUrl }
      : {
          proxy: {
            kind: 'HTTPProxy',
            spec: {
              url: trimmedUrl,
              ...(form.secretName.trim() ? { secret: form.secretName.trim() } : {}),
            },
          },
        };

  return {
    default: form.isDefault,
    display: {
      name: form.displayName.trim() || form.name.trim(),
      ...(form.description.trim() ? { description: form.description.trim() } : {}),
    },
    plugin: {
      kind: form.pluginKind,
      spec: pluginSpec,
    },
  };
}

export function useDatasourcesManager({
  projects,
  projectNamesKey,
  defaultTab,
  canManage,
  canManageGlobalDatasources,
  setActionFeedback,
}: {
  projects: ProjectResource[];
  projectNamesKey: string;
  defaultTab: 'datasources' | 'secrets' | 'variables';
  canManage: (project?: string) => boolean;
  canManageGlobalDatasources: boolean;
  setActionFeedback: (feedback: { kind: 'success' | 'error'; text: string } | null) => void;
}) {
  const queryClient = useQueryClient();

  const {
    data: globalDatasources = [],
    isLoading: loadingGlobals,
    error: globalsError,
    refetch: refetchGlobals,
  } = useQuery<GlobalDatasourceResource[], Error>({
    queryKey: ['perses', 'globaldatasources'],
    queryFn: fetchGlobalDatasources,
  });

  const {
    data: projectDatasourcesList = [],
    isInitialLoading: loadingProjectDs,
    refetch: refetchProjectDs,
  } = useQuery<Array<{ project: string; items: DatasourceResource[] }>, Error>({
    queryKey: ['perses', 'all-project-datasources', projectNamesKey],
    queryFn: async () => {
      return Promise.all(
        projects.map(async (p) => {
          try {
            const items = await fetchProjectDatasources(p.metadata.name);
            return { project: p.metadata.name, items };
          } catch {
            return { project: p.metadata.name, items: [] };
          }
        }),
      );
    },
    enabled: projects.length > 0,
  });

  const allItems = useMemo<UnifiedDatasourceItem[]>(() => {
    const list: UnifiedDatasourceItem[] = [];
    for (const ds of globalDatasources) {
      list.push({
        scope: 'global',
        key: datasourceTargetKey({ scope: 'global', name: ds.metadata.name }),
        resource: ds,
      });
    }
    for (const group of projectDatasourcesList) {
      for (const ds of group.items) {
        list.push({
          scope: 'project',
          project: group.project,
          key: datasourceTargetKey({ scope: 'project', project: group.project, name: ds.metadata.name }),
          resource: ds,
        });
      }
    }
    return list;
  }, [globalDatasources, projectDatasourcesList]);

  const [scopeFilter, setScopeFilter] = useState<string>('ALL');
  const [searchText, setSearchText] = useState<string>('');
  const [probing, setProbing] = useState(false);
  const [probes, setProbes] = useState<Record<string, DatasourceProbeResult>>({});
  const [inspectedProbe, setInspectedProbe] = useState<DatasourceProbeResult | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<DatasourceFormState>(DEFAULT_FORM_STATE);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UnifiedDatasourceItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  useEffect(() => {
    setPage(0);
  }, [defaultTab]);

  const runProbes = useCallback(async (items: UnifiedDatasourceItem[]) => {
    setProbing(true);
    try {
      const results = await Promise.all(items.map((item) => probeDatasource(item.resource)));
      const map: Record<string, DatasourceProbeResult> = {};
      for (const r of results) {
        map[r.key] = r;
      }
      setProbes(map);
    } finally {
      setProbing(false);
    }
  }, []);

  useEffect(() => {
    if (allItems.length > 0) {
      void runProbes(allItems);
    } else {
      setProbes({});
    }
  }, [allItems, runProbes]);

  const invalidateDatasources = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['perses', 'globaldatasources'] }),
      queryClient.invalidateQueries({ queryKey: ['perses', 'all-project-datasources'] }),
      queryClient.invalidateQueries({ queryKey: ['perses', 'datasources'] }),
      queryClient.invalidateQueries({ queryKey: ['perses', 'all-datasource-targets'] }),
    ]);
  };

  const openCreateModal = () => {
    const firstWritableProject = projects.find((p) => canManage(p.metadata.name))?.metadata.name ?? '';
    setFormError(null);
    setForm({
      ...DEFAULT_FORM_STATE,
      scope: canManageGlobalDatasources ? 'global' : 'project',
      project: firstWritableProject,
    });
    setFormOpen(true);
  };

  const openEditModal = (item: UnifiedDatasourceItem) => {
    const ds = item.resource;
    const { accessMode, url, secretName } = extractPluginInfo(ds);
    setFormError(null);
    setForm({
      mode: 'edit',
      scope: item.scope,
      project: item.scope === 'project' ? item.project : projects[0]?.metadata.name ?? '',
      name: ds.metadata.name,
      displayName: ds.spec.display?.name ?? '',
      description: ds.spec.display?.description ?? '',
      pluginKind: ds.spec.plugin.kind,
      accessMode,
      url,
      secretName,
      isDefault: Boolean(ds.spec.default),
    });
    setFormOpen(true);
  };

  const handleSaveDatasource = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setFormError('Datasource name is required.');
      return;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(trimmedName)) {
      setFormError('Datasource name can only contain letters, numbers, ".", "_", and "-".');
      return;
    }
    if (!form.url.trim()) {
      setFormError('Endpoint URL is required (e.g. http://victoria-metrics:8428).');
      return;
    }
    if (form.scope === 'project' && !form.project) {
      setFormError('Select a target project for a project-scoped datasource.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setActionFeedback(null);

    try {
      const spec = buildDatasourceSpec(form);
      if (form.scope === 'global') {
        const resource: GlobalDatasourceResource = {
          kind: 'GlobalDatasource',
          metadata: { name: trimmedName },
          spec,
        };
        if (form.mode === 'create') {
          await createGlobalDatasource(resource);
        } else {
          await updateGlobalDatasource(resource);
        }
      } else {
        const resource: DatasourceResource = {
          kind: 'Datasource',
          metadata: { name: trimmedName, project: form.project },
          spec,
        };
        if (form.mode === 'create') {
          await createProjectDatasource(form.project, resource);
        } else {
          await updateProjectDatasource(form.project, resource);
        }
      }

      await invalidateDatasources();
      setFormOpen(false);
      setActionFeedback({
        kind: 'success',
        text: `${form.mode === 'create' ? 'Created' : 'Updated'} ${
          form.scope === 'global' ? 'GlobalDatasource' : `Project Datasource (${form.project})`
        } "${trimmedName}".`,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setActionFeedback(null);
    try {
      const name = deleteTarget.resource.metadata.name;
      if (deleteTarget.scope === 'global') {
        await deleteGlobalDatasource(name);
      } else {
        await deleteProjectDatasource(deleteTarget.project, name);
      }
      await invalidateDatasources();
      setActionFeedback({ kind: 'success', text: `Deleted datasource "${name}".` });
      setDeleteTarget(null);
    } catch (err) {
      setActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleTestConnectivity = async () => {
    await Promise.all([refetchGlobals(), refetchProjectDs()]);
    await runProbes(allItems);
  };

  const filtered = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return allItems.filter((item) => {
      if (scopeFilter === 'global' && item.scope !== 'global') return false;
      if (scopeFilter.startsWith('project:')) {
        const proj = scopeFilter.slice('project:'.length);
        if (item.scope !== 'project' || item.project !== proj) return false;
      }
      if (!q) return true;
      const ds = item.resource;
      const scopeLabel = item.scope === 'global' ? 'global' : `project ${item.project}`;
      return `${ds.metadata.name} ${getResourceDisplayName(ds)} ${ds.spec.plugin.kind} ${scopeLabel}`
        .toLowerCase()
        .includes(q);
    });
  }, [allItems, scopeFilter, searchText]);

  const paged = useMemo(() => {
    const start = page * rowsPerPage;
    return filtered.slice(start, start + rowsPerPage);
  }, [filtered, page, rowsPerPage]);

  return {
    globalDatasources,
    loadingGlobals,
    globalsError,
    loadingProjectDs,
    allItems,
    scopeFilter,
    setScopeFilter,
    searchText,
    setSearchText,
    probing,
    probes,
    inspectedProbe,
    setInspectedProbe,
    formOpen,
    setFormOpen,
    form,
    setForm,
    submitting,
    formError,
    deleteTarget,
    setDeleteTarget,
    deleting,
    page,
    setPage,
    rowsPerPage,
    setRowsPerPage,
    filtered,
    paged,
    openCreateModal,
    openEditModal,
    handleSaveDatasource,
    handleDeleteConfirm,
    handleTestConnectivity,
  };
}
