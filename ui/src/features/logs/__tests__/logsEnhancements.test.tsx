import { ThemeProvider } from '@mui/material/styles';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Virtualizer } from '@tanstack/react-virtual';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { describeActiveNamespaceScope } from '@/lib/api/workspace';
import { createAppTheme } from '@/theme/appTheme';
import { formatHistogramTooltipRange } from '../LogsHistogramChart';
import type { NormalizedLogEntry } from '../api/logDatasource';
import { LogsResultsToolbar, type LogsResultsToolbarProps } from '../components/LogsResultsToolbar';
import { LogsFieldsSidebar } from '../components/LogsFieldsSidebar';
import { LogsStreamViews, type LogsStreamViewsProps } from '../components/LogsStreamViews';
import { LogsToolbarCard, type LogsToolbarCardProps } from '../components/LogsToolbarCard';
import {
  MAX_LIVE_BUFFER_LINES,
  appendFifoBuffer,
  computeLiveLineNumber,
  evaluateLiveScrollTransition,
  orderLiveEntries,
} from '../hooks/useLiveTail';

function makeEntry(id: string, msg: string, ts = '2026-11-18T10:00:00.000Z'): NormalizedLogEntry {
  return {
    id,
    timestamp: ts,
    timestampMs: Date.parse(ts),
    severity: 'info',
    message: msg,
    namespace: 'default',
    pod: 'pod-a',
    container: 'app',
    stream: '{}',
    labels: {},
    raw: { _time: ts, _msg: msg },
  };
}

