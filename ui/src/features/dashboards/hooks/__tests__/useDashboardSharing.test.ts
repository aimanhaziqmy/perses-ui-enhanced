import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCreatePublicShare = vi.fn();
const mockDeletePublicShare = vi.fn();
const mockRotatePublicShare = vi.fn();

vi.mock('@/lib/api/publicShares', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/publicShares')>('@/lib/api/publicShares');
  return {
    ...actual,
    createPublicShare: (...args: unknown[]) => mockCreatePublicShare(...args),
    deletePublicShare: (...args: unknown[]) => mockDeletePublicShare(...args),
    rotatePublicShare: (...args: unknown[]) => mockRotatePublicShare(...args),
  };
});

import {
  computeShareExpiresAt,
  hasShareSettingsChanged,
  normalizeShareDatasources,
  normalizeShareNamespaceScopes,
  publishDashboardPublicShare,
  resolveInitialShareNamespaceScope,
  validateShareNamespaceScope,
} from '../useDashboardSharing';

const EXPECTED_VALIDATION_ERROR =
  'Select at least one explicit namespace before publishing (wildcard * is not allowed).';

describe('normalizeShareNamespaceScopes', () => {
  it('trims, drops empty items, and deduplicates namespaces', () => {
    expect(normalizeShareNamespaceScopes([' payments-prod ', '', 'observability', 'payments-prod', '  '])).toEqual([
      'payments-prod',
      'observability',
    ]);
  });
});

describe('validateShareNamespaceScope', () => {
  it('rejects empty or whitespace-only namespace scopes', () => {
    expect(validateShareNamespaceScope([])).toBe(EXPECTED_VALIDATION_ERROR);
    expect(validateShareNamespaceScope([''])).toBe(EXPECTED_VALIDATION_ERROR);
    expect(validateShareNamespaceScope(['   ', ''])).toBe(EXPECTED_VALIDATION_ERROR);
  });

  it('rejects wildcard * and __no_workspace__ in any element', () => {
    expect(validateShareNamespaceScope(['*'])).toBe(EXPECTED_VALIDATION_ERROR);
    expect(validateShareNamespaceScope([' * '])).toBe(EXPECTED_VALIDATION_ERROR);
    expect(validateShareNamespaceScope(['payments-prod', '*'])).toBe(EXPECTED_VALIDATION_ERROR);
    expect(validateShareNamespaceScope(['payments-*'])).toBe(EXPECTED_VALIDATION_ERROR);
    expect(validateShareNamespaceScope(['__no_workspace__'])).toBe(EXPECTED_VALIDATION_ERROR);
    expect(validateShareNamespaceScope(['payments-prod', '__no_workspace__'])).toBe(EXPECTED_VALIDATION_ERROR);
  });

  it('accepts single and multiple explicit tenant namespace scopes', () => {
    expect(validateShareNamespaceScope(['payments-prod'])).toBeNull();
    expect(validateShareNamespaceScope([' observability ', 'payments-prod'])).toBeNull();
  });
});

describe('resolveInitialShareNamespaceScope', () => {
  it('never returns wildcard * or __no_workspace__ even when an existing share had them', () => {
    expect(resolveInitialShareNamespaceScope(['*'], ['payments-prod'])).toEqual(['payments-prod']);
    expect(resolveInitialShareNamespaceScope(['__no_workspace__'], ['payments-prod'])).toEqual(['payments-prod']);
    expect(resolveInitialShareNamespaceScope(['*'], [])).toEqual([]);
    expect(resolveInitialShareNamespaceScope(['*', 'observability'], ['payments-prod'])).toEqual(['observability']);
  });

  it('preserves all valid namespaces from an existing active share instead of collapsing to [0]', () => {
    expect(
      resolveInitialShareNamespaceScope(['observability', 'payments-prod', 'orders-prod'], ['payments-prod']),
    ).toEqual(['observability', 'payments-prod', 'orders-prod']);
    expect(resolveInitialShareNamespaceScope([' observability ', 'observability', ''], ['payments-prod'])).toEqual([
      'observability',
    ]);
  });

  it('falls back to availableNamespaces[0] when there is no active share', () => {
    expect(resolveInitialShareNamespaceScope([], ['payments-prod', 'observability'])).toEqual(['payments-prod']);
    expect(resolveInitialShareNamespaceScope(undefined, ['payments-prod'])).toEqual(['payments-prod']);
    expect(resolveInitialShareNamespaceScope(undefined, [])).toEqual([]);
  });
});

