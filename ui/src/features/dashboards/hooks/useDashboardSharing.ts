import type { DashboardResource } from '@perses-dev/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  type PublicSharesConfig,
  createPublicShare,
  deletePublicShare,
  fetchPublicShares,
  findShareForTarget,
  isPublicShareFeatureEnabled,
} from '@/lib/api/publicShares';
import { queryKeys } from '@/lib/api/queryKeys';

export function normalizeShareNamespaceScopes(scopes: string[]): string[] {
  return Array.from(new Set(scopes.map((s) => s.trim()).filter(Boolean)));
}

export function validateShareNamespaceScope(scopes: string[]): string | null {
  const normalized = normalizeShareNamespaceScopes(scopes);
  if (normalized.length === 0 || normalized.some((ns) => ns.includes('*') || ns === '__no_workspace__')) {
    return 'Select at least one explicit namespace before publishing (wildcard * is not allowed).';
  }
  return null;
}

export function resolveInitialShareNamespaceScope(
  activeShareNamespaces: string[] | undefined,
  availableNamespaces: string[],
): string[] {
  const existing = normalizeShareNamespaceScopes(activeShareNamespaces ?? []).filter(
    (ns) => !ns.includes('*') && ns !== '__no_workspace__',
  );
  if (existing.length > 0) {
    return existing;
  }
  const fallback = availableNamespaces[0]?.trim();
  return fallback && !fallback.includes('*') && fallback !== '__no_workspace__' ? [fallback] : [];
}

export async function publishDashboardPublicShare(params: {
  project: string;
  dashboard: string;
  panel?: string;
  shareNamespaceScope: string[];
  activePublicShareId?: string;
}): Promise<{ id: string; token: string }> {
  const validatedNamespaces = normalizeShareNamespaceScopes(params.shareNamespaceScope);
  const validationError = validateShareNamespaceScope(validatedNamespaces);
  if (validationError) {
    throw new Error(validationError);
  }
  if (params.activePublicShareId) {
    await deletePublicShare(params.activePublicShareId);
  }
  const created = await createPublicShare({
    project: params.project,
    dashboard: params.dashboard,
    panel: params.panel,
    allowedNamespaces: validatedNamespaces,
  });
  return { id: created.share.id, token: created.token };
}

export function useDashboardSharing({
  isEmbed,
  isSiteAdmin,
  availableNamespaces,
}: {
  isEmbed: boolean;
  isSiteAdmin: boolean;
  availableNamespaces: string[];
}) {
  const queryClient = useQueryClient();
  const publicShareEnabled = isPublicShareFeatureEnabled();

  const { data: publicSharesConfig = { shares: [] } } = useQuery<PublicSharesConfig, Error>({
    queryKey: queryKeys.publicShares,
    queryFn: fetchPublicShares,
    enabled: !isEmbed && isSiteAdmin && publicShareEnabled,
    retry: false,
  });

  const [shareTarget, setShareTarget] = useState<{ project: string; dashboard: DashboardResource } | null>(null);
  const [shareScope, setShareScope] = useState<'dashboard' | 'panel'>('dashboard');
  const [sharePanelKey, setSharePanelKey] = useState<string>('');
  const [shareVisibility, setShareVisibility] = useState<'private' | 'public'>('private');
  const [shareBare, setShareBare] = useState<boolean>(false);
  const [shareNamespaceScope, setShareNamespaceScopeState] = useState<string[]>([]);
  const setShareNamespaceScope = useCallback((next: string[]) => {
    setShareNamespaceScopeState(normalizeShareNamespaceScopes(next));
  }, []);
  const [shareSaving, setShareSaving] = useState<boolean>(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState<'url' | 'iframe' | null>(null);
  const [createdShareToken, setCreatedShareToken] = useState<{ id: string; token: string } | null>(null);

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
      setShareNamespaceScope(resolveInitialShareNamespaceScope(activePublicShare.allowedNamespaces, availableNamespaces));
    }
  }, [activePublicShare, availableNamespaces, setShareNamespaceScope]);

  const openShareModal = (projectName: string, dash: DashboardResource) => {
    setShareTarget({ project: projectName, dashboard: dash });
    setShareScope('dashboard');
    const firstPanel = Object.keys(dash.spec?.panels ?? {})[0] ?? '';
    setSharePanelKey(firstPanel);
    setShareVisibility('private');
    setShareBare(false);
    setShareNamespaceScope(resolveInitialShareNamespaceScope(undefined, availableNamespaces));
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
    const validationError = validateShareNamespaceScope(shareNamespaceScope);
    if (validationError) {
      setShareError(validationError);
      return;
    }
    setShareSaving(true);
    setShareError(null);
    try {
      const created = await publishDashboardPublicShare({
        project: shareTarget.project,
        dashboard: shareTarget.dashboard.metadata.name,
        panel: shareScope === 'panel' ? sharePanelKey : undefined,
        shareNamespaceScope,
        activePublicShareId: activePublicShare?.id,
      });
      setCreatedShareToken(created);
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

  return {
    shareTarget,
    setShareTarget,
    shareScope,
    setShareScope,
    sharePanelKey,
    setSharePanelKey,
    shareVisibility,
    setShareVisibility,
    shareBare,
    setShareBare,
    shareNamespaceScope,
    setShareNamespaceScope,
    shareSaving,
    shareError,
    shareCopied,
    setShareCopied,
    createdShareToken,
    setCreatedShareToken,
    activePublicShare,
    openShareModal,
    handlePublishPublicShare,
    handleRevokePublicShare,
  };
}
