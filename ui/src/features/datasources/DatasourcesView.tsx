import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  FormControl,
  FormControlLabel,
  IconButton,
  MenuItem,
  Select,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type {
  DatasourceResource,
  GlobalDatasourceResource,
  GlobalSecretResource,
  GlobalVariableResource,
  ProjectResource,
  SecretResource,
  VariableResource,
} from '@perses-dev/client';
import { getResourceDisplayName } from '@perses-dev/components';
import AlertCircle from 'mdi-material-ui/AlertCircle';
import CheckCircle from 'mdi-material-ui/CheckCircle';
import DeleteOutline from 'mdi-material-ui/DeleteOutline';
import KeyOutline from 'mdi-material-ui/KeyOutline';
import LockOutline from 'mdi-material-ui/LockOutline';
import PencilOutline from 'mdi-material-ui/PencilOutline';
import Plus from 'mdi-material-ui/Plus';
import Refresh from 'mdi-material-ui/Refresh';
import ShieldCheck from 'mdi-material-ui/ShieldCheck';
import Variable from 'mdi-material-ui/Variable';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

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
import { ForbiddenError } from '@/lib/api/http';
import { fetchProjects } from '@/lib/api/projects';
import { queryKeys } from '@/lib/api/queryKeys';
import {
  EMPTY_SECRET_FORM_INPUT,
  buildSecretSpec,
  createGlobalSecret,
  createProjectSecret,
  deleteGlobalSecret,
  deleteProjectSecret,
  fetchGlobalSecrets,
  fetchProjectSecrets,
  secretSpecToFormInput,
  updateGlobalSecret,
  updateProjectSecret,
} from '@/lib/api/secrets';
import {
  EMPTY_VARIABLE_FORM_INPUT,
  buildVariableResource,
  createGlobalVariable,
  createProjectVariable,
  deleteGlobalVariable,
  deleteProjectVariable,
  fetchGlobalVariables,
  fetchProjectVariables,
  filterVisibleVariables,
  isSystemGlobalVariable,
  updateGlobalVariable,
  updateProjectVariable,
  variableDefinitionToFormInput,
} from '@/lib/api/variables';
import {
  describeActiveNamespaceScope,
  getEnforcedNamespaces,
  subscribeEnforcedNamespaces,
} from '@/lib/api/workspace';
import { JaegerBrandIcon, PrometheusBrandIcon, VictoriaLogsBrandIcon } from '@/components/ui/BrandIcons';
import {
  type AvailableSecretOption,
  DatasourceDialogs,
  type DatasourceFormState,
  type UnifiedDatasourceItem,
} from './DatasourceDialogs';
import { SecretDialogs, type SecretFormState, type UnifiedSecretItem } from './SecretDialogs';
import { type UnifiedVariableItem, VariableDialogs, type VariableFormState } from './VariableDialogs';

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

function extractPluginInfo(ds: GlobalDatasourceResource | DatasourceResource): {
  accessMode: 'proxy' | 'direct';
  url: string;
  secretName: string;
} {
  const spec = ds.spec.plugin.spec as {
    directUrl?: string;
    proxy?: { spec?: { url?: string; secret?: string } };
  };
  if (spec?.directUrl) {
    return { accessMode: 'direct', url: spec.directUrl, secretName: '' };
  }
  return {
    accessMode: 'proxy',
    url: spec?.proxy?.spec?.url ?? '',
    secretName: spec?.proxy?.spec?.secret ?? '',
  };
}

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

const DEFAULT_SECRET_FORM_STATE: SecretFormState = {
  mode: 'create',
  scope: 'global',
  project: '',
  name: '',
  ...EMPTY_SECRET_FORM_INPUT,
};

const DEFAULT_VARIABLE_FORM_STATE: VariableFormState = {
  mode: 'create',
  scope: 'global',
  project: '',
  ...EMPTY_VARIABLE_FORM_INPUT,
};

