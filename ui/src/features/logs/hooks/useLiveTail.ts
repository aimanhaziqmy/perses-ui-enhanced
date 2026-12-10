import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { LiveLogOrder } from '@/lib/api/explorerDefaults';
import type { LogDatasourceAdapter, NormalizedLogEntry } from '../api/logDatasource';

const LIVE_POLL_INTERVAL_MS = 1000;
const LIVE_FLUSH_INTERVAL_MS = 250;
export const MAX_LIVE_BUFFER_LINES = 2000;

export function appendFifoBuffer(
  prev: NormalizedLogEntry[],
  batch: NormalizedLogEntry[],
  maxLines = MAX_LIVE_BUFFER_LINES,
): NormalizedLogEntry[] {
  if (batch.length === 0) return prev;
  const combined = prev.length === 0 ? batch : [...prev, ...batch];
  return combined.length > maxLines ? combined.slice(combined.length - maxLines) : combined;
}

export function orderLiveEntries(
  chronologicalEntries: NormalizedLogEntry[],
  liveOrder: LiveLogOrder,
): NormalizedLogEntry[] {
  return liveOrder === 'newest-first' ? [...chronologicalEntries].reverse() : chronologicalEntries;
}

export function computeLiveLineNumber(
  totalCount: number,
  displayIndex: number,
  liveOrder: LiveLogOrder,
): number {
  return liveOrder === 'newest-first' ? totalCount - displayIndex : displayIndex + 1;
}

export function evaluateLiveScrollTransition(
  metrics: { scrollTop: number; scrollHeight: number; clientHeight: number },
  liveOrder: LiveLogOrder,
  autoScroll: boolean,
): 'pause' | 'resume' | 'none' {
  if (liveOrder === 'newest-first') {
    if (metrics.scrollTop > 48 && autoScroll) return 'pause';
    if (metrics.scrollTop <= 16 && !autoScroll) return 'resume';
    return 'none';
  }
  const distanceFromBottom = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  if (distanceFromBottom > 48 && autoScroll) return 'pause';
  if (distanceFromBottom <= 16 && !autoScroll) return 'resume';
  return 'none';
}

