import { ThemeProvider } from '@mui/material/styles';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { createAppTheme } from '@/theme/appTheme';
import {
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
