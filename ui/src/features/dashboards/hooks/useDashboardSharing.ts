import type { DashboardResource } from '@perses-dev/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useScopedDatasources } from '@/lib/api/datasources';
import {
  type PublicShareEntry,
  type PublicSharesConfig,
  createPublicShare,
  deletePublicShare,
  fetchPublicShares,
  findShareForTarget,
  isPublicShareFeatureEnabled,
  rotatePublicShare,
} from '@/lib/api/publicShares';
import { queryKeys } from '@/lib/api/queryKeys';

export type ShareExpirationPreset = 'never' | '24h' | '7d' | '30d' | 'keep';

export function normalizeShareNamespaceScopes(scopes: string[]): string[] {
  return Array.from(new Set(scopes.map((s) => s.trim()).filter(Boolean)));
}

export function normalizeShareDatasources(datasources: string[]): string[] {
  return Array.from(new Set(datasources.map((ds) => ds.trim()).filter(Boolean)));
}

export function computeShareExpiresAt(
  preset: ShareExpirationPreset,
  existingExpiresAt?: string,
  nowMs = Date.now(),
): string | undefined {
  switch (preset) {
    case 'keep':
      return existingExpiresAt;
    case '24h':
      return new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
    case '7d':
      return new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();
    case '30d':
      return new Date(nowMs + 30 * 24 * 60 * 60 * 1000).toISOString();
    case 'never':
    default:
      return undefined;
  }
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, i) => v === sb[i]);
}

export function hasShareSettingsChanged(
  activeShare: PublicShareEntry,
  next: {
    allowedNamespaces: string[];
    allowedDatasources: string[];
    label?: string;
    expirationPreset: ShareExpirationPreset;
  },
): boolean {
  const prevNs = normalizeShareNamespaceScopes(activeShare.allowedNamespaces);
  const nextNs = normalizeShareNamespaceScopes(next.allowedNamespaces);
  if (!sameStringSet(prevNs, nextNs)) {
    return true;
  }

  const prevDs = normalizeShareDatasources(activeShare.allowedDatasources ?? []);
  const nextDs = normalizeShareDatasources(next.allowedDatasources);
  if (!sameStringSet(prevDs, nextDs)) {
    return true;
  }

  const prevLabel = activeShare.label?.trim() || undefined;
  const nextLabel = next.label?.trim() || undefined;
  if (prevLabel !== nextLabel) {
    return true;
  }

  if (activeShare.expiresAt) {
    if (next.expirationPreset !== 'keep') return true;
  } else {
    if (next.expirationPreset !== 'never') return true;
  }

  return false;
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
  label?: string;
  allowedDatasources?: string[];
  expiresAt?: string;
  expirationPreset?: ShareExpirationPreset;
  shareNamespaceScope: string[];
  activePublicShare?: PublicShareEntry;
  activePublicShareId?: string;
}): Promise<{ id: string; token: string }> {
  const validatedNamespaces = normalizeShareNamespaceScopes(params.shareNamespaceScope);
  const validationError = validateShareNamespaceScope(validatedNamespaces);
  if (validationError) {
    throw new Error(validationError);
  }
  const normalizedDatasources = normalizeShareDatasources(params.allowedDatasources ?? []);
  const normalizedLabel = params.label?.trim() || undefined;

  if (params.activePublicShare) {
    const preset =
      params.expirationPreset ?? (params.activePublicShare.expiresAt ? 'keep' : 'never');
    const changed = hasShareSettingsChanged(params.activePublicShare, {
      allowedNamespaces: validatedNamespaces,
      allowedDatasources: normalizedDatasources,
      label: normalizedLabel,
      expirationPreset: preset,
    });
    if (!changed) {
      const rotated = await rotatePublicShare(params.activePublicShare.id);
      return { id: rotated.share.id, token: rotated.token };
    }
    await deletePublicShare(params.activePublicShare.id);
  } else if (params.activePublicShareId) {
    await deletePublicShare(params.activePublicShareId);
  }

  const created = await createPublicShare({
    project: params.project,
    dashboard: params.dashboard,
    panel: params.panel,
    ...(normalizedLabel ? { label: normalizedLabel } : {}),
    allowedNamespaces: validatedNamespaces,
    ...(normalizedDatasources.length > 0 ? { allowedDatasources: normalizedDatasources } : {}),
    ...(params.expiresAt ? { expiresAt: params.expiresAt } : {}),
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
  const [shareLabel, setShareLabel] = useState<string>('');
  const [shareExpirationPreset, setShareExpirationPreset] = useState<ShareExpirationPreset>('never');
  const [shareAllowedDatasources, setShareAllowedDatasourcesState] = useState<string[]>([]);
  const setShareAllowedDatasources = useCallback((next: string[]) => {
    setShareAllowedDatasourcesState(normalizeShareDatasources(next));
  }, []);
  const [shareSaving, setShareSaving] = useState<boolean>(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState<'url' | 'iframe' | null>(null);
  const [createdShareToken, setCreatedShareToken] = useState<{ id: string; token: string } | null>(null);

  const { globalDatasources, projectDatasources } = useScopedDatasources(
    shareTarget?.project,
    !isEmbed && isSiteAdmin && publicShareEnabled && Boolean(shareTarget),
  );

  const availableDatasources = useMemo(() => {
    const names = new Set<string>();
    for (const ds of projectDatasources ?? []) {
      if (ds.metadata?.name) names.add(ds.metadata.name);
    }
    for (const ds of globalDatasources ?? []) {
      if (ds.metadata?.name) names.add(ds.metadata.name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [globalDatasources, projectDatasources]);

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
      setShareLabel(activePublicShare.label ?? '');
      setShareExpirationPreset(activePublicShare.expiresAt ? 'keep' : 'never');
      setShareAllowedDatasources(activePublicShare.allowedDatasources ?? []);
    } else if (shareTarget) {
      setShareLabel('');
      setShareExpirationPreset('never');
      setShareAllowedDatasources([]);
    }
  }, [activePublicShare, availableNamespaces, setShareAllowedDatasources, setShareNamespaceScope, shareTarget]);

  const openShareModal = (projectName: string, dash: DashboardResource) => {
    setShareTarget({ project: projectName, dashboard: dash });
    setShareScope('dashboard');
    const firstPanel = Object.keys(dash.spec?.panels ?? {})[0] ?? '';
    setSharePanelKey(firstPanel);
    setShareVisibility('private');
    setShareBare(false);
    setShareNamespaceScope(resolveInitialShareNamespaceScope(undefined, availableNamespaces));
    setShareLabel('');
    setShareExpirationPreset('never');
    setShareAllowedDatasources([]);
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
      const expiresAt = computeShareExpiresAt(shareExpirationPreset, activePublicShare?.expiresAt);
      const created = await publishDashboardPublicShare({
        project: shareTarget.project,
        dashboard: shareTarget.dashboard.metadata.name,
        panel: shareScope === 'panel' ? sharePanelKey : undefined,
        label: shareLabel,
        allowedDatasources: shareAllowedDatasources,
        expiresAt,
        expirationPreset: shareExpirationPreset,
        shareNamespaceScope,
        activePublicShare,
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
    shareLabel,
    setShareLabel,
    shareExpirationPreset,
    setShareExpirationPreset,
    shareAllowedDatasources,
    setShareAllowedDatasources,
    availableDatasources,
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
