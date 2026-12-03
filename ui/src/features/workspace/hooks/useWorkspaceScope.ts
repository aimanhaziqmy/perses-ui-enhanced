import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { queryKeys } from '@/lib/api/queryKeys';
import {
  NO_WORKSPACE_SENTINEL,
  type UserWorkspaceScope,
  getNamespaceScopeKey,
  setEnforcedNamespaces,
} from '@/lib/api/workspace';

function isPersesScopedQueryKey(queryKey: readonly unknown[]): boolean {
  const root = queryKey[0];
  return (
    root === 'query' ||
    root === 'annotation' ||
    root === 'listDatasourceSelectItems' ||
    root === 'getDatasourceClient' ||
    root === 'getDatasource'
  );
}

export function useWorkspaceScope({
  workspaceIsolationEnabled,
  workspaces,
  availableNamespaces,
  authEnabled,
  isSiteAdmin,
  searchParams,
}: {
  workspaceIsolationEnabled: boolean;
  workspaces?: UserWorkspaceScope[];
  availableNamespaces?: string[];
  authEnabled: boolean;
  isSiteAdmin: boolean;
  searchParams: URLSearchParams;
}) {
  const queryClient = useQueryClient();
  const [selectedWorkspaceNs, setSelectedWorkspaceNs] = useState<string>('');

  const userWorkspaces = useMemo(() => workspaces ?? [], [workspaces]);
  const allWorkspaceNamespaces = useMemo(() => availableNamespaces ?? [], [availableNamespaces]);
  const isNamespaceScoped = Boolean(workspaceIsolationEnabled && authEnabled && !isSiteAdmin);
  const loadingWorkspaceMap = false;

  const activeScopedNamespaces = useMemo<string[] | null>(() => {
    if (!isNamespaceScoped) return null;
    if (userWorkspaces.length === 0) return [NO_WORKSPACE_SENTINEL];
    const allowedSet = new Set(userWorkspaces.map((w) => w.namespace));
    if (selectedWorkspaceNs === '__all__') {
      return userWorkspaces.map((w) => w.namespace);
    }
    if (selectedWorkspaceNs && allowedSet.has(selectedWorkspaceNs)) {
      return [selectedWorkspaceNs];
    }
    return [userWorkspaces[0].namespace];
  }, [isNamespaceScoped, userWorkspaces, selectedWorkspaceNs]);

  const workspaceScopeKey = useMemo(
    () => getNamespaceScopeKey(activeScopedNamespaces),
    [activeScopedNamespaces],
  );
  const prevScopeKeyRef = useRef<string>(getNamespaceScopeKey());

  // Synchronize enforcedNamespaces immediately during render (without notifying external-store
  // subscribers mid-render) so child queries and persesFetchFn observe the new scope on Frame 1.
  if (prevScopeKeyRef.current !== workspaceScopeKey) {
    setEnforcedNamespaces(activeScopedNamespaces, { notify: false });
  }

  const selectWorkspaceNs = useCallback(
    (nextNs: string) => {
      if (nextNs === selectedWorkspaceNs) return;
      let nextNamespaces: string[] | null = null;
      if (isNamespaceScoped) {
        if (userWorkspaces.length === 0) {
          nextNamespaces = [NO_WORKSPACE_SENTINEL];
        } else if (nextNs === '__all__') {
          nextNamespaces = userWorkspaces.map((w) => w.namespace);
        } else if (nextNs && userWorkspaces.some((w) => w.namespace === nextNs)) {
          nextNamespaces = [nextNs];
        } else {
          nextNamespaces = [userWorkspaces[0].namespace];
        }
      }
      const nextScopeKey = getNamespaceScopeKey(nextNamespaces);
      if (nextScopeKey !== prevScopeKeyRef.current) {
        prevScopeKeyRef.current = nextScopeKey;
        setEnforcedNamespaces(nextNamespaces);
        queryClient.removeQueries({ queryKey: queryKeys.proxyPrefix });
        queryClient.removeQueries({ predicate: (q) => isPersesScopedQueryKey(q.queryKey) });
      }
      setSelectedWorkspaceNs(nextNs);
    },
    [isNamespaceScoped, queryClient, selectedWorkspaceNs, userWorkspaces],
  );

  useEffect(() => {
    const scopeChanged = prevScopeKeyRef.current !== workspaceScopeKey;
    prevScopeKeyRef.current = workspaceScopeKey;
    setEnforcedNamespaces(activeScopedNamespaces);
    if (scopeChanged) {
      void queryClient.removeQueries({ queryKey: queryKeys.proxyPrefix });
      void queryClient.removeQueries({
        predicate: (q) => isPersesScopedQueryKey(q.queryKey),
        type: 'inactive',
      });
      void queryClient.invalidateQueries({
        predicate: (q) => isPersesScopedQueryKey(q.queryKey),
      });
    }
  }, [activeScopedNamespaces, workspaceScopeKey, queryClient]);

  const workspaceContext = useMemo(() => {
    const urlProject = searchParams.get('project')?.trim() || '';
    const urlNamespace = searchParams.get('namespace')?.trim() || '';
    if (urlProject || urlNamespace) {
      const next = { project: urlProject, namespace: urlNamespace };
      try {
        sessionStorage.setItem('perses_workspace_context', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    }
    try {
      const raw = sessionStorage.getItem('perses_workspace_context');
      if (raw) {
        const parsed = JSON.parse(raw) as { project?: string; namespace?: string };
        return { project: parsed.project ?? '', namespace: parsed.namespace ?? '' };
      }
    } catch {
      // Ignore storage errors
    }
    return { project: '', namespace: '' };
  }, [searchParams]);

  return {
    loadingWorkspaceMap,
    userWorkspaces,
    allWorkspaceNamespaces,
    isNamespaceScoped,
    selectedWorkspaceNs,
    setSelectedWorkspaceNs: selectWorkspaceNs,
    activeScopedNamespaces,
    workspaceScopeKey,
    workspaceContext,
  };
}