describe('publishDashboardPublicShare', () => {
  beforeEach(() => {
    mockCreatePublicShare.mockReset();
    mockDeletePublicShare.mockReset();
    mockRotatePublicShare.mockReset();
  });

  it('sends all selected namespaces in allowedNamespaces (trimmed and deduplicated)', async () => {
    mockCreatePublicShare.mockResolvedValue({
      share: {
        id: 'sh-1',
        project: 'obs',
        dashboard: 'cluster-overview',
        allowedNamespaces: ['payments-prod', 'observability'],
        createdBy: 'admin',
        createdAt: '2026-12-08T00:00:00Z',
      },
      token: 'tok-123',
    });

    const result = await publishDashboardPublicShare({
      project: 'obs',
      dashboard: 'cluster-overview',
      shareNamespaceScope: [' payments-prod ', 'observability', 'payments-prod'],
    });

    expect(mockDeletePublicShare).not.toHaveBeenCalled();
    expect(mockCreatePublicShare).toHaveBeenCalledWith({
      project: 'obs',
      dashboard: 'cluster-overview',
      panel: undefined,
      allowedNamespaces: ['payments-prod', 'observability'],
    });
    expect(result).toEqual({ id: 'sh-1', token: 'tok-123' });
  });

  it('deletes existing share and preserves all namespaces when regenerating a link', async () => {
    mockDeletePublicShare.mockResolvedValue(undefined);
    mockCreatePublicShare.mockResolvedValue({
      share: {
        id: 'sh-2',
        project: 'obs',
        dashboard: 'cluster-overview',
        allowedNamespaces: ['payments-prod', 'observability', 'orders-prod'],
        createdBy: 'admin',
        createdAt: '2026-12-08T00:00:00Z',
      },
      token: 'tok-456',
    });

    const preserved = resolveInitialShareNamespaceScope(
      ['payments-prod', 'observability', 'orders-prod'],
      ['payments-prod', 'observability', 'orders-prod'],
    );
    const result = await publishDashboardPublicShare({
      project: 'obs',
      dashboard: 'cluster-overview',
      panel: 'cpu',
      shareNamespaceScope: preserved,
      activePublicShareId: 'sh-old',
    });

    expect(mockDeletePublicShare).toHaveBeenCalledWith('sh-old');
    expect(mockCreatePublicShare).toHaveBeenCalledWith({
      project: 'obs',
      dashboard: 'cluster-overview',
      panel: 'cpu',
      allowedNamespaces: ['payments-prod', 'observability', 'orders-prod'],
    });
    expect(result).toEqual({ id: 'sh-2', token: 'tok-456' });
  });

  it('rejects wildcard * and empty scope without calling API', async () => {
    await expect(
      publishDashboardPublicShare({
        project: 'obs',
        dashboard: 'cluster-overview',
        shareNamespaceScope: [],
      }),
    ).rejects.toThrow(EXPECTED_VALIDATION_ERROR);

    await expect(
      publishDashboardPublicShare({
        project: 'obs',
        dashboard: 'cluster-overview',
        shareNamespaceScope: ['payments-prod', '*'],
      }),
    ).rejects.toThrow(EXPECTED_VALIDATION_ERROR);

    expect(mockDeletePublicShare).not.toHaveBeenCalled();
    expect(mockCreatePublicShare).not.toHaveBeenCalled();
  });

  it('uses atomic rotatePublicShare when activePublicShare settings have not changed', async () => {
    const activeShare = {
      id: 'sh-existing',
      project: 'obs',
      dashboard: 'cluster-overview',
      label: 'NOC TV',
      allowedNamespaces: ['payments-prod', 'observability'],
      allowedDatasources: ['prom-main'],
      createdBy: 'admin',
      createdAt: '2026-12-01T00:00:00Z',
      expiresAt: '2026-12-15T00:00:00Z',
    };
    mockRotatePublicShare.mockResolvedValue({
      share: activeShare,
      token: 'rotated-tok-789',
    });

    const result = await publishDashboardPublicShare({
      project: 'obs',
      dashboard: 'cluster-overview',
      label: '  NOC TV  ',
      allowedDatasources: ['prom-main'],
      expiresAt: activeShare.expiresAt,
      expirationPreset: 'keep',
      shareNamespaceScope: ['observability', 'payments-prod'],
      activePublicShare: activeShare,
    });

    expect(mockRotatePublicShare).toHaveBeenCalledWith('sh-existing');
    expect(mockDeletePublicShare).not.toHaveBeenCalled();
    expect(mockCreatePublicShare).not.toHaveBeenCalled();
    expect(result).toEqual({ id: 'sh-existing', token: 'rotated-tok-789' });
  });

  it('replaces share when label, allowedDatasources, or expiration changed', async () => {
    const activeShare = {
      id: 'sh-existing',
      project: 'obs',
      dashboard: 'cluster-overview',
      label: 'NOC TV',
      allowedNamespaces: ['payments-prod'],
      allowedDatasources: ['prom-main'],
      createdBy: 'admin',
      createdAt: '2026-12-01T00:00:00Z',
    };
    mockDeletePublicShare.mockResolvedValue(undefined);
    mockCreatePublicShare.mockResolvedValue({
      share: {
        ...activeShare,
        id: 'sh-replaced',
        label: 'Customer Portal',
        allowedDatasources: ['prom-main', 'loki-prod'],
        expiresAt: '2026-12-15T00:00:00Z',
      },
      token: 'replaced-tok-999',
    });

    const result = await publishDashboardPublicShare({
      project: 'obs',
      dashboard: 'cluster-overview',
      label: 'Customer Portal',
      allowedDatasources: ['prom-main', 'loki-prod', 'prom-main'],
      expiresAt: '2026-12-15T00:00:00Z',
      expirationPreset: '7d',
      shareNamespaceScope: ['payments-prod'],
      activePublicShare: activeShare,
    });

    expect(mockRotatePublicShare).not.toHaveBeenCalled();
    expect(mockDeletePublicShare).toHaveBeenCalledWith('sh-existing');
    expect(mockCreatePublicShare).toHaveBeenCalledWith({
      project: 'obs',
      dashboard: 'cluster-overview',
      panel: undefined,
      label: 'Customer Portal',
      allowedNamespaces: ['payments-prod'],
      allowedDatasources: ['prom-main', 'loki-prod'],
      expiresAt: '2026-12-15T00:00:00Z',
    });
    expect(result).toEqual({ id: 'sh-replaced', token: 'replaced-tok-999' });
  });
});

