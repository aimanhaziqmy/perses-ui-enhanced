import { describe, expect, it, vi } from 'vitest';

import {
  fetchPublicShares,
  findShareForTarget,
  isPublicShareFeatureEnabled,
  normalizePublicSharesConfig,
  revokePublicShare,
  savePublicShares,
  upsertPublicShare,
} from '@/lib/api/publicShares';

describe('publicShares config helpers', () => {
  it('fails closed on missing allowedNamespaces instead of defaulting to wildcard', () => {
    const empty = normalizePublicSharesConfig(null);
    expect(empty.shares).toEqual([]);

    const normalized = normalizePublicSharesConfig({
      shares: [
        {
          token: 'tok-no-ns-123456',
          project: 'observability',
          dashboard: 'logs-and-k8s-events',
          allowedNamespaces: [],
          enabled: true,
          createdBy: 'admin',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    expect(normalized.shares).toHaveLength(1);
    expect(normalized.shares[0].allowedNamespaces).toEqual([]);

    const created = upsertPublicShare(empty, {
      project: 'observability',
      dashboard: 'logs-and-k8s-events',
      panel: 'logVolumeByStream',
      allowedNamespaces: ['team-a'],
      createdBy: 'admin',
    });
    expect(created.entry.token.length).toBeGreaterThanOrEqual(16);
    expect(created.entry.allowedNamespaces).toEqual(['team-a']);

    const found = findShareForTarget(created.config, 'observability', 'logs-and-k8s-events', 'logVolumeByStream');
    expect(found?.token).toBe(created.entry.token);
    expect(findShareForTarget(created.config, 'observability', 'logs-and-k8s-events')).toBeUndefined();

    // Updating with empty allowedNamespaces fails closed to []
    const updated = upsertPublicShare(created.config, {
      project: 'observability',
      dashboard: 'logs-and-k8s-events',
      panel: 'logVolumeByStream',
      allowedNamespaces: [],
      createdBy: 'admin',
    });
    expect(updated.entry.token).toBe(created.entry.token);
    expect(updated.entry.allowedNamespaces).toEqual([]);

    const revoked = revokePublicShare(updated.config, updated.entry.token);
    expect(revoked.shares).toEqual([]);
  });

  it('disables unauthenticated public share creation/resolution and never reads or writes localStorage', async () => {
    expect(isPublicShareFeatureEnabled()).toBe(false);

    const getItemSpy = vi.fn();
    const setItemSpy = vi.fn();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: getItemSpy,
        setItem: setItemSpy,
      },
    });

    const fetched = await fetchPublicShares();
    expect(fetched).toEqual({ shares: [] });
    await expect(savePublicShares({ shares: [] })).rejects.toThrow(/disabled/i);

    expect(getItemSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
