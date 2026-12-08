import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createPublicShare,
  deletePublicShare,
  fetchPublicShares,
  findShareForTarget,
  isPublicShareFeatureEnabled,
  normalizePublicSharesConfig,
  resolvePublicShare,
  rotatePublicShare,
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
          label: '  NOC Wallboard  ',
          allowedNamespaces: ['team-a', 'team-a', ''],
          allowedDatasources: [' prom-main ', 'loki-prod', 'prom-main', ''],
          createdBy: 'admin',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
    });
    expect(normalized.shares).toHaveLength(1);
    expect(normalized.shares[0].label).toBe('NOC Wallboard');
    expect(normalized.shares[0].allowedNamespaces).toEqual(['team-a']);
    expect(normalized.shares[0].allowedDatasources).toEqual(['prom-main', 'loki-prod']);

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
      label: 'NOC TV',
      allowedNamespaces: ['payments-prod'],
      allowedDatasources: ['prom-main'],
      createdBy: 'admin',
      createdAt: '2026-12-02T00:00:00Z',
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ shares: [sampleShare] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ share: sampleShare, token: 'opaque-plaintext-token' }), { status: 201 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ share: sampleShare, token: 'rotated-plaintext-token' }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(sampleShare), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();

    const api = await import('@/lib/api/publicShares');

    const listed = await api.fetchPublicShares();
    expect(listed.shares).toHaveLength(1);
    expect(listed.shares[0].id).toBe('sh-123');
    expect(listed.shares[0].allowedDatasources).toEqual(['prom-main']);

    const created = await api.createPublicShare({
      project: 'observability',
      dashboard: 'cluster-overview',
      label: '  NOC TV  ',
      allowedNamespaces: ['payments-prod', 'payments-prod'],
      allowedDatasources: [' prom-main ', '', 'prom-main'],
    });
    expect(created.share.id).toBe('sh-123');
    expect(created.token).toBe('opaque-plaintext-token');
    const createBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(createBody).toEqual({
      project: 'observability',
      dashboard: 'cluster-overview',
      label: 'NOC TV',
      allowedNamespaces: ['payments-prod'],
      allowedDatasources: ['prom-main'],
    });

    const rotated = await api.rotatePublicShare('sh-123');
    expect(rotated.share.id).toBe('sh-123');
    expect(rotated.token).toBe('rotated-plaintext-token');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/shares/sh-123/rotate');
    expect(fetchMock.mock.calls[2][1]?.method).toBe('POST');

    await expect(api.deletePublicShare('sh-123')).resolves.toBeUndefined();

    const resolved = await api.resolvePublicShare('opaque-plaintext-token');
    expect(resolved.id).toBe('sh-123');

    // Keep unused top-level import satisfied cleanly while verifying real calls hit expected URLs
    expect(typeof fetchPublicShares).toBe('function');
    expect(typeof createPublicShare).toBe('function');
    expect(typeof rotatePublicShare).toBe('function');
    expect(typeof deletePublicShare).toBe('function');
    expect(typeof resolvePublicShare).toBe('function');
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(getItemSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
  });

  it('throws share-specific message on 401 for resolvePublicShare or when activePublicShareToken is set', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('share token expired', { status: 401 }))
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.resetModules();

    const api = await import('@/lib/api/publicShares');
    const http = await import('@/lib/api/http');

    await expect(api.resolvePublicShare('expired-token')).rejects.toThrow(
      'This public share link has expired, been revoked, or is invalid.',
    );

    http.setActivePublicShareToken('active-share-token');
    await expect(http.apiGetJson('/api/v1/projects/obs/dashboards/d1')).rejects.toThrow(
      'This public share link has expired, been revoked, or is invalid.',
    );

    http.setActivePublicShareToken(null);
    await expect(http.apiGetJson('/api/v1/projects/obs/dashboards/d1')).rejects.toThrow(
      'Perses session expired or unauthenticated',
    );
  });
});
