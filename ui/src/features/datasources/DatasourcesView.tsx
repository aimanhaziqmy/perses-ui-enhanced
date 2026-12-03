import { Alert, CircularProgress, Stack } from '@mui/material';
import type { ProjectResource } from '@perses-dev/client';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState, useSyncExternalStore } from 'react';

import { ForbiddenError } from '@/lib/api/http';
import { fetchProjects } from '@/lib/api/projects';
import {
  describeActiveNamespaceScope,
  getEnforcedNamespaces,
  subscribeEnforcedNamespaces,
} from '@/lib/api/workspace';
import { DatasourceDialogs } from './DatasourceDialogs';
import { SecretsTabCard, VariablesTabCard } from './DatasourcesResourceTabs';
import { DatasourcesTabCard } from './DatasourcesTabCard';
import { SecretDialogs } from './SecretDialogs';
import { VariableDialogs } from './VariableDialogs';
import { useDatasourcesManager } from './hooks/useDatasourcesManager';
import { useSecretsVariablesManager } from './hooks/useSecretsVariablesManager';

export function DatasourcesView({
  defaultTab = 'datasources',
  canManage = () => true,
  canManageGlobalDatasources = true,
  canManageSecrets = () => true,
  canManageGlobalSecrets = true,
  canManageVariables = () => true,
  canManageGlobalVariables = true,
  isSiteAdmin = false,
}: {
  defaultTab?: 'datasources' | 'secrets' | 'variables';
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
  const enforcedNamespaces = useSyncExternalStore(
    subscribeEnforcedNamespaces,
    getEnforcedNamespaces,
    getEnforcedNamespaces,
  );
  const activeScope = useMemo(() => describeActiveNamespaceScope(enforcedNamespaces), [enforcedNamespaces]);
  const activeTab = defaultTab;

  const [actionFeedback, setActionFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const {
    data: projects = [],
    error: projectsError,
  } = useQuery<ProjectResource[], Error>({
    queryKey: ['perses', 'projects'],
    queryFn: fetchProjects,
  });

  const projectNamesKey = projects.map((p) => p.metadata.name).join(',');

  const ds = useDatasourcesManager({
    projects,
    projectNamesKey,
    defaultTab,
    canManage,
    canManageGlobalDatasources,
    setActionFeedback,
  });

  const sv = useSecretsVariablesManager({
    projects,
    projectNamesKey,
    activeTab,
    canManageSecrets,
    canManageGlobalSecrets,
    canManageVariables,
    canManageGlobalVariables,
    isSiteAdmin,
    setActionFeedback,
  });

  if (ds.loadingGlobals || ds.loadingProjectDs) {
    return (
      <Stack alignItems="center" justifyContent="center" sx={{ py: 8 }}>
        <CircularProgress />
      </Stack>
    );
  }

  return (
    <Stack spacing={1.5}>
      {ds.globalsError && (
        <Alert severity={ds.globalsError instanceof ForbiddenError ? 'warning' : 'error'}>
          {ds.globalsError instanceof ForbiddenError
            ? ds.globalsError.message
            : `Failed to fetch GlobalDatasources: ${ds.globalsError.message}`}
        </Alert>
      )}
      {sv.globalSecretsError && activeTab === 'secrets' && (
        <Alert severity="error">Failed to fetch GlobalSecrets: {sv.globalSecretsError.message}</Alert>
      )}
      {sv.globalVariablesError && activeTab === 'variables' && (
        <Alert severity="error">Failed to fetch GlobalVariables: {sv.globalVariablesError.message}</Alert>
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

      {activeTab === 'datasources' && (
        <DatasourcesTabCard
          searchText={ds.searchText}
          onChangeSearchText={ds.setSearchText}
          scopeFilter={ds.scopeFilter}
          onChangeScopeFilter={ds.setScopeFilter}
          allItems={ds.allItems}
          globalDatasourcesCount={ds.globalDatasources.length}
          projects={projects}
          activeScope={activeScope}
          probing={ds.probing}
          onTestConnectivity={() => void ds.handleTestConnectivity()}
          canCreateAny={canCreateAny}
          onOpenCreate={ds.openCreateModal}
          paged={ds.paged}
          filteredCount={ds.filtered.length}
          page={ds.page}
          rowsPerPage={ds.rowsPerPage}
          onChangePage={ds.setPage}
          onChangeRowsPerPage={ds.setRowsPerPage}
          probes={ds.probes}
          onInspectProbe={ds.setInspectedProbe}
          canManage={canManage}
          canManageGlobalDatasources={canManageGlobalDatasources}
          onOpenEdit={ds.openEditModal}
          onDelete={ds.setDeleteTarget}
        />
      )}

      {activeTab === 'secrets' && (
        <SecretsTabCard
          secretSearch={sv.secretSearch}
          onChangeSecretSearch={sv.setSecretSearch}
          secretScopeFilter={sv.secretScopeFilter}
          onChangeSecretScopeFilter={sv.setSecretScopeFilter}
          allSecrets={sv.allSecrets}
          globalSecretsCount={sv.globalSecrets.length}
          filteredSecrets={sv.filteredSecrets}
          projects={projects}
          canCreateAnySecret={canCreateAnySecret}
          loading={sv.loadingGlobalSecrets || sv.loadingProjectSecrets}
          canManageSecrets={canManageSecrets}
          canManageGlobalSecrets={canManageGlobalSecrets}
          onOpenCreate={sv.openCreateSecretModal}
          onOpenEdit={sv.openEditSecretModal}
          onDelete={sv.setDeleteSecretTarget}
        />
      )}

      {activeTab === 'variables' && (
        <VariablesTabCard
          varSearch={sv.varSearch}
          onChangeVarSearch={sv.setVarSearch}
          varScopeFilter={sv.varScopeFilter}
          onChangeVarScopeFilter={sv.setVarScopeFilter}
          visibleVariables={sv.visibleVariables}
          filteredVariables={sv.filteredVariables}
          projects={projects}
          isSiteAdmin={isSiteAdmin}
          showSystemVariables={sv.showSystemVariables}
          onChangeShowSystemVariables={sv.setShowSystemVariables}
          canCreateAnyVariable={canCreateAnyVariable}
          loading={sv.loadingGlobalVariables || sv.loadingProjectVariables}
          canManageVariables={canManageVariables}
          canManageGlobalVariables={canManageGlobalVariables}
          onOpenCreate={sv.openCreateVariableModal}
          onOpenEdit={sv.openEditVariableModal}
          onDelete={sv.setDeleteVarTarget}
        />
      )}

      <DatasourceDialogs
        projects={projects.filter((p) => canManage(p.metadata.name))}
        availableSecrets={sv.availableSecretOptions}
        canManageGlobal={canManageGlobalDatasources}
        formOpen={ds.formOpen}
        form={ds.form}
        formError={ds.formError}
        submitting={ds.submitting}
        onCloseForm={() => ds.setFormOpen(false)}
        onChangeForm={ds.setForm}
        onSaveDatasource={ds.handleSaveDatasource}
        deleteTarget={ds.deleteTarget}
        deleting={ds.deleting}
        onCloseDelete={() => ds.setDeleteTarget(null)}
        onConfirmDelete={ds.handleDeleteConfirm}
        inspectedProbe={ds.inspectedProbe}
        onCloseProbe={() => ds.setInspectedProbe(null)}
      />

      <SecretDialogs
        projects={projects.filter((p) => canManageSecrets(p.metadata.name))}
        canManageGlobal={canManageGlobalSecrets}
        formOpen={sv.secretFormOpen}
        form={sv.secretForm}
        formError={sv.secretFormError}
        submitting={sv.secretSubmitting}
        onCloseForm={() => sv.setSecretFormOpen(false)}
        onChangeForm={sv.setSecretForm}
        onSaveSecret={sv.handleSaveSecret}
        deleteTarget={sv.deleteSecretTarget}
        deleting={sv.secretDeleting}
        onCloseDelete={() => sv.setDeleteSecretTarget(null)}
        onConfirmDelete={sv.handleDeleteSecretConfirm}
      />

      <VariableDialogs
        projects={projects.filter((p) => canManageVariables(p.metadata.name))}
        canManageGlobal={canManageGlobalVariables}
        formOpen={sv.varFormOpen}
        form={sv.varForm}
        formError={sv.varFormError}
        submitting={sv.varSubmitting}
        onCloseForm={() => sv.setVarFormOpen(false)}
        onChangeForm={sv.setVarForm}
        onSaveVariable={sv.handleSaveVariable}
        deleteTarget={sv.deleteVarTarget}
        deleting={sv.varDeleting}
        onCloseDelete={() => sv.setDeleteVarTarget(null)}
        onConfirmDelete={sv.handleDeleteVariableConfirm}
      />
    </Stack>
  );
}