function renderToolbar(overrides: Partial<LogsResultsToolbarProps> = {}): string {
  const theme = createAppTheme('dark');
  const props: LogsResultsToolbarProps = {
    fieldsSidebarOpen: true,
    onToggleFieldsSidebar: vi.fn(),
    allDiscoveredFieldNames: ['level', 'kubernetes.pod_name'],
    displayMode: 'original',
    onChangeDisplayMode: vi.fn(),
    tableColumns: ['_msg'],
    onToggleTableColumn: vi.fn(),
    onResetTableColumns: vi.fn(),
    lineBreak: false,
    onChangeLineBreak: vi.fn(),
    showLineNum: true,
    onChangeShowLineNum: vi.fn(),
    showLogTime: true,
    onChangeShowLogTime: vi.fn(),
    liveMode: false,
    liveOrder: 'newest-first',
    onChangeLiveOrder: vi.fn(),
    queuedCount: 0,
    entriesCount: 10,
    autoScroll: true,
    onResumeLiveScroll: vi.fn(),
    onClearLiveLogs: vi.fn(),
    durationMs: 12,
    hasActiveTarget: true,
    exportingLogs: false,
    exportProgressCount: 0,
    exportAnchorEl: null,
    onOpenExportMenu: vi.fn(),
    onCloseExportMenu: vi.fn(),
    onCancelExport: vi.fn(),
    onExportLogs: vi.fn(),
    isFullscreen: false,
    onToggleFullscreen: vi.fn(),
    showQueryBarInFullscreen: false,
    onToggleQueryBarInFullscreen: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(createElement(ThemeProvider, { theme }, createElement(LogsResultsToolbar, props)));
}

describe('LogsHistogramChart tooltip date range formatting', () => {
  it('omits repeated date for same-day buckets and includes full end date for multi-day midnight-spanning buckets', () => {
    expect(
      formatHistogramTooltipRange('2026-11-18T10:00:00.000Z', '2026-11-18T10:15:00.000Z', true),
    ).toBe('2026-11-18 10:00:00 ~ 10:15:00');

    expect(
      formatHistogramTooltipRange('2026-11-18T22:00:00.000Z', '2026-11-19T02:00:00.000Z', true),
    ).toBe('2026-11-18 22:00:00 ~ 2026-11-19 02:00:00');
  });
});

describe('useLiveTail pure helpers (newest-first, FIFO cap, line numbers, scroll pause/resume)', () => {
  it('orders entries newest-first vs oldest-first without mutating chronological buffer', () => {
    const chrono = [makeEntry('e1', 'first'), makeEntry('e2', 'second'), makeEntry('e3', 'third')];
    const newestFirst = orderLiveEntries(chrono, 'newest-first');
    expect(newestFirst.map((e) => e.id)).toEqual(['e3', 'e2', 'e1']);
    expect(chrono.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);

    expect(orderLiveEntries(chrono, 'oldest-first').map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
  });

  it('preserves chronological line numbers in newest-first and oldest-first modes', () => {
    expect(computeLiveLineNumber(3, 0, 'newest-first')).toBe(3);
    expect(computeLiveLineNumber(3, 1, 'newest-first')).toBe(2);
    expect(computeLiveLineNumber(3, 2, 'newest-first')).toBe(1);

    expect(computeLiveLineNumber(3, 0, 'oldest-first')).toBe(1);
    expect(computeLiveLineNumber(3, 2, 'oldest-first')).toBe(3);
  });

  it('enforces the 2,000-line FIFO cap when flushing queued batches', () => {
    const existing = Array.from({ length: MAX_LIVE_BUFFER_LINES - 2 }, (_, i) => makeEntry(`old-${i}`, `old ${i}`));
    const queued = Array.from({ length: 5 }, (_, i) => makeEntry(`new-${i}`, `new ${i}`));
    const flushed = appendFifoBuffer(existing, queued, MAX_LIVE_BUFFER_LINES);
    expect(flushed).toHaveLength(MAX_LIVE_BUFFER_LINES);
    expect(flushed[0].id).toBe('old-3');
    expect(flushed[flushed.length - 1].id).toBe('new-4');
  });

  it('evaluates scroll pause and resume thresholds for both newest-first and oldest-first', () => {
    expect(evaluateLiveScrollTransition({ scrollTop: 60, scrollHeight: 1000, clientHeight: 400 }, 'newest-first', true)).toBe('pause');
    expect(evaluateLiveScrollTransition({ scrollTop: 30, scrollHeight: 1000, clientHeight: 400 }, 'newest-first', true)).toBe('none');
    expect(evaluateLiveScrollTransition({ scrollTop: 30, scrollHeight: 1000, clientHeight: 400 }, 'newest-first', false)).toBe('none');
    expect(evaluateLiveScrollTransition({ scrollTop: 12, scrollHeight: 1000, clientHeight: 400 }, 'newest-first', false)).toBe('resume');

    expect(evaluateLiveScrollTransition({ scrollTop: 500, scrollHeight: 1000, clientHeight: 400 }, 'oldest-first', true)).toBe('pause');
    expect(evaluateLiveScrollTransition({ scrollTop: 590, scrollHeight: 1000, clientHeight: 400 }, 'oldest-first', false)).toBe('resume');
  });
});

describe('LogsResultsToolbar controls (fullscreen, live order, jump to latest)', () => {
  it('renders Fullscreen button in normal mode and Exit Fullscreen + query bar toggle in fullscreen mode', () => {
    const normalHtml = renderToolbar({ isFullscreen: false });
    expect(normalHtml).toContain('Fullscreen');
    expect(normalHtml).not.toContain('Show query bar');

    const fsHiddenBarHtml = renderToolbar({ isFullscreen: true, showQueryBarInFullscreen: false });
    expect(fsHiddenBarHtml).toContain('Exit Fullscreen');
    expect(fsHiddenBarHtml).toContain('Show query bar');

    const fsShownBarHtml = renderToolbar({ isFullscreen: true, showQueryBarInFullscreen: true });
    expect(fsShownBarHtml).toContain('Hide query bar');
  });

  it('renders Newest first / Oldest first toggle and Jump to Latest (+N new) when paused in newest-first mode', () => {
    const html = renderToolbar({
      liveMode: true,
      liveOrder: 'newest-first',
      autoScroll: false,
      queuedCount: 5,
    });
    expect(html).toContain('Newest first');
    expect(html).toContain('Oldest first');
    expect(html).toContain('Jump to Latest (+5 new)');
  });

  it('renders Resume Live Scroll when paused in oldest-first mode', () => {
    const html = renderToolbar({
      liveMode: true,
      liveOrder: 'oldest-first',
      autoScroll: false,
      queuedCount: 0,
    });
    expect(html).toContain('Resume Live Scroll');
  });
});

describe('LogsStreamViews live floating resume button', () => {
  function renderStreamViews(overrides: Partial<LogsStreamViewsProps> = {}): string {
    const theme = createAppTheme('dark');
    const mockVirtualizer = {
      getTotalSize: () => 200,
      getVirtualItems: () => [],
      measureElement: vi.fn(),
    } as unknown as Virtualizer<HTMLDivElement, Element>;

    const props: LogsStreamViewsProps = {
      liveMode: true,
      liveOrder: 'newest-first',
      queuedCount: 3,
      isFullscreen: false,
      loadingLogs: false,
      activeTargetName: 'VictoriaLogs',
      effectiveQuery: '*',
      entries: [makeEntry('e1', 'line 1')],
      pagedEntries: [],
      page: 0,
      rowsPerPage: 30,
      displayMode: 'original',
      tableColumns: ['_msg'],
      lineBreak: false,
      showLineNum: true,
      showLogTime: true,
      useUtc: true,
      selectedLogIndex: null,
      onSelectLogIndex: vi.fn(),
      autoScroll: false,
      liveScrollContainerRef: { current: null },
      liveVirtualizer: mockVirtualizer,
      onLiveScroll: vi.fn(),
      onResumeLiveScroll: vi.fn(),
      logsTableWindow: {
        containerRef: vi.fn(),
        onScroll: vi.fn(),
        startIndex: 0,
        endIndex: 1,
        paddingTop: 0,
        paddingBottom: 0,
      },
      ...overrides,
    };
    return renderToStaticMarkup(createElement(ThemeProvider, { theme }, createElement(LogsStreamViews, props)));
  }

  it('renders Jump to Latest (+3 new) in newest-first mode and Resume Live Scroll in oldest-first mode', () => {
    expect(renderStreamViews({ liveOrder: 'newest-first', queuedCount: 3 })).toContain('Jump to Latest (+3 new)');
    expect(renderStreamViews({ liveOrder: 'oldest-first', queuedCount: 0 })).toContain('Resume Live Scroll');
  });

  it('renders dedicated inner scroll containers for live, original, table, and fields sidebar', () => {
    const liveHtml = renderStreamViews({ liveMode: true, isFullscreen: true });
    expect(liveHtml).toContain('data-testid="logs-live-scroll"');

    const originalHtml = renderStreamViews({
      liveMode: false,
      displayMode: 'original',
      isFullscreen: true,
      pagedEntries: [makeEntry('e1', 'line 1')],
    });
    expect(originalHtml).toContain('data-testid="logs-stream-scroll"');

    const tableHtml = renderStreamViews({
      liveMode: false,
      displayMode: 'table',
      isFullscreen: true,
      pagedEntries: [makeEntry('e1', 'line 1')],
    });
    expect(tableHtml).toContain('data-testid="logs-stream-scroll"');

    const theme = createAppTheme('dark');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sidebarHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          ThemeProvider,
          { theme },
          createElement(LogsFieldsSidebar, {
            open: true,
            isFullscreen: true,
            onToggleOpen: vi.fn(),
            coreFields: [{ name: 'level', hits: 10, batchCount: 10, isCore: true }],
            contextFields: [{ name: 'service.name', hits: 10, batchCount: 10, isCore: false }],
            entries: [makeEntry('e1', 'line 1')],
            activeTarget: null,
            targetKey: 'global::vlogs',
            effectiveQuery: '*',
            startIso: '2026-11-18T09:00:00.000Z',
            endIso: '2026-11-18T10:00:00.000Z',
            executedNonce: 1,
            selectedColumns: ['_msg'],
            onToggleColumn: vi.fn(),
            onIncludeFilter: vi.fn(),
            onExcludeFilter: vi.fn(),
          }),
        ),
      ),
    );
    expect(sidebarHtml).toContain('data-testid="logs-fields-scroll"');
  });
});