export function useLiveTail({
  logAdapter,
  effectiveQuery,
  lineBreak,
  liveOrder = 'newest-first',
  onClearSelection,
}: {
  logAdapter: LogDatasourceAdapter | null;
  effectiveQuery: string;
  lineBreak: boolean;
  liveOrder?: LiveLogOrder;
  onClearSelection: () => void;
}) {
  const [liveMode, setLiveMode] = useState(false);
  const [liveEntries, setLiveEntries] = useState<NormalizedLogEntry[]>([]);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [queuedCount, setQueuedCount] = useState(0);

  const livePendingBufferRef = useRef<NormalizedLogEntry[]>([]);
  const pausedQueueRef = useRef<NormalizedLogEntry[]>([]);
  const liveScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const nextSeqRef = useRef(0);

  const liveOrderRef = useRef<LiveLogOrder>(liveOrder);
  liveOrderRef.current = liveOrder;

  const autoScrollRef = useRef<boolean>(autoScroll);
  autoScrollRef.current = autoScroll;

  const flushPausedQueue = useCallback(() => {
    if (pausedQueueRef.current.length === 0) return;
    const queued = pausedQueueRef.current.splice(0);
    setQueuedCount(0);
    setLiveEntries((prev) => appendFifoBuffer(prev, queued, MAX_LIVE_BUFFER_LINES));
  }, []);

  // If user switches from newest-first to oldest-first while paused, flush queued entries into chronological list
  useEffect(() => {
    if (liveOrder === 'oldest-first' && pausedQueueRef.current.length > 0) {
      flushPausedQueue();
    }
  }, [liveOrder, flushPausedQueue]);

  // Live Tail: 1s incremental delta-polling + 250ms batched UI flush + 2,000-line FIFO ring buffer.
  // Keep liveOrder and autoScroll outside deps so toggling order or pausing never resets or reconnects the stream.
  useEffect(() => {
    if (!liveMode || !logAdapter) return;

    setLiveError(null);
    setLiveEntries([]);
    setQueuedCount(0);
    livePendingBufferRef.current = [];
    pausedQueueRef.current = [];

    const handle = logAdapter.startLiveTail({
      query: effectiveQuery,
      pollIntervalMs: LIVE_POLL_INTERVAL_MS,
      initialLookbackSeconds: 60,
      limitPerPoll: 500,
      onEntries: (batch) => {
        if (batch.length > 0) {
          const keyedBatch = batch.map((entry) => ({
            ...entry,
            id: `live-${++nextSeqRef.current}-${entry.id}`,
          }));
          livePendingBufferRef.current.push(...keyedBatch);
        }
      },
      onError: (err) => {
        setLiveError(err.message);
      },
    });

    const flushTimer = window.setInterval(() => {
      if (livePendingBufferRef.current.length === 0) return;
      const batch = livePendingBufferRef.current.splice(0);
      if (liveOrderRef.current === 'newest-first' && !autoScrollRef.current) {
        pausedQueueRef.current = appendFifoBuffer(pausedQueueRef.current, batch, MAX_LIVE_BUFFER_LINES);
        setQueuedCount(pausedQueueRef.current.length);
      } else {
        setLiveEntries((prev) => appendFifoBuffer(prev, batch, MAX_LIVE_BUFFER_LINES));
      }
    }, LIVE_FLUSH_INTERVAL_MS);

    return () => {
      handle.stop();
      window.clearInterval(flushTimer);
      livePendingBufferRef.current = [];
      pausedQueueRef.current = [];
    };
  }, [liveMode, logAdapter, effectiveQuery]);

  const displayedLiveEntries = useMemo(
    () => orderLiveEntries(liveEntries, liveOrder),
    [liveEntries, liveOrder],
  );

  const liveVirtualizer = useVirtualizer({
    count: liveMode ? displayedLiveEntries.length : 0,
    getScrollElement: () => liveScrollContainerRef.current,
    estimateSize: () => (lineBreak ? 56 : 36),
    getItemKey: (index) => displayedLiveEntries[index]?.id ?? index,
    overscan: 12,
  });

  useEffect(() => {
    if (!liveMode || !autoScroll || displayedLiveEntries.length === 0) return;
    isProgrammaticScrollRef.current = true;
    if (liveOrder === 'newest-first') {
      liveVirtualizer.scrollToIndex(0, { align: 'start' });
      if (liveScrollContainerRef.current) {
        liveScrollContainerRef.current.scrollTop = 0;
      }
    } else {
      liveVirtualizer.scrollToIndex(displayedLiveEntries.length - 1, { align: 'end' });
    }
    const raf = window.requestAnimationFrame(() => {
      isProgrammaticScrollRef.current = false;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [liveMode, autoScroll, liveOrder, displayedLiveEntries, liveVirtualizer]);

  const handleLiveScroll = useCallback(() => {
    if (!liveMode || isProgrammaticScrollRef.current) return;
    const el = liveScrollContainerRef.current;
    if (!el) return;
    const transition = evaluateLiveScrollTransition(
      { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight },
      liveOrder,
      autoScroll,
    );
    if (transition === 'pause') {
      autoScrollRef.current = false;
      setAutoScroll(false);
    } else if (transition === 'resume') {
      if (liveOrder === 'newest-first') {
        flushPausedQueue();
      }
      autoScrollRef.current = true;
      setAutoScroll(true);
    }
  }, [liveMode, liveOrder, autoScroll, flushPausedQueue]);

  const handleResumeLiveScroll = useCallback(() => {
    if (liveOrder === 'newest-first') {
      const hadQueued = pausedQueueRef.current.length > 0;
      flushPausedQueue();
      autoScrollRef.current = true;
      setAutoScroll(true);
      isProgrammaticScrollRef.current = true;
      if (displayedLiveEntries.length > 0 || hadQueued) {
        liveVirtualizer.scrollToIndex(0, { align: 'start' });
      }
      if (liveScrollContainerRef.current) {
        liveScrollContainerRef.current.scrollTop = 0;
      }
      window.requestAnimationFrame(() => {
        isProgrammaticScrollRef.current = false;
      });
    } else {
      autoScrollRef.current = true;
      setAutoScroll(true);
      if (displayedLiveEntries.length > 0) {
        isProgrammaticScrollRef.current = true;
        liveVirtualizer.scrollToIndex(displayedLiveEntries.length - 1, { align: 'end' });
        window.requestAnimationFrame(() => {
          isProgrammaticScrollRef.current = false;
        });
      }
    }
  }, [liveOrder, flushPausedQueue, displayedLiveEntries.length, liveVirtualizer]);

  const handleClearLiveLogs = useCallback(() => {
    livePendingBufferRef.current = [];
    pausedQueueRef.current = [];
    setQueuedCount(0);
    setLiveEntries([]);
    autoScrollRef.current = true;
    setAutoScroll(true);
    onClearSelection();
  }, [onClearSelection]);

  return {
    liveMode,
    setLiveMode,
    liveEntries: displayedLiveEntries,
    queuedCount,
    liveError,
    setLiveError,
    autoScroll,
    setAutoScroll,
    liveScrollContainerRef,
    liveVirtualizer,
    handleLiveScroll,
    handleResumeLiveScroll,
    handleClearLiveLogs,
  };
}
