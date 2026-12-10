import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookState = vi.hoisted(() => ({
  states: [] as unknown[],
  refs: [] as Array<{ current: unknown }>,
  memos: [] as Array<{ value: unknown; deps: unknown[] }>,
  effects: [] as Array<{ deps: unknown[] | undefined; cleanup?: (() => void) | void }>,
  pendingEffects: [] as Array<() => void>,
  stateIdx: 0,
  refIdx: 0,
  memoIdx: 0,
  effectIdx: 0,
  virtualizerOptions: null as {
    count: number;
    getItemKey?: (index: number) => unknown;
    scrollToIndex?: ReturnType<typeof vi.fn>;
  } | null,
  scrollToIndexSpy: vi.fn(),
}));

function depsChanged(prev: unknown[] | undefined, next: unknown[] | undefined): boolean {
  if (!prev || !next) return true;
  if (prev.length !== next.length) return true;
  return prev.some((v, i) => !Object.is(v, next[i]));
}

vi.mock('react', () => ({
  useState: <T,>(initial: T | (() => T)) => {
    const idx = hookState.stateIdx++;
    if (!(idx in hookState.states)) {
      hookState.states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
    }
    const setState = (updater: T | ((prev: T) => T)) => {
      const prev = hookState.states[idx] as T;
      hookState.states[idx] = typeof updater === 'function' ? (updater as (p: T) => T)(prev) : updater;
    };
    return [hookState.states[idx] as T, setState] as const;
  },
  useRef: <T,>(initial: T) => {
    const idx = hookState.refIdx++;
    if (!(idx in hookState.refs)) {
      hookState.refs[idx] = { current: initial };
    }
    return hookState.refs[idx] as { current: T };
  },
  useMemo: <T,>(factory: () => T, deps: unknown[]) => {
    const idx = hookState.memoIdx++;
    const prev = hookState.memos[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      hookState.memos[idx] = { value: factory(), deps };
    }
    return hookState.memos[idx].value as T;
  },
  useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  useEffect: (effect: () => (() => void) | void, deps?: unknown[]) => {
    const idx = hookState.effectIdx++;
    const prev = hookState.effects[idx];
    if (!prev || depsChanged(prev.deps, deps)) {
      hookState.pendingEffects.push(() => {
        if (prev?.cleanup) prev.cleanup();
        const cleanup = effect();
        hookState.effects[idx] = { deps, cleanup };
      });
    }
  },
}));

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number; getItemKey?: (index: number) => unknown }) => {
    hookState.virtualizerOptions = opts;
    return {
      scrollToIndex: hookState.scrollToIndexSpy,
      getTotalSize: () => opts.count * 36,
      getVirtualItems: () => [],
      measureElement: vi.fn(),
    };
  },
}));

import type { LiveLogOrder } from '@/lib/api/explorerDefaults';
import type { LiveTailOptions, LogDatasourceAdapter, NormalizedLogEntry } from '../api/logDatasource';
import { useLiveTail } from '../hooks/useLiveTail';