export function DatasourcesView({
  canManage = () => true,
  canManageGlobalDatasources = true,
  canManageSecrets = () => true,
  canManageGlobalSecrets = true,
  canManageVariables = () => true,
  canManageGlobalVariables = true,
  isSiteAdmin = false,
}: {
  canManage?: (project?: string) => boolean;
  canManageGlobalDatasources?: boolean;
  canManageSecrets?: (project?: string) => boolean;
  canManageGlobalSecrets?: boolean;
  canManageVariables?: (project?: string) => boolean;
  canManageGlobalVariables?: boolean;
  isSiteAdmin?: boolean;
} = {}) {
  const canCreateAny = canManage();
  const canCreateAnySecret = canManageSecrets();
  const canCreateAnyVariable = canManageVariables();
  const muiTheme = useTheme();
  const queryClient = useQueryClient();
  const enforcedNamespaces = useSyncExternalStore(subscribeEnforcedNamespaces, getEnforcedNamespaces);
  const activeScope = useMemo(() => describeActiveNamespaceScope(enforcedNamespaces), [enforcedNamespaces]);

  const [activeTab, setActiveTab] = useState<'datasources' | 'secrets' | 'variables'>('datasources');

  const {
    data: projects = [],
    error: projectsError,
  } = useQuery<ProjectResource[], Error>({
    queryKey: ['perses', 'projects'],
    queryFn: fetchProjects,
  });

  const projectNamesKey = projects.map((p) => p.metadata.name).join(',');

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

  // Secrets queries
  const {
    data: globalSecrets = [],
    isLoading: loadingGlobalSecrets,
    error: globalSecretsError,
  } = useQuery<GlobalSecretResource[], Error>({
    queryKey: queryKeys.globalSecrets,
    queryFn: async () => {
      try {
        return await fetchGlobalSecrets();
      } catch (err) {
        if (err instanceof ForbiddenError) return [];
        throw err;
      }
    },
  });

  const {
    data: projectSecretsList = [],
    isInitialLoading: loadingProjectSecrets,
  } = useQuery<Array<{ project: string; items: SecretResource[] }>, Error>({
    queryKey: queryKeys.allProjectSecrets(projectNamesKey),
    queryFn: async () => {
      return Promise.all(
        projects.map(async (p) => {
          try {
            const items = await fetchProjectSecrets(p.metadata.name);
            return { project: p.metadata.name, items };
          } catch {
            return { project: p.metadata.name, items: [] };
          }
        }),
      );
    },
    enabled: projects.length > 0,
  });

  // Variables queries
  const {
    data: globalVariables = [],
    isLoading: loadingGlobalVariables,
    error: globalVariablesError,
  } = useQuery<GlobalVariableResource[], Error>({
    queryKey: queryKeys.globalVariables,
    queryFn: async () => {
      try {
        return await fetchGlobalVariables();
      } catch (err) {
        if (err instanceof ForbiddenError) return [];
        throw err;
      }
    },
  });

  const {
    data: projectVariablesList = [],
    isInitialLoading: loadingProjectVariables,
  } = useQuery<Array<{ project: string; items: VariableResource[] }>, Error>({
    queryKey: queryKeys.allProjectVariables(projectNamesKey),
    queryFn: async () => {
      return Promise.all(
        projects.map(async (p) => {
          try {
            const items = await fetchProjectVariables(p.metadata.name);
            return { project: p.metadata.name, items };
          } catch {
            return { project: p.metadata.name, items: [] };
          }
        }),
      );
    },
    enabled: projects.length > 0 && activeTab === 'variables',
  });

  const allSecrets = useMemo<UnifiedSecretItem[]>(() => {
    const list: UnifiedSecretItem[] = [];
    for (const s of globalSecrets) {
      list.push({ scope: 'global', key: `global:${s.metadata.name}`, resource: s });
    }
    for (const group of projectSecretsList) {
      for (const s of group.items) {
        list.push({
          scope: 'project',
          project: group.project,
          key: `project:${group.project}:${s.metadata.name}`,
          resource: s,
        });
      }
    }
    return list;
  }, [globalSecrets, projectSecretsList]);

  const availableSecretOptions = useMemo<AvailableSecretOption[]>(() => {
    return allSecrets.map((s) => ({
      scope: s.scope,
      project: s.scope === 'project' ? s.project : undefined,
      name: s.resource.metadata.name,
    }));
  }, [allSecrets]);

  const allVariables = useMemo<UnifiedVariableItem[]>(() => {
    const list: UnifiedVariableItem[] = [];
    for (const v of globalVariables) {
      list.push({ scope: 'global', key: `global:${v.metadata.name}`, resource: v });
    }
    for (const group of projectVariablesList) {
      for (const v of group.items) {
        list.push({
          scope: 'project',
          project: group.project,
          key: `project:${group.project}:${v.metadata.name}`,
          resource: v,
        });
      }
    }
    return list;
  }, [globalVariables, projectVariablesList]);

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
  const [actionFeedback, setActionFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UnifiedDatasourceItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  // Secrets state
  const [secretScopeFilter, setSecretScopeFilter] = useState<string>('ALL');
  const [secretSearch, setSecretSearch] = useState<string>('');
  const [secretFormOpen, setSecretFormOpen] = useState(false);
  const [secretForm, setSecretForm] = useState<SecretFormState>(DEFAULT_SECRET_FORM_STATE);
  const [secretFormError, setSecretFormError] = useState<string | null>(null);
  const [secretSubmitting, setSecretSubmitting] = useState(false);
  const [deleteSecretTarget, setDeleteSecretTarget] = useState<UnifiedSecretItem | null>(null);
  const [secretDeleting, setSecretDeleting] = useState(false);

  // Variables state
  const [varScopeFilter, setVarScopeFilter] = useState<string>('ALL');
  const [varSearch, setVarSearch] = useState<string>('');
  const [showSystemVariables, setShowSystemVariables] = useState<boolean>(false);
  const [varFormOpen, setVarFormOpen] = useState(false);
  const [varForm, setVarForm] = useState<VariableFormState>(DEFAULT_VARIABLE_FORM_STATE);
  const [varFormError, setVarFormError] = useState<string | null>(null);
  const [varSubmitting, setVarSubmitting] = useState(false);
  const [deleteVarTarget, setDeleteVarTarget] = useState<UnifiedVariableItem | null>(null);
  const [varDeleting, setVarDeleting] = useState(false);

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

  const invalidateSecrets = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.globalSecrets }),
      queryClient.invalidateQueries({ queryKey: ['perses', 'all-project-secrets'] }),
      queryClient.invalidateQueries({ queryKey: ['perses', 'secrets'] }),
    ]);
  };

  const invalidateVariables = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.globalVariables }),
      queryClient.invalidateQueries({ queryKey: ['perses', 'all-project-variables'] }),
      queryClient.invalidateQueries({ queryKey: ['perses', 'variables'] }),
    ]);
  };

  const openCreateSecretModal = () => {
    const firstWritableProject = projects.find((p) => canManageSecrets(p.metadata.name))?.metadata.name ?? '';
    setSecretFormError(null);
    setSecretForm({
      ...DEFAULT_SECRET_FORM_STATE,
      scope: canManageGlobalSecrets ? 'global' : 'project',
      project: firstWritableProject,
    });
    setSecretFormOpen(true);
  };

  const openEditSecretModal = (item: UnifiedSecretItem) => {
    setSecretFormError(null);
    setSecretForm({
      mode: 'edit',
      scope: item.scope,
      project: item.scope === 'project' ? item.project : projects[0]?.metadata.name ?? '',
      name: item.resource.metadata.name,
      ...secretSpecToFormInput(item.resource.spec),
    });
    setSecretFormOpen(true);
  };

  const handleSaveSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = secretForm.name.trim();
    if (!trimmedName) {
      setSecretFormError('Secret name is required.');
      return;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(trimmedName)) {
      setSecretFormError('Secret name can only contain letters, numbers, ".", "_", and "-".');
      return;
    }
    if (secretForm.scope === 'project' && !secretForm.project) {
      setSecretFormError('Select a target project for a project-scoped secret.');
      return;
    }

    setSecretSubmitting(true);
    setSecretFormError(null);
    setActionFeedback(null);

    try {
      const spec = buildSecretSpec(secretForm);
      if (secretForm.scope === 'global') {
        const resource: GlobalSecretResource = {
          kind: 'GlobalSecret',
          metadata: { name: trimmedName },
          spec,
        };
        if (secretForm.mode === 'create') {
          await createGlobalSecret(resource);
        } else {
          await updateGlobalSecret(resource);
        }
      } else {
        const resource: SecretResource = {
          kind: 'Secret',
          metadata: { name: trimmedName, project: secretForm.project },
          spec,
        };
        if (secretForm.mode === 'create') {
          await createProjectSecret(secretForm.project, resource);
        } else {
          await updateProjectSecret(secretForm.project, resource);
        }
      }
      await invalidateSecrets();
      setSecretFormOpen(false);
      setActionFeedback({
        kind: 'success',
        text: `${secretForm.mode === 'create' ? 'Created' : 'Updated'} ${
          secretForm.scope === 'global' ? 'GlobalSecret' : `Project Secret (${secretForm.project})`
        } "${trimmedName}".`,
      });
    } catch (err) {
      setSecretFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSecretSubmitting(false);
    }
  };

  const handleDeleteSecretConfirm = async () => {
    if (!deleteSecretTarget) return;
    setSecretDeleting(true);
    setActionFeedback(null);
    try {
      const name = deleteSecretTarget.resource.metadata.name;
      if (deleteSecretTarget.scope === 'global') {
        await deleteGlobalSecret(name);
      } else {
        await deleteProjectSecret(deleteSecretTarget.project, name);
      }
      await invalidateSecrets();
      setActionFeedback({ kind: 'success', text: `Deleted secret "${name}".` });
      setDeleteSecretTarget(null);
    } catch (err) {
      setActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
      setDeleteSecretTarget(null);
    } finally {
      setSecretDeleting(false);
    }
  };

  const openCreateVariableModal = () => {
    const firstWritableProject = projects.find((p) => canManageVariables(p.metadata.name))?.metadata.name ?? '';
    setVarFormError(null);
    setVarForm({
      ...DEFAULT_VARIABLE_FORM_STATE,
      scope: canManageGlobalVariables ? 'global' : 'project',
      project: firstWritableProject,
    });
    setVarFormOpen(true);
  };

  const openEditVariableModal = (item: UnifiedVariableItem) => {
    setVarFormError(null);
    setVarForm({
      mode: 'edit',
      scope: item.scope,
      project: item.scope === 'project' ? item.project : projects[0]?.metadata.name ?? '',
      ...variableDefinitionToFormInput(item.resource.metadata.name, item.resource.spec),
    });
    setVarFormOpen(true);
  };

  const handleSaveVariable = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = varForm.name.trim();
    if (!trimmedName) {
      setVarFormError('Variable name is required.');
      return;
    }
    if (!/^[a-zA-Z0-9._-]+$/.test(trimmedName)) {
      setVarFormError('Variable name can only contain letters, numbers, ".", "_", and "-".');
      return;
    }
    if (varForm.scope === 'project' && !varForm.project) {
      setVarFormError('Select a target project for a project-scoped variable.');
      return;
    }

    setVarSubmitting(true);
    setVarFormError(null);
    setActionFeedback(null);

    try {
      if (varForm.scope === 'global') {
        const resource = buildVariableResource('global', undefined, varForm);
        if (varForm.mode === 'create') {
          await createGlobalVariable(resource);
        } else {
          await updateGlobalVariable(resource);
        }
      } else {
        const resource = buildVariableResource('project', varForm.project, varForm);
        if (varForm.mode === 'create') {
          await createProjectVariable(varForm.project, resource);
        } else {
          await updateProjectVariable(varForm.project, resource);
        }
      }
      await invalidateVariables();
      setVarFormOpen(false);
      setActionFeedback({
        kind: 'success',
        text: `${varForm.mode === 'create' ? 'Created' : 'Updated'} ${
          varForm.scope === 'global' ? 'GlobalVariable' : `Project Variable (${varForm.project})`
        } "${trimmedName}".`,
      });
    } catch (err) {
      setVarFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setVarSubmitting(false);
    }
  };

  const handleDeleteVariableConfirm = async () => {
    if (!deleteVarTarget) return;
    setVarDeleting(true);
    setActionFeedback(null);
    try {
      const name = deleteVarTarget.resource.metadata.name;
      if (deleteVarTarget.scope === 'global') {
        await deleteGlobalVariable(name);
      } else {
        await deleteProjectVariable(deleteVarTarget.project, name);
      }
      await invalidateVariables();
      setActionFeedback({ kind: 'success', text: `Deleted variable "${name}".` });
      setDeleteVarTarget(null);
    } catch (err) {
      setActionFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
      setDeleteVarTarget(null);
    } finally {
      setVarDeleting(false);
    }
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

  const filteredSecrets = useMemo(() => {
    const q = secretSearch.trim().toLowerCase();
    return allSecrets.filter((item) => {
      if (secretScopeFilter === 'global' && item.scope !== 'global') return false;
      if (secretScopeFilter.startsWith('project:')) {
        const proj = secretScopeFilter.slice('project:'.length);
        if (item.scope !== 'project' || item.project !== proj) return false;
      }
      if (!q) return true;
      const scopeLabel = item.scope === 'global' ? 'global' : `project ${item.project}`;
      return `${item.resource.metadata.name} ${scopeLabel}`.toLowerCase().includes(q);
    });
  }, [allSecrets, secretScopeFilter, secretSearch]);

  const visibleVariables = useMemo(
    () => filterVisibleVariables(allVariables, { showSystemVariables, isSiteAdmin }),
    [allVariables, showSystemVariables, isSiteAdmin],
  );

  const filteredVariables = useMemo(() => {
    const q = varSearch.trim().toLowerCase();
    return visibleVariables.filter((item) => {
      if (varScopeFilter === 'global' && item.scope !== 'global') return false;
      if (varScopeFilter.startsWith('project:')) {
        const proj = varScopeFilter.slice('project:'.length);
        if (item.scope !== 'project' || item.project !== proj) return false;
      }
      if (!q) return true;
      const v = item.resource;
      const scopeLabel = item.scope === 'global' ? 'global' : `project ${item.project}`;
      const displayName = v.spec.spec.display?.name ?? '';
      return `${v.metadata.name} ${displayName} ${v.spec.kind} ${scopeLabel}`.toLowerCase().includes(q);
    });
  }, [visibleVariables, varScopeFilter, varSearch]);

  if (loadingGlobals || loadingProjectDs) {
    return (
      <Stack alignItems="center" justifyContent="center" sx={{ py: 8 }}>
        <CircularProgress />
      </Stack>
    );
  }

  return (
    <Stack spacing={1.5}>
      {globalsError && (
        <Alert severity={globalsError instanceof ForbiddenError ? 'warning' : 'error'}>
          {globalsError instanceof ForbiddenError
            ? globalsError.message
            : `Failed to fetch GlobalDatasources: ${globalsError.message}`}
        </Alert>
      )}
      {globalSecretsError && activeTab === 'secrets' && (
        <Alert severity="error">Failed to fetch GlobalSecrets: {globalSecretsError.message}</Alert>
      )}
      {globalVariablesError && activeTab === 'variables' && (
        <Alert severity="error">Failed to fetch GlobalVariables: {globalVariablesError.message}</Alert>
      )}
      {projectsError && (
        <Alert severity={projectsError instanceof ForbiddenError ? 'warning' : 'error'}>
          {projectsError instanceof ForbiddenError
            ? projectsError.message
            : `Failed to fetch Projects: ${projectsError.message}`}
        </Alert>
      )}
      {actionFeedback && (
        <Alert severity={actionFeedback.kind} onClose={() => setActionFeedback(null)}>
          {actionFeedback.text}
        </Alert>
      )}

      <Box sx={{ borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}` }}>
        <Tabs
          value={activeTab}
          onChange={(_, v: 'datasources' | 'secrets' | 'variables') => setActiveTab(v)}
        >
          <Tab value="datasources" label={`Data Sources (${allItems.length})`} />
          <Tab
            value="secrets"
            icon={<KeyOutline fontSize="small" />}
            iconPosition="start"
            label={`Secrets (${allSecrets.length})`}
          />
          <Tab
            value="variables"
            icon={<Variable fontSize="small" />}
            iconPosition="start"
            label={`Variables (${visibleVariables.length})`}
          />
        </Tabs>
      </Box>

      {activeTab === 'datasources' && (
      <Card>
        <Box
          sx={{
            p: 1.75,
            borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
            display: 'flex',
            flexWrap: 'wrap',
            gap: 1.5,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
            <TextField
              size="small"
              placeholder="Search name, plugin, or scope..."
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                setPage(0);
              }}
              sx={{ width: { xs: '100%', sm: 270 }, '& .MuiInputBase-input': { fontSize: 13, py: 0.75 } }}
            />

            <FormControl size="small" sx={{ minWidth: 180 }}>
              <Select
                value={scopeFilter}
                onChange={(e) => {
                  setScopeFilter(e.target.value);
                  setPage(0);
                }}
              >
                <MenuItem value="ALL">All scopes ({allItems.length})</MenuItem>
                <MenuItem value="global">Global ({globalDatasources.length})</MenuItem>
                {projects.map((p) => (
                  <MenuItem key={p.metadata.name} value={`project:${p.metadata.name}`}>
                    Project: {getResourceDisplayName(p)}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <Tooltip title={activeScope.description}>
              <Chip
                size="small"
                icon={
                  activeScope.isScoped ? (
                    <LockOutline sx={{ fontSize: 14 }} />
                  ) : (
                    <ShieldCheck sx={{ fontSize: 14 }} />
                  )
                }
                color={
                  activeScope.mode === 'no-workspace'
                    ? 'warning'
                    : activeScope.isScoped
                      ? 'info'
                      : 'default'
                }
                variant="outlined"
                label={activeScope.label}
                sx={{ height: 26, fontSize: 11.5, fontWeight: 500 }}
              />
            </Tooltip>
          </Stack>

          <Stack direction="row" spacing={1} alignItems="center">
            <Button
              size="small"
              variant="outlined"
              startIcon={<Refresh />}
              disabled={probing || allItems.length === 0}
              onClick={async () => {
                await Promise.all([refetchGlobals(), refetchProjectDs()]);
                await runProbes(allItems);
              }}
            >
              {probing ? 'Probing...' : 'Test connectivity'}
            </Button>

            {canCreateAny && (
              <Button size="small" variant="contained" startIcon={<Plus />} onClick={openCreateModal}>
                Add data source
              </Button>
            )}
          </Stack>
        </Box>

        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell width={170}>Type</TableCell>
                <TableCell>Data source name</TableCell>
                <TableCell width={160}>Scope</TableCell>
                <TableCell>Endpoint / Proxy URL</TableCell>
                <TableCell width={150}>Live probe</TableCell>
                <TableCell align="right" width={170}>
                  Operations
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {paged.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} align="center" sx={{ py: 6 }}>
                    <Stack spacing={1.5} alignItems="center">
                      <Typography variant="body2" color="text.secondary">
                        No data sources configured yet. Add a Prometheus, VictoriaMetrics, or VictoriaLogs data source
                        directly from the UI.
                      </Typography>
                      {canCreateAny && (
                        <Button size="small" variant="contained" startIcon={<Plus />} onClick={openCreateModal}>
                          Add first data source
                        </Button>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              ) : (
                paged.map((item) => {
                  const ds = item.resource;
                  const probe = probes[item.key];
                  const isProm = ds.spec.plugin.kind === 'PrometheusDatasource';
                  const isTrace =
                    ds.spec.plugin.kind === 'JaegerDatasource' || ds.spec.plugin.kind === 'TempoDatasource';
                  const typeLabel = isProm ? 'Prometheus' : ds.spec.plugin.kind.replace('Datasource', '');
                  const { url } = extractPluginInfo(ds);

                  return (
                    <TableRow key={item.key} hover>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          {isProm ? (
                            <PrometheusBrandIcon size={18} />
                          ) : isTrace ? (
                            <JaegerBrandIcon size={18} />
                          ) : (
                            <VictoriaLogsBrandIcon size={18} />
                          )}
                          <Typography variant="body2" fontWeight={500}>
                            {typeLabel}
                          </Typography>
                        </Stack>
                      </TableCell>

                      <TableCell>
                        <Stack direction="row" spacing={0.75} alignItems="center">
                          <Typography
                            variant="body2"
                            fontWeight={600}
                            color="primary.main"
                            sx={{ cursor: probe ? 'pointer' : 'default', '&:hover': probe ? { textDecoration: 'underline' } : undefined }}
                            onClick={() => probe && setInspectedProbe(probe)}
                          >
                            {ds.metadata.name}
                          </Typography>
                          {ds.spec.default && (
                            <Tooltip title="Default datasource for this plugin kind">
                              <CheckCircle sx={{ fontSize: 15, color: 'primary.main' }} />
                            </Tooltip>
                          )}
                        </Stack>
                        <Typography variant="caption" color="text.secondary">
                          {getResourceDisplayName(ds)}
                        </Typography>
                      </TableCell>

                      <TableCell>
                        <Chip
                          size="small"
                          variant="outlined"
                          color={item.scope === 'global' ? 'primary' : 'default'}
                          label={item.scope === 'global' ? 'Global' : `Project: ${item.project}`}
                          sx={{ height: 22, fontSize: 11 }}
                        />
                      </TableCell>

                      <TableCell sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.secondary' }}>
                        {url || 'Direct / Unspecified'}
                      </TableCell>

                      <TableCell>
                        {probe ? (
                          <Chip
                            size="small"
                            icon={probe.ok ? <CheckCircle fontSize="small" /> : <AlertCircle fontSize="small" />}
                            color={probe.ok ? 'success' : probe.statusCode === 0 ? 'default' : 'error'}
                            variant="outlined"
                            label={
                              probe.ok
                                ? `OK · ${probe.latencyMs} ms`
                                : probe.statusCode === 0
                                  ? 'Custom'
                                  : `HTTP ${probe.statusCode}`
                            }
                            onClick={() => setInspectedProbe(probe)}
                            sx={{ height: 22, fontSize: 11.5, cursor: 'pointer' }}
                          />
                        ) : (
                          <Typography variant="caption" color="text.secondary">
                            Probing...
                          </Typography>
                        )}
                      </TableCell>

                      <TableCell align="right">
                        <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                          <Tooltip title="Inspect proxy probe">
                            <span>
                              <Button
                                size="small"
                                variant="text"
                                disabled={!probe}
                                onClick={() => probe && setInspectedProbe(probe)}
                                sx={{ minWidth: 0, px: 1, fontSize: 12 }}
                              >
                                Inspect
                              </Button>
                            </span>
                          </Tooltip>
                          {(item.scope === 'project' ? canManage(item.project) : canManageGlobalDatasources) && (
                            <>
                              <Tooltip title="Edit data source">
                                <IconButton size="small" onClick={() => openEditModal(item)}>
                                  <PencilOutline fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title="Delete data source">
                                <IconButton size="small" color="error" onClick={() => setDeleteTarget(item)}>
                                  <DeleteOutline fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            </>
                          )}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>

        <TablePagination
          component="div"
          count={filtered.length}
          page={page}
          onPageChange={(_, p) => setPage(p)}
          rowsPerPage={rowsPerPage}
          onRowsPerPageChange={(e) => {
            setRowsPerPage(parseInt(e.target.value, 10));
            setPage(0);
          }}
          rowsPerPageOptions={[10, 20, 50]}
        />
      </Card>
      )}

      {activeTab === 'secrets' && (
        <Card>
          <Box
            sx={{
              p: 1.75,
              borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 1.5,
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
              <TextField
                size="small"
                placeholder="Search secret name or scope..."
                value={secretSearch}
                onChange={(e) => setSecretSearch(e.target.value)}
                sx={{ width: { xs: '100%', sm: 270 }, '& .MuiInputBase-input': { fontSize: 13, py: 0.75 } }}
              />
              <FormControl size="small" sx={{ minWidth: 180 }}>
                <Select value={secretScopeFilter} onChange={(e) => setSecretScopeFilter(e.target.value)}>
                  <MenuItem value="ALL">All scopes ({allSecrets.length})</MenuItem>
                  <MenuItem value="global">Global ({globalSecrets.length})</MenuItem>
                  {projects.map((p) => (
                    <MenuItem key={p.metadata.name} value={`project:${p.metadata.name}`}>
                      Project: {getResourceDisplayName(p)}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Stack>

            {canCreateAnySecret && (
              <Button size="small" variant="contained" startIcon={<Plus />} onClick={openCreateSecretModal}>
                Add secret
              </Button>
            )}
          </Box>

          {loadingGlobalSecrets || loadingProjectSecrets ? (
            <Stack alignItems="center" justifyContent="center" sx={{ py: 6 }}>
              <CircularProgress size={26} />
            </Stack>
          ) : (
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Secret name</TableCell>
                    <TableCell width={170}>Scope</TableCell>
                    <TableCell>Configured credentials</TableCell>
                    <TableCell align="right" width={130}>
                      Operations
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredSecrets.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} align="center" sx={{ py: 6 }}>
                        <Typography variant="body2" color="text.secondary">
                          No secrets found. Create a GlobalSecret or Project Secret to attach authentication to proxy datasources.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredSecrets.map((item) => {
                      const spec = item.resource.spec;
                      const badges: string[] = [];
                      if (spec.basicAuth) badges.push(`BasicAuth (${spec.basicAuth.username || 'file'})`);
                      if (spec.authorization) badges.push(`Authorization (${spec.authorization.type || 'Bearer'})`);
                      if (spec.tlsConfig) badges.push(spec.tlsConfig.insecureSkipVerify ? 'TLS (skip verify)' : 'TLS');
                      if (spec.oauth) badges.push('OAuth');
                      const canEditItem =
                        item.scope === 'project' ? canManageSecrets(item.project) : canManageGlobalSecrets;
                      return (
                        <TableRow key={item.key} hover>
                          <TableCell>
                            <Typography variant="body2" fontWeight={600} sx={{ fontFamily: 'monospace' }}>
                              {item.resource.metadata.name}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              variant="outlined"
                              color={item.scope === 'global' ? 'primary' : 'default'}
                              label={item.scope === 'global' ? 'GlobalSecret' : `Project: ${item.project}`}
                              sx={{ height: 22, fontSize: 11 }}
                            />
                          </TableCell>
                          <TableCell>
                            <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                              {badges.length > 0 ? (
                                badges.map((b) => (
                                  <Chip key={b} size="small" variant="outlined" label={b} sx={{ height: 20, fontSize: 11 }} />
                                ))
                              ) : (
                                <Typography variant="caption" color="text.secondary">
                                  Empty spec
                                </Typography>
                              )}
                            </Stack>
                          </TableCell>
                          <TableCell align="right">
                            {canEditItem && (
                              <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                                <Tooltip title="Edit secret">
                                  <IconButton size="small" onClick={() => openEditSecretModal(item)}>
                                    <PencilOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                                <Tooltip title="Delete secret">
                                  <IconButton size="small" color="error" onClick={() => setDeleteSecretTarget(item)}>
                                    <DeleteOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              </Stack>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Card>
      )}

      {activeTab === 'variables' && (
        <Card>
          <Box
            sx={{
              p: 1.75,
              borderBottom: `1px solid ${muiTheme.palette.surface.borderSubtle}`,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 1.5,
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
              <TextField
                size="small"
                placeholder="Search variable name, kind, or scope..."
                value={varSearch}
                onChange={(e) => setVarSearch(e.target.value)}
                sx={{ width: { xs: '100%', sm: 270 }, '& .MuiInputBase-input': { fontSize: 13, py: 0.75 } }}
              />
              <FormControl size="small" sx={{ minWidth: 180 }}>
                <Select value={varScopeFilter} onChange={(e) => setVarScopeFilter(e.target.value)}>
                  <MenuItem value="ALL">All scopes ({visibleVariables.length})</MenuItem>
                  <MenuItem value="global">
                    Global ({visibleVariables.filter((v) => v.scope === 'global').length})
                  </MenuItem>
                  {projects.map((p) => (
                    <MenuItem key={p.metadata.name} value={`project:${p.metadata.name}`}>
                      Project: {getResourceDisplayName(p)}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              {isSiteAdmin && (
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={showSystemVariables}
                      onChange={(e) => setShowSystemVariables(e.target.checked)}
                    />
                  }
                  label={<Typography variant="caption">Show system variables</Typography>}
                />
              )}
            </Stack>

            {canCreateAnyVariable && (
              <Button size="small" variant="contained" startIcon={<Plus />} onClick={openCreateVariableModal}>
                Add variable
              </Button>
            )}
          </Box>

          {loadingGlobalVariables || loadingProjectVariables ? (
            <Stack alignItems="center" justifyContent="center" sx={{ py: 6 }}>
              <CircularProgress size={26} />
            </Stack>
          ) : (
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Variable name</TableCell>
                    <TableCell width={160}>Kind</TableCell>
                    <TableCell width={170}>Scope</TableCell>
                    <TableCell>Summary / Value</TableCell>
                    <TableCell align="right" width={130}>
                      Operations
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredVariables.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} align="center" sx={{ py: 6 }}>
                        <Typography variant="body2" color="text.secondary">
                          No variables found. Create a GlobalVariable or Project Variable to reuse across dashboards.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredVariables.map((item) => {
                      const v = item.resource;
                      const isSys = isSystemGlobalVariable(v);
                      const canEditItem =
                        item.scope === 'project' ? canManageVariables(item.project) : canManageGlobalVariables;
                      const summary =
                        v.spec.kind === 'TextVariable'
                          ? v.spec.spec.value
                          : `${v.spec.spec.plugin?.kind ?? 'List'}${
                              v.spec.spec.allowMultiple ? ' · multi' : ''
                            }${v.spec.spec.allowAllValue ? ' · all' : ''}`;
                      return (
                        <TableRow key={item.key} hover>
                          <TableCell>
                            <Stack direction="row" spacing={0.75} alignItems="center">
                              <Typography variant="body2" fontWeight={600} sx={{ fontFamily: 'monospace' }}>
                                {v.metadata.name}
                              </Typography>
                              {isSys && (
                                <Chip size="small" color="warning" variant="outlined" label="System" sx={{ height: 18, fontSize: 10 }} />
                              )}
                            </Stack>
                            {v.spec.spec.display?.name && v.spec.spec.display.name !== v.metadata.name && (
                              <Typography variant="caption" color="text.secondary">
                                {v.spec.spec.display.name}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell>
                            <Chip size="small" variant="outlined" label={v.spec.kind} sx={{ height: 20, fontSize: 11 }} />
                          </TableCell>
                          <TableCell>
                            <Chip
                              size="small"
                              variant="outlined"
                              color={item.scope === 'global' ? 'primary' : 'default'}
                              label={item.scope === 'global' ? 'GlobalVariable' : `Project: ${item.project}`}
                              sx={{ height: 22, fontSize: 11 }}
                            />
                          </TableCell>
                          <TableCell sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.secondary', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {summary || '—'}
                          </TableCell>
                          <TableCell align="right">
                            {canEditItem && !isSys && (
                              <Stack direction="row" spacing={0.25} justifyContent="flex-end">
                                <Tooltip title="Edit variable">
                                  <IconButton size="small" onClick={() => openEditVariableModal(item)}>
                                    <PencilOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                                <Tooltip title="Delete variable">
                                  <IconButton size="small" color="error" onClick={() => setDeleteVarTarget(item)}>
                                    <DeleteOutline fontSize="small" />
                                  </IconButton>
                                </Tooltip>
                              </Stack>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Card>
      )}

      <DatasourceDialogs
        projects={projects.filter((p) => canManage(p.metadata.name))}
        availableSecrets={availableSecretOptions}
        canManageGlobal={canManageGlobalDatasources}
        formOpen={formOpen}
        form={form}
        formError={formError}
        submitting={submitting}
        onCloseForm={() => setFormOpen(false)}
        onChangeForm={setForm}
        onSaveDatasource={handleSaveDatasource}
        deleteTarget={deleteTarget}
        deleting={deleting}
        onCloseDelete={() => setDeleteTarget(null)}
        onConfirmDelete={handleDeleteConfirm}
        inspectedProbe={inspectedProbe}
        onCloseProbe={() => setInspectedProbe(null)}
      />

      <SecretDialogs
        projects={projects.filter((p) => canManageSecrets(p.metadata.name))}
        canManageGlobal={canManageGlobalSecrets}
        formOpen={secretFormOpen}
        form={secretForm}
        formError={secretFormError}
        submitting={secretSubmitting}
        onCloseForm={() => setSecretFormOpen(false)}
        onChangeForm={setSecretForm}
        onSaveSecret={handleSaveSecret}
        deleteTarget={deleteSecretTarget}
        deleting={secretDeleting}
        onCloseDelete={() => setDeleteSecretTarget(null)}
        onConfirmDelete={handleDeleteSecretConfirm}
      />

      <VariableDialogs
        projects={projects.filter((p) => canManageVariables(p.metadata.name))}
        canManageGlobal={canManageGlobalVariables}
        formOpen={varFormOpen}
        form={varForm}
        formError={varFormError}
        submitting={varSubmitting}
        onCloseForm={() => setVarFormOpen(false)}
        onChangeForm={setVarForm}
        onSaveVariable={handleSaveVariable}
        deleteTarget={deleteVarTarget}
        deleting={varDeleting}
        onCloseDelete={() => setDeleteVarTarget(null)}
        onConfirmDelete={handleDeleteVariableConfirm}
      />
    </Stack>
  );
}
