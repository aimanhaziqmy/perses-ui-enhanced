import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { queryKeys } from '@/lib/api/queryKeys';
import { fetchPersesUser } from '@/lib/api/rbac';
import {
  NO_WORKSPACE_SENTINEL,
  fetchWorkspaceMap,
  getNamespaceScopeKey,
  resolveUserWorkspaces,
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
  sessionAuthenticated,
  authEnabled,
  isSiteAdmin,
  currentUsername,
  userSub,
  searchParams,
}: {
  sessionAuthenticated: boolean;
  authEnabled: boolean;
  isSiteAdmin: boolean;
  currentUsername: string;
  userSub: string;
  searchParams: URLSearchParams;
}) {
  const queryClient = useQueryClient();
  const [selectedWorkspaceNs, setSelectedWorkspaceNs] = useState<string>('');

  const { data: workspaceMap, isLoading: loadingWorkspaceMap } = useQuery({
    queryKey: queryKeys.workspaceMap,
    queryFn: fetchWorkspaceMap,
    enabled: sessionAuthenticated,
    refetchInterval: 30000,
    retry: false,
  });

  const { data: currentUserResource } = useQuery({
    queryKey: queryKeys.persesUser(currentUsername),
    queryFn: () => fetchPersesUser(currentUsername),
    enabled:
      sessionAuthenticated &&
      authEnabled &&
      Boolean(workspaceMap?.enabled) &&
      !isSiteAdmin &&
      Boolean(currentUsername) &&
      currentUsername !== 'guest',
    retry: false,
  });

  const workspaceSubjects = useMemo(() => {
    const out: string[] = [];
    if (userSub) out.push(userSub);
    const oauthList = currentUserResource?.spec?.oauthProviders ?? [];
    for (const p of oauthList) {
      if (p.subject) out.push(p.subject);
      if (p.email) out.push(p.email);
    }
    const fullName = [currentUserResource?.spec?.firstName, currentUserResource?.spec?.lastName]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (fullName) out.push(fullName);
    return out;
  }, [userSub, currentUserResource]);

  const userWorkspaces = useMemo(
    () => resolveUserWorkspaces(workspaceMap, currentUsername, workspaceSubjects),
    [workspaceMap, currentUsername, workspaceSubjects],
  );

  const allWorkspaceNamespaces = useMemo<string[]>(() => {
    const items = workspaceMap?.data?.items ?? [];
    const seen = new Set<string>();
    for (const item of items) {
      const ns =
        item.spec?.namespace ||
        item.status?.namespaceRef?.name ||
        item.metadata?.labels?.['otterscale.io/namespace'] ||
        item.metadata?.name ||
        '';
      if (ns) seen.add(ns);
    }
    return Array.from(seen).sort();
  }, [workspaceMap]);

  const isNamespaceScoped = Boolean(workspaceMap?.enabled && authEnabled && !isSiteAdmin);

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
    workspaceMap,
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
