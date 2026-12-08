import { ThemeProvider } from '@mui/material/styles';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import type { PublicShareEntry, PublicSharesConfig } from '@/lib/api/publicShares';
import { queryKeys } from '@/lib/api/queryKeys';
import { createAppTheme } from '@/theme/appTheme';
import {
  PublicSharesTab,
  applyRotatedShareToConfig,
  buildRotatedShareEmbedUrl,
  buildShareDashboardPath,
  getPublicShareStatus,
  sortPublicShares,
} from '../PublicSharesTab';

function renderPublicSharesTab(canEdit: boolean, sharesData?: PublicSharesConfig): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (sharesData) {
    qc.setQueryData(queryKeys.publicShares, sharesData);
  }
  const theme = createAppTheme('dark');

  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(
        MemoryRouter,
        null,
        createElement(ThemeProvider, { theme }, createElement(PublicSharesTab, { canEdit })),
      ),
    ),
  );
}

describe('PublicSharesTab helpers and SSR rendering', () => {
  it('determines active vs expired status accurately', () => {
    const nowMs = Date.parse('2026-12-08T12:00:00Z');
    expect(getPublicShareStatus({}, nowMs)).toBe('active');
    expect(getPublicShareStatus({ expiresAt: 'invalid-date' }, nowMs)).toBe('active');
    expect(getPublicShareStatus({ expiresAt: '2026-12-08T13:00:00Z' }, nowMs)).toBe('active');
    expect(getPublicShareStatus({ expiresAt: '2026-12-08T12:00:00Z' }, nowMs)).toBe('expired');
    expect(getPublicShareStatus({ expiresAt: '2026-12-07T00:00:00Z' }, nowMs)).toBe('expired');
  });

  it('builds encoded dashboard paths and sorts shares newest first', () => {
    expect(buildShareDashboardPath({ project: 'obs prod', dashboard: 'cluster/overview' })).toBe(
      '/dashboards?project=obs+prod&dashboard=cluster%2Foverview',
    );
    expect(
      buildRotatedShareEmbedUrl(
        { project: 'obs', dashboard: 'cluster-overview', panel: 'cpuUsage' },
        'tok-xyz',
        'https://perses.example.com',
      ),
    ).toBe('https://perses.example.com/embed/projects/obs/dashboards/cluster-overview?panel=cpuUsage&share=tok-xyz');

    const shares: PublicShareEntry[] = [
      {
        id: 'sh-old',
        project: 'obs',
        dashboard: 'd1',
        allowedNamespaces: ['team-a'],
        createdBy: 'admin',
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'sh-new',
        project: 'obs',
        dashboard: 'd2',
        allowedNamespaces: ['team-b'],
        createdBy: 'admin',
        createdAt: '2026-12-05T00:00:00Z',
      },
    ];
    expect(sortPublicShares(shares).map((s) => s.id)).toEqual(['sh-new', 'sh-old']);
  });

  it('renders admin-required notice when canEdit is false', () => {
    const html = renderPublicSharesTab(false);
    expect(html).toContain('403 — Admin Access Required');
    expect(html).toContain('Only site admins can list or revoke public dashboard shares.');
  });

  it('renders active and expired shares with metadata, status chips, and accessible actions', () => {
    const html = renderPublicSharesTab(true, {
      shares: [
        {
          id: 'sh-active-1',
          project: 'observability',
          dashboard: 'cluster-overview',
          panel: 'cpuUsage',
          label: 'NOC TV',
          allowedNamespaces: ['payments-prod'],
          allowedDatasources: ['prom-main', 'loki-prod'],
          createdBy: 'admin',
          createdAt: '2026-12-05T10:00:00Z',
          expiresAt: '2099-01-01T00:00:00Z',
        },
        {
          id: 'sh-expired-2',
          project: 'observability',
          dashboard: 'logs-overview',
          allowedNamespaces: ['orders-prod'],
          createdBy: 'alice',
          createdAt: '2026-12-01T10:00:00Z',
          expiresAt: '2020-01-01T00:00:00Z',
        },
      ],
    });

    expect(html).toContain('sh-active-1');
    expect(html).toContain('NOC TV');
    expect(html).toContain('observability / cluster-overview');
    expect(html).toContain('Panel: cpuUsage');
    expect(html).toContain('payments-prod');
    expect(html).toContain('prom-main');
    expect(html).toContain('loki-prod');
    expect(html).toContain('Active');
    expect(html).toContain('sh-expired-2');
    expect(html).toContain('orders-prod');
    expect(html).toContain('All project + global');
    expect(html).toContain('Expired');
    expect(html).toContain('aria-label="Rotate share sh-active-1"');
    expect(html).toContain('aria-label="Revoke share sh-active-1"');
    expect(html).toContain('aria-label="Copy dashboard URL for share sh-active-1"');
    expect(html).toContain('aria-label="Open dashboard observability/cluster-overview"');
    expect(html).toContain('Total: 2');
    expect(html).toContain('Active: 1');
    expect(html).toContain('Expired: 1');
  });

  it('renders empty state when no shares exist', () => {
    const html = renderPublicSharesTab(true, { shares: [] });
    expect(html).toContain('No public shares have been created yet.');
  });

  it('updates query cache cleanly when a share is rotated (same or changed ID)', () => {
    const shareA: PublicShareEntry = {
      id: 'sh-1',
      project: 'obs',
      dashboard: 'd1',
      label: 'NOC TV',
      allowedNamespaces: ['ns-a'],
      allowedDatasources: ['prom-main'],
      createdBy: 'admin',
      createdAt: '2026-12-01T00:00:00Z',
    };
    const shareB: PublicShareEntry = {
      id: 'sh-2',
      project: 'obs',
      dashboard: 'd2',
      allowedNamespaces: ['ns-b'],
      createdBy: 'admin',
      createdAt: '2026-12-02T00:00:00Z',
    };

    expect(applyRotatedShareToConfig(undefined, shareA)).toEqual({ shares: [shareA] });

    const rotatedSameId = { ...shareA, createdAt: '2026-12-08T00:00:00Z' };
    expect(applyRotatedShareToConfig({ shares: [shareA, shareB] }, rotatedSameId, 'sh-1')).toEqual({
      shares: [rotatedSameId, shareB],
    });

    const rotatedNewId = { ...shareA, id: 'sh-1-new' };
    expect(applyRotatedShareToConfig({ shares: [shareA, shareB] }, rotatedNewId, 'sh-1')).toEqual({
      shares: [rotatedNewId, shareB],
    });
  });
});
