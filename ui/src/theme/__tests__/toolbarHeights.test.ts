import { ThemeProvider } from '@mui/material/styles';
import { ChartsProvider } from '@perses-dev/components';
import { PluginRegistry, type PluginLoader } from '@perses-dev/plugin-system';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryParamProvider } from 'use-query-params';
import { ReactRouter6Adapter } from 'use-query-params/adapters/react-router-6';
import { describe, expect, it } from 'vitest';

import { ExploreView } from '@/features/metrics-explore/ExploreView';
import { queryKeys } from '@/lib/api/queryKeys';
import { buildAppThemeOptions } from '../appTheme';
import { createPersesChartsTheme, createPersesTheme } from '../persesTheme';

describe('unified 34px toolbar control theme defaults', () => {
  it.each(['light', 'dark'] as const)(
    'applies 34px height to small single-line controls while excluding multiline inputs (%s mode)',
    (mode) => {
      const opts = buildAppThemeOptions(mode);
      const components = opts.components!;

      const outlinedRoot = components.MuiOutlinedInput!.styleOverrides!.root as (props: {
        ownerState: { size?: string; multiline?: boolean };
      }) => Record<string, unknown>;
      expect(outlinedRoot({ ownerState: { size: 'small', multiline: false } })).toEqual({ height: 34 });
      expect(outlinedRoot({ ownerState: { size: 'small', multiline: true } })).toEqual({});
      expect(outlinedRoot({ ownerState: { size: 'medium', multiline: false } })).toEqual({});

      const inputSizeSmall = components.MuiOutlinedInput!.styleOverrides!.inputSizeSmall as (props: {
        ownerState: { multiline?: boolean };
      }) => Record<string, unknown>;
      expect(inputSizeSmall({ ownerState: { multiline: false } })).toMatchObject({
        paddingTop: 5,
        paddingBottom: 5,
      });
      expect(inputSizeSmall({ ownerState: { multiline: true } })).toEqual({});

      const selectStyle = components.MuiSelect!.styleOverrides!.select as (props: {
        ownerState: { size?: string };
      }) => Record<string, unknown>;
      expect(selectStyle({ ownerState: { size: 'small' } })).toMatchObject({
        minHeight: 'unset',
        paddingTop: 5,
        paddingBottom: 5,
      });
      expect(selectStyle({ ownerState: { size: 'medium' } })).toEqual({});

      expect(components.MuiButton!.styleOverrides!.sizeSmall).toMatchObject({ height: 34 });
      expect(components.MuiIconButton!.styleOverrides!.sizeSmall).toMatchObject({ width: 34, height: 34 });
      expect(components.MuiToggleButton!.styleOverrides!.sizeSmall).toMatchObject({ height: 34 });
    },
  );

  it('wraps ExploreToolbar in a Card inside ExploreView', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(queryKeys.projects, []);
    qc.setQueryData(queryKeys.globalDatasources, [
      {
        kind: 'GlobalDatasource',
        metadata: { name: 'PrometheusDemo' },
        spec: { default: true, plugin: { kind: 'PrometheusDatasource', spec: { directUrl: 'http://localhost:9090' } } },
      },
    ]);

    const mockPluginLoader: PluginLoader = {
      getInstalledPlugins: async () => [],
      importPluginModule: async () => ({}),
    };
    const theme = createPersesTheme('light');
    const chartsTheme = createPersesChartsTheme(theme, 'light');

    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MemoryRouter,
          null,
          createElement(QueryParamProvider, {
            adapter: ReactRouter6Adapter,
            children: createElement(
              ThemeProvider,
              { theme },
              createElement(
                ChartsProvider,
                { chartsTheme },
                createElement(
                  PluginRegistry,
                  { pluginLoader: mockPluginLoader },
                  createElement(ExploreView),
                ),
              ),
            ),
          }),
        ),
      ),
    );

    expect(html).toContain('MuiCard-root');
    expect(html).toContain('data-testid="explore-toolbar"');
    expect(html.indexOf('MuiCard-root')).toBeLessThan(html.indexOf('data-testid="explore-toolbar"'));
    expect(html).toContain('Explore Plugins');
    expect(html).toContain('Datasource Scope');
  });
});
