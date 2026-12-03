import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';

export interface VirtualWindowInput {
  totalCount: number;
  scrollTop: number;
  viewportHeight: number;
  rowHeight: number;
  overscan?: number;
}

export interface VirtualWindowRange {
  startIndex: number;
  endIndex: number;
  paddingTop: number;
  paddingBottom: number;
  totalHeight: number;
}

export function computeVirtualWindow({
  totalCount,
  scrollTop,
  viewportHeight,
  rowHeight,
  overscan = 6,
}: VirtualWindowInput): VirtualWindowRange {
  if (!Number.isFinite(totalCount) || totalCount <= 0 || !Number.isFinite(rowHeight) || rowHeight <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      paddingTop: 0,
      paddingBottom: 0,
      totalHeight: 0,
    };
  }

  const safeCount = Math.floor(totalCount);
  const safeOverscan = Math.max(0, Math.floor(overscan));
  const safeScrollTop = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
  const safeViewport = Number.isFinite(viewportHeight) ? Math.max(0, viewportHeight) : 0;
  const totalHeight = safeCount * rowHeight;
  const maxScrollTop = Math.max(0, totalHeight - safeViewport);
  const effectiveScrollTop = Math.min(safeScrollTop, maxScrollTop);

  const rawStart = Math.floor(effectiveScrollTop / rowHeight);
  const visibleCount = safeViewport > 0 ? Math.ceil(safeViewport / rowHeight) : 0;
  const rawEnd = rawStart + visibleCount;

  const startIndex = Math.max(0, Math.min(safeCount, rawStart - safeOverscan));
  const endIndex = Math.max(startIndex, Math.min(safeCount, rawEnd + safeOverscan));

  const paddingTop = startIndex * rowHeight;
  const paddingBottom = Math.max(0, (safeCount - endIndex) * rowHeight);

  return {
    startIndex,
    endIndex,
    paddingTop,
    paddingBottom,
    totalHeight,
  };
}

export interface UseVirtualWindowOptions {
  totalCount: number;
  rowHeight: number;
  overscan?: number;
  defaultViewportHeight?: number;
}

export function useVirtualWindow<T extends HTMLElement = HTMLDivElement>({
  totalCount,
  rowHeight,
  overscan = 6,
  defaultViewportHeight = 560,
}: UseVirtualWindowOptions) {
  const internalRef = useRef<T | null>(null);
  const [containerEl, setContainerEl] = useState<T | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(defaultViewportHeight);

  const containerRef = useCallback((el: T | null) => {
    internalRef.current = el;
    setContainerEl(el);
  }, []);

  useEffect(() => {
    const el = containerEl;
    if (!el) return;

    const updateHeight = () => {
      const next = el.clientHeight;
      if (next > 0) {
        setViewportHeight(next);
      }
    };

    updateHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateHeight);
      observer.observe(el);
      return () => observer.disconnect();
    }
  }, [containerEl]);

  const onScroll = useCallback((e: React.UIEvent<T>) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  const resetScroll = useCallback(() => {
    setScrollTop(0);
    if (internalRef.current) {
      internalRef.current.scrollTop = 0;
    }
  }, []);

  const windowRange = useMemo(
    () =>
      computeVirtualWindow({
        totalCount,
        scrollTop,
        viewportHeight,
        rowHeight,
        overscan,
      }),
    [totalCount, scrollTop, viewportHeight, rowHeight, overscan],
  );

  return {
    containerRef,
    onScroll,
    resetScroll,
    ...windowRange,
  };
}