describe('share v2 helpers (datasources, expiration, change detection)', () => {
  it('normalizes allowedDatasources by trimming and deduplicating', () => {
    expect(normalizeShareDatasources([' prom-main ', '', 'loki', 'prom-main'])).toEqual(['prom-main', 'loki']);
  });

  it('computes ISO expiration timestamps from presets', () => {
    const baseMs = Date.parse('2026-12-08T00:00:00.000Z');
    expect(computeShareExpiresAt('never', undefined, baseMs)).toBeUndefined();
    expect(computeShareExpiresAt('24h', undefined, baseMs)).toBe('2026-12-09T00:00:00.000Z');
    expect(computeShareExpiresAt('7d', undefined, baseMs)).toBe('2026-12-15T00:00:00.000Z');
    expect(computeShareExpiresAt('30d', undefined, baseMs)).toBe('2027-01-07T00:00:00.000Z');
    expect(computeShareExpiresAt('keep', '2026-12-20T00:00:00.000Z', baseMs)).toBe('2026-12-20T00:00:00.000Z');
  });

  it('detects whether share settings changed accurately', () => {
    const baseShare = {
      id: 'sh-1',
      project: 'obs',
      dashboard: 'dash',
      label: 'NOC',
      allowedNamespaces: ['ns-a', 'ns-b'],
      allowedDatasources: ['ds-1'],
      createdBy: 'admin',
      createdAt: '2026-12-08T00:00:00Z',
      expiresAt: '2026-12-15T00:00:00Z',
    };

    expect(
      hasShareSettingsChanged(baseShare, {
        allowedNamespaces: ['ns-b', 'ns-a'],
        allowedDatasources: ['ds-1'],
        label: 'NOC',
        expirationPreset: 'keep',
      }),
    ).toBe(false);

    expect(
      hasShareSettingsChanged(baseShare, {
        allowedNamespaces: ['ns-a', 'ns-b'],
        allowedDatasources: [],
        label: 'NOC',
        expirationPreset: 'keep',
      }),
    ).toBe(true);

    expect(
      hasShareSettingsChanged(baseShare, {
        allowedNamespaces: ['ns-a', 'ns-b'],
        allowedDatasources: ['ds-1'],
        label: 'NOC',
        expirationPreset: '30d',
      }),
    ).toBe(true);
  });
});
