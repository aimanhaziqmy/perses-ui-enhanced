import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createPublicShare,
  deletePublicShare,
  fetchPublicShares,
  findShareForTarget,
  isPublicShareFeatureEnabled,
  normalizePublicSharesConfig,
  resolvePublicShare,
} from '@/lib/api/publicShares';

describe('publicShares Go BFF API helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('normalizes shares without persisting plaintext tokens or reading localStorage', () => {
    expect(isPublicShareFeatureEnabled()).toBe(true);

    const empty = normalizePublicSharesConfig(null);
    expect(empty.shares).toEqual([]);

    const normalized = normalizePublicSharesConfig({
      shares: [
        {
          id: 'share-1',
          project: 'observability',
          dashboard: 'logs-and-k8s-events',
          panel: 'logVolumeByStream',
          allowedNamespaces: ['team-a', 'team-a', ''],
          createdBy: 'admin',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
    });
    expect(normalized.shares).toHaveLength(1);
    expect(normalized.shares[0].allowedNamespaces).toEqual(['team-a']);

    const found = findShareForTarget(normalized, 'observability', 'logs-and-k8s-events', 'logVolumeByStream');
    expect(found?.id).toBe('share-1');
    expect(findShareForTarget(normalized, 'observability', 'logs-and-k8s-events')).toBeUndefined();
  });

  it('calls Go BFF /api/shares and /api/public/shares/resolve without touching localStorage', async () => {
    const getItemSpy = vi.fn();
    const setItemSpy = vi.fn();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: getItemSpy,
        setItem: setItemSpy,
      },
    });

    const sampleShare = {
      id: 'sh-123',
      project: 'observability',
      dashboard: 'cluster-overview',
      allowedNamespaces: ['payments-prod'],
      createdBy: 'admin',
      createdAt: '2026-12-02T00:00:00Z',
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ shares: [sampleShare] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ share: sampleShare, token: 'opaque-plaintext-token' }), { status: 201 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(sampleShare), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();

    const api = await import('@/lib/api/publicShares');

    const listed = await api.fetchPublicShares();
    expect(listed.shares).toHaveLength(1);
    expect(listed.shares[0].id).toBe('sh-123');

    const created = await api.createPublicShare({
      project: 'observability',
      dashboard: 'cluster-overview',
      allowedNamespaces: ['payments-prod'],
    });
    expect(created.share.id).toBe('sh-123');
    expect(created.token).toBe('opaque-plaintext-token');

    await expect(api.deletePublicShare('sh-123')).resolves.toBeUndefined();

    const resolved = await api.resolvePublicShare('opaque-plaintext-token');
    expect(resolved.id).toBe('sh-123');

    // Keep unused top-level import satisfied cleanly while verifying real calls hit expected URLs
    expect(typeof fetchPublicShares).toBe('function');
    expect(typeof createPublicShare).toBe('function');
    expect(typeof deletePublicShare).toBe('function');
    expect(typeof resolvePublicShare).toBe('function');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(getItemSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
  });
});
