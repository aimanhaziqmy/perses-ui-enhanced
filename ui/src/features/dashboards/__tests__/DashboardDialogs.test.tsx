import { ThemeProvider } from '@mui/material/styles';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { ForbiddenError, UnauthorizedError, UserFriendlyError, setActivePublicShareToken } from '@/lib/api/http';
import { createAppTheme } from '@/theme/appTheme';
import { DashboardDetailPanel } from '../DashboardDetailPanel';
import {
  ShareAllowedDatasourcesField,
  type ShareAllowedDatasourcesFieldProps,
  ShareNamespaceScopeField,
  type ShareNamespaceScopeFieldProps,
  parseShareNamespaceInput,
} from '../DashboardDialogs';

function renderNamespaceField(overrides: Partial<ShareNamespaceScopeFieldProps> = {}): string {
  const theme = createAppTheme('dark');
  const props: ShareNamespaceScopeFieldProps = {
    availableNamespaces: ['payments-prod', 'observability', 'orders-prod'],
    shareNamespaceScope: ['payments-prod'],
    onChangeShareNamespaceScope: vi.fn(),
    shareSaving: false,
    workspaceIsolationEnabled: true,
    shareTargetKey: 'observability/cluster-overview',
    ...overrides,
  };

  return renderToStaticMarkup(createElement(ThemeProvider, { theme }, createElement(ShareNamespaceScopeField, props)));
}

describe('parseShareNamespaceInput', () => {
  it('parses comma-separated namespaces, trims whitespace, ignores trailing commas, and deduplicates', () => {
    expect(parseShareNamespaceInput('ns-a, ns-b, ')).toEqual(['ns-a', 'ns-b']);
    expect(parseShareNamespaceInput(' ns-a , ns-b , ns-a ,, ')).toEqual(['ns-a', 'ns-b']);
    expect(parseShareNamespaceInput('   ')).toEqual([]);
  });
});

describe('ShareNamespaceScopeField rendering', () => {
  it('renders "All available namespaces (N)" when all availableNamespaces are selected', () => {
    const html = renderNamespaceField({
      availableNamespaces: ['payments-prod', 'observability', 'orders-prod'],
      shareNamespaceScope: ['payments-prod', 'observability', 'orders-prod'],
    });
    expect(html).toContain('All available namespaces (3)');
  });

  it('renders comma-joined selected namespaces when a subset is selected', () => {
    const html = renderNamespaceField({
      availableNamespaces: ['payments-prod', 'observability', 'orders-prod'],
      shareNamespaceScope: ['payments-prod', 'orders-prod'],
    });
    expect(html).toContain('payments-prod, orders-prod');
    expect(html).not.toContain('All available namespaces');
  });

  it('does not hide extra active-share namespaces not in availableNamespaces', () => {
    const html = renderNamespaceField({
      availableNamespaces: ['payments-prod', 'observability'],
      shareNamespaceScope: ['payments-prod', 'observability', 'legacy-ns'],
    });
    expect(html).toContain('payments-prod, observability, legacy-ns');
    expect(html).not.toContain('All available namespaces');
  });

  it('renders comma-separated TextField with helper text when availableNamespaces is empty', () => {
    const html = renderNamespaceField({
      availableNamespaces: [],
      shareNamespaceScope: ['ns-a', 'ns-b'],
    });
    expect(html).toContain('ns-a, ns-b');
    expect(html).toContain('comma-separated namespaces');
    expect(html).toContain('Wildcard * is disabled');
  });

  it('renders wildcard validation error helper text when input contains *', () => {
    const html = renderNamespaceField({
      availableNamespaces: [],
      shareNamespaceScope: ['ns-a', '*'],
    });
    expect(html).toContain('Wildcard * is not allowed for public shares.');
  });
});

function renderDatasourcesField(overrides: Partial<ShareAllowedDatasourcesFieldProps> = {}): string {
  const theme = createAppTheme('dark');
  const props: ShareAllowedDatasourcesFieldProps = {
    availableDatasources: ['prom-main', 'loki-prod', 'tempo-traces'],
    shareAllowedDatasources: [],
    onChangeShareAllowedDatasources: vi.fn(),
    shareSaving: false,
    ...overrides,
  };

  return renderToStaticMarkup(
    createElement(ThemeProvider, { theme }, createElement(ShareAllowedDatasourcesField, props)),
  );
}

describe('ShareAllowedDatasourcesField rendering', () => {
  it('renders "All project + global datasources" when selection is empty', () => {
    const html = renderDatasourcesField({ shareAllowedDatasources: [] });
    expect(html).toContain('All project + global datasources');
  });

  it('renders comma-joined selected datasources when a subset is selected', () => {
    const html = renderDatasourcesField({
      shareAllowedDatasources: ['prom-main', 'loki-prod'],
    });
    expect(html).toContain('prom-main, loki-prod');
  });

  it('preserves active-share datasources not present in availableDatasources', () => {
    const html = renderDatasourcesField({
      availableDatasources: ['prom-main'],
      shareAllowedDatasources: ['prom-main', 'legacy-ds'],
    });
    expect(html).toContain('prom-main, legacy-ds');
  });
});

describe('DashboardDetailPanel embed expired/revoked share error UX', () => {
  function renderDetailPanelError(error: Error, shareToken: string | null): string {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const theme = createAppTheme('dark');
    setActivePublicShareToken(shareToken);
    try {
      return renderToStaticMarkup(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(
            ThemeProvider,
            { theme },
            createElement(DashboardDetailPanel, {
              isEmbed: true,
              isFullscreen: false,
              embedPanelKey: '',
              embedBare: false,
              workspaceScopeKey: '',
              projects: undefined,
              selectedProject: 'obs',
              dashboards: undefined,
              loadingDashboards: false,
              dashboardsError: null,
              loadingActiveDashboard: false,
              activeDashboardError: error,
              displayedDashboard: undefined,
              userPreferenceTimezone: 'UTC',
              startInEditMode: false,
              canManageDashboards: () => false,
              onOpenCreateProject: vi.fn(),
              onOpenCreateDashboard: vi.fn(),
              onBackToList: vi.fn(),
              onOpenShareModal: vi.fn(),
              onSaveDashboard: vi.fn(),
            }),
          ),
        ),
      );
    } finally {
      setActivePublicShareToken(null);
    }
  }

  it('renders clear expired/revoked/invalid message for 401/403/404 share errors in embed mode', () => {
    const html401 = renderDetailPanelError(
      new UnauthorizedError('This public share link has expired, been revoked, or is invalid.'),
      'tok-expired',
    );
    expect(html401).toContain('This public share link has expired, been revoked, or is invalid.');
    expect(html401).not.toContain('Perses session expired or unauthenticated');

    const html404 = renderDetailPanelError(new UserFriendlyError('HTTP 404', 404), 'tok-missing');
    expect(html404).toContain('This public share link has expired, been revoked, or is invalid.');

    const html403 = renderDetailPanelError(new ForbiddenError('share violates workspace isolation policy'), 'tok-iso');
    expect(html403).toContain('This public share link has expired, been revoked, or is invalid.');
  });
});
