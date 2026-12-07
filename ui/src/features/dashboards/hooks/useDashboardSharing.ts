import type { DashboardResource } from '@perses-dev/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import {
  type PublicSharesConfig,
  createPublicShare,
  deletePublicShare,
  fetchPublicShares,
  findShareForTarget,
  isPublicShareFeatureEnabled,
} from '@/lib/api/publicShares';
import { queryKeys } from '@/lib/api/queryKeys';

export function validateShareNamespaceScope(scope: string): string | null {
  const trimmed = scope.trim();
  if (!trimmed || trimmed === '*') {
    return 'Select an explicit namespace scope before publishing.';
  }
  return null;
}

export function resolveInitialShareNamespaceScope(
  activeShareNamespaces: string[] | undefined,
  availableNamespaces: string[],
): string {
  const existing = activeShareNamespaces?.[0]?.trim() || '';
  if (existing && existing !== '*') {
    return existing;
  }
  return availableNamespaces[0] || '';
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
  const [shareNamespaceScope, setShareNamespaceScope] = useState<string>('');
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
  }, [activePublicShare, availableNamespaces]);

  const openShareModal = (projectName: string, dash: DashboardResource) => {
    setShareTarget({ project: projectName, dashboard: dash });
    setShareScope('dashboard');
    const firstPanel = Object.keys(dash.spec?.panels ?? {})[0] ?? '';
    setSharePanelKey(firstPanel);
    setShareVisibility('private');
    setShareBare(false);
    setShareNamespaceScope(availableNamespaces[0] || '');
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
    const validationError = validateShareNamespaceScope(trimmedScope);
    if (validationError) {
      setShareError(validationError);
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
