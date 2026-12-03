import { ThemeProvider } from '@mui/material/styles';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { setEnforcedNamespaces } from '@/lib/api/workspace';
import { createAppTheme } from '@/theme/appTheme';
import { HostsView } from '../HostsView';

describe('HostsView workspace isolation notice', () => {
  afterEach(() => {
    setEnforcedNamespaces(null);
  });

  it('renders an admin-plane notice when workspace namespace isolation is active', () => {
    setEnforcedNamespaces(['team-a']);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const theme = createAppTheme('dark');

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MemoryRouter,
          null,
          createElement(ThemeProvider, { theme }, createElement(HostsView)),
        ),
      ),
    );

    expect(html).toContain('Admin-plane view:');
    expect(html).toContain('namespace');
    expect(html).toContain('workspace namespace isolation');
  });
});
