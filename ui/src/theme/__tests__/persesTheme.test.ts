import { Alert, Dialog, Menu, MenuItem, createTheme } from '@mui/material';
import { ThemeProvider, alpha } from '@mui/material/styles';
import { ChartsProvider } from '@perses-dev/components';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { JsonViewer } from '@/components/ui/JsonViewer';
import { buildUsageHistogram } from '@/features/hosts/HostCharts';
import { HostsView, usageColor } from '@/features/hosts/HostsView';
import { LogDetailDrawer } from '@/features/logs/LogDetailDrawer';
import { LOG_LEVEL_META } from '@/features/logs/LogsHistogramChart';
import { LEVEL_META, LevelBadge } from '@/features/logs/logsExplorerHelpers';
import { QueryHistoryDrawer } from '@/features/logs/components/QueryHistoryDrawer';
import { TraceDetailDrawer } from '@/features/traces/TraceDetailDrawer';
import type { TraceSpan } from '@/features/traces/api/traces';
import type { DatasourceTarget } from '@/lib/api/datasources';
import type { LogLevel } from '@/lib/api/logs';
import type { LiveHostRecord } from '@/lib/api/metrics';
import { queryKeys } from '@/lib/api/queryKeys';
import {
  SEVERITY_TOKENS,
  THRESHOLD_TOKENS,
  createPersesChartsTheme,
  createPersesTheme,
  getThresholdTokens,
  type ThemeMode,
} from '../persesTheme';