describe('LogsToolbarCard custom range rendering', () => {
  it('renders Custom button and Custom range value without MUI out-of-range warnings when customStartIso/customEndIso are set', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const theme = createAppTheme('light');
    const props: LogsToolbarCardProps = {
      tabs: [
        {
          id: 'q1',
          label: 'Query 1',
          query: '*',
          rangeMinutes: 60,
          selectedLevels: [],
          customStartIso: '2026-11-10T00:00:00.000Z',
          customEndIso: '2026-11-15T12:00:00.000Z',
        },
      ],
      activeTab: {
        id: 'q1',
        label: 'Query 1',
        query: '*',
        rangeMinutes: 60,
        selectedLevels: [],
        customStartIso: '2026-11-10T00:00:00.000Z',
        customEndIso: '2026-11-15T12:00:00.000Z',
      },
      editingTabId: null,
      editingTabLabel: '',
      onSetEditingTabId: vi.fn(),
      onSetEditingTabLabel: vi.fn(),
      onCommitTabRename: vi.fn(),
      onSelectTab: vi.fn(),
      onAddTab: vi.fn(),
      onCloseTab: vi.fn(),
      updateActiveTab: vi.fn(),
      activeScope: describeActiveNamespaceScope([]),
      vlTargets: [
        {
          scope: 'global',
          name: 'vlogs',
          displayName: 'VictoriaLogs',
          pluginKind: 'VictoriaLogsDatasource',
          isDefault: true,
        },
      ],
      selectedTargetKey: 'global::vlogs',
      onSelectTargetKey: vi.fn(),
      presets: [],
      presetCollections: [],
      hasUncategorizedPresets: false,
      effectiveSelectedCollection: '__all__',
      onSelectCollection: vi.fn(),
      visiblePresets: [],
      onApplyPreset: vi.fn(),
      onOpenCreatePreset: vi.fn(),
      onOpenManagePresets: vi.fn(),
      onSelectTimeRange: vi.fn(),
      onApplyCustomRange: vi.fn(),
      useUtc: true,
      onChangeUseUtc: vi.fn(),
      onClearCustomZoom: vi.fn(),
      onTriggerQuery: vi.fn(),
      fetchingLogs: false,
      liveMode: false,
      onToggleLiveMode: vi.fn(),
      onOpenHistory: vi.fn(),
      onOpenPrefs: vi.fn(),
      levelTotals: { error: 0, warning: 0, info: 0, debug: 0, other: 0 },
      onClearLevelFilters: vi.fn(),
      onToggleLevelFilter: vi.fn(),
      effectiveBuckets: [],
      histogramGroupBy: 'level',
      onChangeGroupBy: vi.fn(),
      allDiscoveredFieldNames: [],
      maxBucketCount: 1,
      startDate: new Date('2026-11-10T00:00:00.000Z'),
      endDate: new Date('2026-11-15T12:00:00.000Z'),
      showChart: false,
      onToggleShowChart: vi.fn(),
      onZoomToBucket: vi.fn(),
    };

    const html = renderToStaticMarkup(createElement(ThemeProvider, { theme }, createElement(LogsToolbarCard, props)));
    expect(html).toContain('Custom time range');
    expect(html).toContain('Custom range…');

    const muiWarnings = [...warnSpy.mock.calls, ...errSpy.mock.calls]
      .flat()
      .filter((arg) => typeof arg === 'string' && arg.includes('out-of-range'));
    expect(muiWarnings).toEqual([]);

    warnSpy.mockRestore();
    errSpy.mockRestore();
  });
});