function makeEntry(id: string, msg: string, ts: string): NormalizedLogEntry {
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

describe('useLiveTail hook behavior', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    vi.useFakeTimers();
    hookState.states = [];
    hookState.refs = [];
    hookState.memos = [];
    hookState.effects = [];
    hookState.pendingEffects = [];
    hookState.stateIdx = 0;
    hookState.refIdx = 0;
    hookState.memoIdx = 0;
    hookState.effectIdx = 0;
    hookState.virtualizerOptions = null;
    hookState.scrollToIndexSpy.mockReset();

    (globalThis as unknown as { window: unknown }).window = {
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      },
      cancelAnimationFrame: () => {},
    };
  });

  afterEach(() => {
    for (const eff of hookState.effects) {
      if (eff?.cleanup) eff.cleanup();
    }
    vi.useRealTimers();
    (globalThis as unknown as { window: unknown }).window = originalWindow;
  });

  function RenderLiveTailHarness(liveOrder: LiveLogOrder, adapter: LogDatasourceAdapter) {
    hookState.stateIdx = 0;
    hookState.refIdx = 0;
    hookState.memoIdx = 0;
    hookState.effectIdx = 0;
    const result = useLiveTail({
      logAdapter: adapter,
      effectiveQuery: '*',
      lineBreak: false,
      liveOrder,
      onClearSelection: vi.fn(),
    });
    const toRun = hookState.pendingEffects.splice(0);
    for (const run of toRun) run();
    return result;
  }

  it('defaults to newest-first, queues when paused, flushes on Jump to Latest and scroll-to-top, preserves stream on order toggle, and yields unique getItemKey', () => {
    let capturedTailOpts: LiveTailOptions | null = null;
    const stopMock = vi.fn();
    const startLiveTailMock = vi.fn((opts: LiveTailOptions) => {
      capturedTailOpts = opts;
      return { stop: stopMock };
    });
    const adapter: LogDatasourceAdapter = {
      id: 'vlogs',
      name: 'vlogs',
      providerKind: 'victorialogs',
      queryLogs: vi.fn(),
      startLiveTail: startLiveTailMock,
    };

    let order: LiveLogOrder = 'newest-first';
    let hook = RenderLiveTailHarness(order, adapter);
    hook.setLiveMode(true);
    hook = RenderLiveTailHarness(order, adapter);

    expect(hook.liveMode).toBe(true);
    expect(startLiveTailMock).toHaveBeenCalledTimes(1);

    // Emit two batches with colliding normalizeLogRecord ids ('dup-0')
    capturedTailOpts!.onEntries([
      makeEntry('dup-0', 'msg-1', '2026-11-18T10:00:01.000Z'),
      makeEntry('dup-0', 'msg-2', '2026-11-18T10:00:02.000Z'),
    ]);
    vi.advanceTimersByTime(250);
    hook = RenderLiveTailHarness(order, adapter);

    expect(hook.liveEntries.map((e) => e.message)).toEqual(['msg-2', 'msg-1']);
    const firstBatchKeys = [
      hookState.virtualizerOptions!.getItemKey!(0),
      hookState.virtualizerOptions!.getItemKey!(1),
    ];
    expect(new Set(firstBatchKeys).size).toBe(2);
    const keyOfMsg2 = firstBatchKeys[0];

    // Pause by scrolling down past 48px
    const scrollerEl = { scrollTop: 120, scrollHeight: 1000, clientHeight: 400 } as HTMLDivElement;
    hook.liveScrollContainerRef.current = scrollerEl;
    hook.handleLiveScroll();
    hook = RenderLiveTailHarness(order, adapter);
    expect(hook.autoScroll).toBe(false);

    // Incoming batch while paused should queue without modifying displayed liveEntries
    capturedTailOpts!.onEntries([
      makeEntry('dup-0', 'msg-3', '2026-11-18T10:00:03.000Z'),
      makeEntry('dup-0', 'msg-4', '2026-11-18T10:00:04.000Z'),
    ]);
    vi.advanceTimersByTime(250);
    hook = RenderLiveTailHarness(order, adapter);

    expect(hook.queuedCount).toBe(2);
    expect(hook.liveEntries.map((e) => e.message)).toEqual(['msg-2', 'msg-1']);

    // Flush via Jump to Latest (handleResumeLiveScroll)
    hook.handleResumeLiveScroll();
    hook = RenderLiveTailHarness(order, adapter);

    expect(hook.autoScroll).toBe(true);
    expect(hook.queuedCount).toBe(0);
    expect(scrollerEl.scrollTop).toBe(0);
    expect(hook.liveEntries.map((e) => e.message)).toEqual(['msg-4', 'msg-3', 'msg-2', 'msg-1']);

    // Verify getItemKey stays unique and msg-2 keeps its exact same key after prepending msg-4 and msg-3
    const allKeys = hook.liveEntries.map((_, i) => hookState.virtualizerOptions!.getItemKey!(i));
    expect(new Set(allKeys).size).toBe(4);
    expect(allKeys[2]).toBe(keyOfMsg2);

    // Pause again, queue msg-5, then resume by scrolling back to top (scrollTop <= 16)
    scrollerEl.scrollTop = 90;
    hook.handleLiveScroll();
    hook = RenderLiveTailHarness(order, adapter);
    expect(hook.autoScroll).toBe(false);

    capturedTailOpts!.onEntries([makeEntry('dup-0', 'msg-5', '2026-11-18T10:00:05.000Z')]);
    vi.advanceTimersByTime(250);
    hook = RenderLiveTailHarness(order, adapter);
    expect(hook.queuedCount).toBe(1);

    scrollerEl.scrollTop = 10;
    hook.handleLiveScroll();
    hook = RenderLiveTailHarness(order, adapter);
    expect(hook.autoScroll).toBe(true);
    expect(hook.queuedCount).toBe(0);
    expect(hook.liveEntries.map((e) => e.message)).toEqual(['msg-5', 'msg-4', 'msg-3', 'msg-2', 'msg-1']);

    // Toggle order to oldest-first without clearing or restarting startLiveTail
    order = 'oldest-first';
    hook = RenderLiveTailHarness(order, adapter);
    expect(startLiveTailMock).toHaveBeenCalledTimes(1);
    expect(stopMock).not.toHaveBeenCalled();
    expect(hook.liveEntries.map((e) => e.message)).toEqual(['msg-1', 'msg-2', 'msg-3', 'msg-4', 'msg-5']);
  });
});