function parseHexColor(hex: string): [number, number, number] {
  const normalized = hex.trim();
  const match = /^#([0-9a-fA-F]{6})$/.exec(normalized);
  if (!match) {
    throw new Error(`Expected 6-digit hex color, got "${hex}"`);
  }
  const intVal = parseInt(match[1], 16);
  return [(intVal >> 16) & 255, (intVal >> 8) & 255, intVal & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(colorA: string, colorB: string): number {
  const lumA = relativeLuminance(colorA);
  const lumB = relativeLuminance(colorB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function blendOver(fgHex: string, opacity: number, bgHex: string): string {
  const [fr, fg, fb] = parseHexColor(fgHex);
  const [br, bg, bb] = parseHexColor(bgHex);
  const r = Math.round(fr * opacity + br * (1 - opacity));
  const g = Math.round(fg * opacity + bg * (1 - opacity));
  const b = Math.round(fb * opacity + bb * (1 - opacity));
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const MODES: ThemeMode[] = ['light', 'dark'];
const SEMANTIC_KEYS = ['primary', 'secondary', 'info', 'success', 'warning', 'error'] as const;

describe('createPersesTheme', () => {
  it.each(MODES)('defines typography.h5, h6, and non-uppercase subtitle2 in %s mode', (mode) => {
    const theme = createPersesTheme(mode);

    expect(theme.typography.h5).toBeDefined();
    expect(typeof theme.typography.h5).toBe('object');
    expect(theme.typography.h5).not.toBeNull();
    expect(theme.typography.h5.textTransform).toBe('none');

    expect(theme.typography.h6).toBeDefined();
    expect(typeof theme.typography.h6).toBe('object');
    expect(theme.typography.h6).not.toBeNull();
    expect(theme.typography.h6.textTransform).toBe('none');

    expect(theme.typography.subtitle2).toBeDefined();
    expect(theme.typography.subtitle2.textTransform).not.toBe('uppercase');
    expect(theme.typography.subtitle2.textTransform).toBe('none');
  });

  it.each(MODES)('overrides Drawer, Dialog, Popover, and Menu paper surfaces to bgSurface in %s mode', (mode) => {
    const theme = createPersesTheme(mode);
    const expectedBg = theme.palette.surface.bgSurface;

    for (const componentKey of ['MuiDrawer', 'MuiDialog', 'MuiPopover', 'MuiMenu'] as const) {
      const paperOverride = theme.components?.[componentKey]?.styleOverrides?.paper as
        | { backgroundColor?: string; backgroundImage?: string }
        | undefined;
      expect(paperOverride).toBeDefined();
      expect(typeof paperOverride).toBe('object');
      expect(paperOverride?.backgroundColor).toBe(expectedBg);
      expect(paperOverride?.backgroundColor).not.toBe('#2A2E42');
      expect(paperOverride?.backgroundImage).toBe('none');
    }
  });

  it.each(MODES)('overrides Perses secondary and info defaults and satisfies WCAG AA contrast in %s mode', (mode) => {
    const theme = createPersesTheme(mode);

    expect(theme.palette.secondary.dark).not.toBe('#FFFFFF');
    expect(theme.palette.secondary.light).not.toBe('#FFFFFF');
    expect(theme.palette.secondary.dark).not.toBe('#151721');
    expect(theme.palette.info.main).not.toBe('#1473E6');

    for (const key of SEMANTIC_KEYS) {
      const colorGroup = theme.palette[key];
      expect(colorGroup.main).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(colorGroup.light).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(colorGroup.dark).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(colorGroup.contrastText).toMatch(/^#[0-9A-Fa-f]{6}$/);

      const ratio = contrastRatio(colorGroup.main, colorGroup.contrastText);
      expect(ratio, `${mode} palette.${key} (${colorGroup.main} on ${colorGroup.contrastText})`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(MODES)('prevents MuiPaper borderSubtle from bleeding into MuiAlert in %s mode', (mode) => {
    const theme = createPersesTheme(mode);
    const alertRoot = theme.components?.MuiAlert?.styleOverrides?.root as
      | { border?: string; boxShadow?: string }
      | undefined;

    expect(alertRoot?.border).toBe('none');
    expect(alertRoot?.boxShadow).toBe('none');

    for (const severity of ['info', 'success', 'warning', 'error'] as const) {
      const html = renderToStaticMarkup(
        createElement(
          ThemeProvider,
          { theme },
          createElement(Alert, { severity }, `Theme ${severity} alert`),
        ),
      );
      expect(html).toContain(`Theme ${severity} alert`);
      expect(html).toContain('border:none');
      expect(html).toContain('box-shadow:none');
    }

    const outlinedHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme },
        createElement(Alert, { severity: 'error', variant: 'outlined' }, 'Outlined alert check'),
      ),
    );
    expect(outlinedHtml).toContain('Outlined alert check');
    expect(outlinedHtml).toContain(`border:1px solid ${theme.palette.error.main}`);
  });

  it('renders dark Dialog and Menu papers with bgSurface and without #2A2E42 leakage', () => {
    const baseTheme = createPersesTheme('dark');
    const ssrTheme = createTheme(baseTheme, {
      components: {
        MuiModal: {
          defaultProps: {
            disablePortal: true,
          },
        },
        MuiPopover: {
          defaultProps: {
            disablePortal: true,
          },
        },
      },
    });

    const dialogHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: ssrTheme },
        createElement(Dialog, { open: true }, 'Dark dialog body'),
      ),
    );
    expect(dialogHtml).toContain('Dark dialog body');
    expect(dialogHtml).toContain(`background-color:${baseTheme.palette.surface.bgSurface}`);
    expect(dialogHtml).not.toContain('#2A2E42');

    const menuHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: ssrTheme },
        createElement(
          Menu,
          { open: true, anchorReference: 'anchorPosition', anchorPosition: { top: 0, left: 0 } },
          createElement(MenuItem, null, 'Menu action'),
        ),
      ),
    );
    expect(menuHtml).toContain('Menu action');
    expect(menuHtml).toContain(`background-color:${baseTheme.palette.surface.bgSurface}`);
    expect(menuHtml).not.toContain('#2A2E42');
  });

  it('provides threshold tokens aligned across light/dark modes, HostCharts, and HostsView', () => {
    for (const mode of MODES) {
      const theme = createPersesTheme(mode);
      expect(theme.palette.thresholds).toEqual(getThresholdTokens(mode));
      expect(theme.palette.thresholds).toEqual(THRESHOLD_TOKENS[mode]);

      const buckets = buildUsageHistogram([null, 10, 30, 50, 70, 90], theme.palette.thresholds);
      expect(buckets.map((b) => b.color)).toEqual([
        THRESHOLD_TOKENS[mode].unknown,
        THRESHOLD_TOKENS[mode].low,
        THRESHOLD_TOKENS[mode].moderate,
        THRESHOLD_TOKENS[mode].healthy,
        THRESHOLD_TOKENS[mode].warning,
        THRESHOLD_TOKENS[mode].critical,
      ]);

      expect(usageColor(null, theme.palette.thresholds)).toBe(THRESHOLD_TOKENS[mode].unknown);
      expect(usageColor(Number.NaN, theme.palette.thresholds)).toBe(THRESHOLD_TOKENS[mode].unknown);
      expect(usageColor(45, theme.palette.thresholds)).toBe(THRESHOLD_TOKENS[mode].healthy);
      expect(usageColor(65, theme.palette.thresholds)).toBe(THRESHOLD_TOKENS[mode].warning);
      expect(usageColor(85, theme.palette.thresholds)).toBe(THRESHOLD_TOKENS[mode].critical);
    }
  });

  it.each(MODES)('renders HostsView in %s mode with theme tokens and WCAG AA chip contrast', (mode) => {
    const theme = createPersesTheme(mode);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const target: DatasourceTarget = {
      scope: 'global',
      name: 'prom-main',
      displayName: 'Prometheus Main',
      pluginKind: 'PrometheusDatasource',
      isDefault: true,
    };
    const hosts: LiveHostRecord[] = [
      {
        hostname: 'worker-01',
        ip: '10.0.0.11',
        os: 'linux',
        osImage: 'Ubuntu 24.04',
        kernelVersion: '6.8.0-45-generic',
        arch: 'amd64',
        cores: 8,
        online: true,
        kubeletVersion: 'v1.31.2',
        roles: ['worker'],
        gpus: [],
        tags: ['role=worker'],
        groups: ['Kubernetes Cluster - Worker Nodes'],
        memoryPct: 72,
        memoryTotalBytes: 32 * 1024 ** 3,
        cpuPct: 38,
        uptimeSeconds: 86400,
      },
      {
        hostname: 'gpu-01',
        ip: '10.0.0.12',
        os: 'linux',
        osImage: 'Ubuntu 24.04',
        kernelVersion: '6.8.0-45-generic',
        arch: 'amd64',
        cores: 16,
        online: false,
        kubeletVersion: 'v1.31.2',
        roles: ['gpu'],
        gpus: [],
        tags: ['role=gpu'],
        groups: ['Kubernetes Cluster - GPU Compute'],
        memoryPct: 91,
        memoryTotalBytes: 64 * 1024 ** 3,
        cpuPct: 88,
        uptimeSeconds: 3600,
      },
    ];
    qc.setQueryData(queryKeys.allDatasourceTargets, [target]);
    qc.setQueryData(queryKeys.clusterHosts(''), hosts);

    const chartsTheme = createPersesChartsTheme(theme, mode);
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          MemoryRouter,
          null,
          createElement(
            ThemeProvider,
            { theme },
            createElement(
              ChartsProvider,
              { chartsTheme },
              createElement(HostsView),
            ),
          ),
        ),
      ),
    );

    expect(html).toContain('worker-01');
    expect(html).toContain('gpu-01');
    expect(html).toContain('● Online');
    expect(html).toContain('● Offline');
    expect(html).toContain('v1.31.2');
    expect(html).toContain(theme.palette.thresholds.warning);
    expect(html).toContain(theme.palette.thresholds.critical);
    expect(html).toContain(theme.palette.thresholds.healthy);

    const surfaceBg = theme.palette.surface.bgSurface;
    const onlineBg = blendOver(theme.palette.success.main, mode === 'light' ? 0.12 : 0.16, surfaceBg);
    const onlineFg = mode === 'light' ? theme.palette.success.dark : theme.palette.success.main;
    expect(contrastRatio(onlineFg, onlineBg)).toBeGreaterThanOrEqual(4.5);

    const offlineBg = blendOver(theme.palette.error.main, mode === 'light' ? 0.12 : 0.16, surfaceBg);
    const offlineFg = mode === 'light' ? theme.palette.error.dark : theme.palette.error.main;
    expect(contrastRatio(offlineFg, offlineBg)).toBeGreaterThanOrEqual(4.5);

    const kubeletBg = blendOver(theme.palette.success.main, mode === 'light' ? 0.1 : 0.14, surfaceBg);
    const kubeletFg = mode === 'light' ? theme.palette.success.dark : theme.palette.success.light;
    expect(contrastRatio(kubeletFg, kubeletBg)).toBeGreaterThanOrEqual(4.5);

    const groupBg = blendOver(theme.palette.primary.main, mode === 'light' ? 0.1 : 0.16, surfaceBg);
    const groupFg = mode === 'light' ? theme.palette.primary.dark : theme.palette.primary.light;
    expect(contrastRatio(groupFg, groupBg)).toBeGreaterThanOrEqual(4.5);
    expect(alpha(theme.palette.primary.main, 0.1)).toBeTruthy();
  });
});

