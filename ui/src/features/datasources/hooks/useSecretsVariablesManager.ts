import type {
  GlobalSecretResource,
  GlobalVariableResource,
  ProjectResource,
  SecretResource,
  VariableResource,
} from '@perses-dev/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type React from 'react';
import { useMemo, useState } from 'react';

import { ForbiddenError } from '@/lib/api/http';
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
  updateGlobalVariable,
  updateProjectVariable,
  variableDefinitionToFormInput,
} from '@/lib/api/variables';
import type { AvailableSecretOption } from '../DatasourceDialogs';
import type { SecretFormState, UnifiedSecretItem } from '../SecretDialogs';
import type { UnifiedVariableItem, VariableFormState } from '../VariableDialogs';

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

export function useSecretsVariablesManager({
  projects,
  projectNamesKey,
  activeTab,
  canManageSecrets,
  canManageGlobalSecrets,
  canManageVariables,
  canManageGlobalVariables,
  isSiteAdmin,
  setActionFeedback,
}: {
  projects: ProjectResource[];
  projectNamesKey: string;
  activeTab: 'datasources' | 'secrets' | 'variables';
  canManageSecrets: (project?: string) => boolean;
  canManageGlobalSecrets: boolean;
  canManageVariables: (project?: string) => boolean;
  canManageGlobalVariables: boolean;
  isSiteAdmin: boolean;
  setActionFeedback: (feedback: { kind: 'success' | 'error'; text: string } | null) => void;
}) {
  const queryClient = useQueryClient();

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

  return {
    globalSecrets,
    loadingGlobalSecrets,
    globalSecretsError,
    loadingProjectSecrets,
    allSecrets,
    availableSecretOptions,
    filteredSecrets,
    secretScopeFilter,
    setSecretScopeFilter,
    secretSearch,
    setSecretSearch,
    secretFormOpen,
    setSecretFormOpen,
    secretForm,
    setSecretForm,
    secretFormError,
    secretSubmitting,
    deleteSecretTarget,
    setDeleteSecretTarget,
    secretDeleting,
    openCreateSecretModal,
    openEditSecretModal,
    handleSaveSecret,
    handleDeleteSecretConfirm,
    loadingGlobalVariables,
    globalVariablesError,
    loadingProjectVariables,
    visibleVariables,
    filteredVariables,
    varScopeFilter,
    setVarScopeFilter,
    varSearch,
    setVarSearch,
    showSystemVariables,
    setShowSystemVariables,
    varFormOpen,
    setVarFormOpen,
    varForm,
    setVarForm,
    varFormError,
    varSubmitting,
    deleteVarTarget,
    setDeleteVarTarget,
    varDeleting,
    openCreateVariableModal,
    openEditVariableModal,
    handleSaveVariable,
    handleDeleteVariableConfirm,
  };
}
