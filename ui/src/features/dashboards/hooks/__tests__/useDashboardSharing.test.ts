import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockCreatePublicShare = vi.fn();
const mockDeletePublicShare = vi.fn();

vi.mock('@/lib/api/publicShares', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/publicShares')>('@/lib/api/publicShares');
  return {
    ...actual,
    createPublicShare: (...args: unknown[]) => mockCreatePublicShare(...args),
    deletePublicShare: (...args: unknown[]) => mockDeletePublicShare(...args),
  };
});

import {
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
});