describe('Log level metadata, badges, and drawers', () => {
  it('unifies LEVEL_META and LOG_LEVEL_META with WCAG AA >= 4.5:1 contrast including WARN', () => {
    expect(LOG_LEVEL_META).toBe(LEVEL_META);

    for (const lvl of ['error', 'warning', 'info', 'debug', 'other'] as LogLevel[]) {
      const meta = LEVEL_META[lvl];
      expect(meta.color).toBe(SEVERITY_TOKENS[lvl].color);
      expect(meta.contrastText).toBe(SEVERITY_TOKENS[lvl].contrastText);
      expect(contrastRatio(meta.color, meta.contrastText)).toBeGreaterThanOrEqual(4.5);
    }

    expect(LEVEL_META.warning.contrastText).not.toBe('#FFFFFF');

    const warnHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: createPersesTheme('light') },
        createElement(LevelBadge, { level: 'warning' }),
      ),
    );
    expect(warnHtml).toContain('WARN');
    expect(warnHtml).not.toContain('color:#FFFFFF');
  });

  it('uses Close icon instead of raw unicode X in LogDetailDrawer and QueryHistoryDrawer', () => {
    const baseTheme = createPersesTheme('dark');
    const ssrTheme = createTheme(baseTheme, {
      components: {
        MuiModal: {
          defaultProps: {
            disablePortal: true,
          },
        },
      },
    });

    const logDrawerHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: ssrTheme },
        createElement(LogDetailDrawer, {
          selectedEntry: {
            _time: '2026-12-01T00:00:00.000Z',
            _msg: 'warn event',
            _stream: '{app="api"}',
            level: 'warn',
          },
          selectedIndex: 0,
          totalCount: 1,
          drawerSize: 'medium',
          drawerTab: 'table',
          copiedJson: false,
          onClose: () => {},
          onChangeSize: () => {},
          onChangeTab: () => {},
          onCopyJson: () => {},
          onAppendFieldFilter: () => {},
          onExcludeFilter: () => {},
        }),
      ),
    );
    expect(logDrawerHtml).toContain('warn event');
    expect(logDrawerHtml).toContain(`background-color:${baseTheme.palette.surface.bgSurface}`);
    expect(logDrawerHtml).toContain('aria-label="Close detail drawer"');
    expect(logDrawerHtml).toContain('<svg');
    expect(logDrawerHtml).toContain('WARN');
    expect(logDrawerHtml).not.toContain('✕');
    expect(logDrawerHtml).not.toContain('#2A2E42');

    const historyDrawerHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: ssrTheme },
        createElement(QueryHistoryDrawer, {
          open: true,
          onClose: () => {},
          entries: [],
          useUtc: true,
          onLoadInActiveTab: () => {},
          onOpenInNewTab: () => {},
          onClearHistory: () => {},
        }),
      ),
    );
    expect(historyDrawerHtml).toContain('Query History');
    expect(historyDrawerHtml).toContain(`background-color:${baseTheme.palette.surface.bgSurface}`);
    expect(historyDrawerHtml).toContain('aria-label="Close query history drawer"');
    expect(historyDrawerHtml).toContain('<svg');
    expect(historyDrawerHtml).not.toContain('✕');
    expect(historyDrawerHtml).not.toContain('#2A2E42');
  });

  it('uses theme error.main and bgSurface in TraceDetailDrawer', () => {
    const baseTheme = createPersesTheme('dark');
    const ssrTheme = createTheme(baseTheme, {
      components: {
        MuiModal: {
          defaultProps: {
            disablePortal: true,
          },
        },
      },
    });

    const span: TraceSpan = {
      spanId: 'span-err-1',
      operationName: 'POST /checkout',
      serviceName: 'checkout-svc',
      startTimeUs: 1000,
      durationUs: 2500,
      relativeStartUs: 0,
      depth: 0,
      hasError: true,
      tags: [{ key: 'http.status_code', value: '500' }],
      processTags: [],
    };

    const traceHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: ssrTheme },
        createElement(TraceDetailDrawer, {
          selectedTraceId: 'trace-123',
          activeTraceDetail: {
            traceId: 'trace-123',
            rootService: 'checkout-svc',
            rootOperation: 'POST /checkout',
            startTimeUs: 1000,
            durationUs: 2500,
            spanCount: 1,
            errorCount: 1,
            services: ['checkout-svc'],
            spans: [span],
          },
          loadingTraceDetail: false,
          selectedSpan: span,
          copiedId: false,
          formatDurationUs: (us) => `${us}us`,
          serviceColor: () => '#38BDF8',
          onClose: () => {},
          onSelectSpan: () => {},
          onCopyTraceId: () => {},
          onSearchInLogs: () => {},
        }),
      ),
    );

    expect(traceHtml).toContain('checkout-svc: POST /checkout');
    expect(traceHtml).toContain('Raw JSON');
    expect(traceHtml).toContain(`background-color:${baseTheme.palette.surface.bgSurface}`);
    expect(traceHtml).toContain(baseTheme.palette.error.main);
    expect(traceHtml).not.toContain('#EF4444');
    expect(traceHtml).not.toContain('#2A2E42');

    const spanJsonHtml = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: baseTheme },
        createElement(JsonViewer, { value: span, title: 'Span Raw JSON', maxHeight: '100%' }),
      ),
    );
    expect(spanJsonHtml).toContain('Span Raw JSON');
    expect(spanJsonHtml).toContain('span-err-1');
    expect(spanJsonHtml).toContain('Wrap: On');
    expect(spanJsonHtml).toContain('Copy');
  });
});
