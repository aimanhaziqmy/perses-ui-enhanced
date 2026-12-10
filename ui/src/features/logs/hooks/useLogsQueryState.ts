import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';

import type { DatasourceTarget } from '@/lib/api/datasources';
import type {
  HistogramGroupBy,
  LogLevel,
  VictoriaLogGroupHitBucket,
  VictoriaLogHitBucket,
} from '@/lib/api/logs';
import {
  hasCustomLimitOrTransformPipe,
  queryVictoriaLogsFieldHistogram,
  queryVictoriaLogsFieldNames,
  queryVictoriaLogsLevelHistogram,
  resolveHistogramGroupField,
} from '@/lib/api/logs';
import { queryKeys } from '@/lib/api/queryKeys';
import type { LogDatasourceAdapter, LogQueryResult, NormalizedLogEntry } from '../api/logDatasource';
import { mergeDiscoveredFields } from '../fieldDiscovery';
import { LOG_BATCH_SIZE, buildFallbackBuckets } from '../logsExplorerHelpers';
import type { QueryHistoryEntry } from '../queryHistory';
import { appendQueryHistory } from '../queryHistory';

export function useLogsQueryState({
  activeTarget,
  selectedTargetKey,
  logAdapter,
  activeTabId,
  rangeMinutes,
  customStartIso,
  customEndIso,
  selectedLevels,
  effectiveQuery,
  debouncedQuery,
  cursorStack,
  executedNonce,
  liveMode,
  liveEntries,
  useUtc,
  histogramGroupBy,
  setHistoryEntries,
}: {
  activeTarget: DatasourceTarget | null;
  selectedTargetKey: string;
  logAdapter: LogDatasourceAdapter | null;
  activeTabId: string;
  rangeMinutes: number;
  customStartIso?: string;
  customEndIso?: string;
  selectedLevels: LogLevel[];
  effectiveQuery: string;
  debouncedQuery: string;
  cursorStack: string[];
  executedNonce: number;
  liveMode: boolean;
  liveEntries: NormalizedLogEntry[];
  useUtc: boolean;
  histogramGroupBy: HistogramGroupBy;
  setHistoryEntries: (entries: QueryHistoryEntry[]) => void;
}) {
  const lastRecordedResultRef = useRef<LogQueryResult | null>(null);

  const { startDate, endDate } = useMemo(() => {
    if (customStartIso && customEndIso) {
      const s = new Date(customStartIso);
      const e = new Date(customEndIso);
      if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime()) && e.getTime() > s.getTime()) {
        return { startDate: s, endDate: e };
      }
    }
    const end = new Date();
    const start = new Date(end.getTime() - rangeMinutes * 60 * 1000);
    return { startDate: start, endDate: end };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeMinutes, customStartIso, customEndIso, executedNonce, activeTabId]);

  const cursorEndIso = cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : endDate.toISOString();
  const canCursorPage = !hasCustomLimitOrTransformPipe(effectiveQuery);

  const {
    data: logsResult,
    isInitialLoading: loadingLogs,
    isFetching: fetchingLogs,
    error: logsError,
  } = useQuery<LogQueryResult, Error>({
    queryKey: queryKeys.logsQuery(
      selectedTargetKey,
      activeTabId,
      effectiveQuery,
      rangeMinutes,
      customStartIso ?? '',
      customEndIso ?? '',
      cursorEndIso,
      executedNonce,
    ),
    queryFn: ({ signal }) =>
      logAdapter!.queryLogs({
        query: effectiveQuery,
        limit: LOG_BATCH_SIZE,
        startIso: startDate.toISOString(),
        endIso: cursorEndIso,
        sortDesc: true,
        signal,
      }),
    enabled: Boolean(logAdapter) && !liveMode,
  });

  const spanSeconds = Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / 1000));
  const stepSeconds = Math.max(1, Math.round(spanSeconds / 50));
  const resolvedHistogramField = resolveHistogramGroupField(histogramGroupBy);

  useEffect(() => {
    if (liveMode || !logsResult || cursorStack.length > 0 || !selectedTargetKey) return;
    if (lastRecordedResultRef.current === logsResult) return;
    lastRecordedResultRef.current = logsResult;
    const next = appendQueryHistory({
      targetKey: selectedTargetKey,
      query: debouncedQuery,
      rangeMinutes,
      customStartIso,
      customEndIso,
      durationMs: logsResult.durationMs,
      count: logsResult.entries.length,
    });
    setHistoryEntries(next);
  }, [
    liveMode,
    logsResult,
    cursorStack.length,
    selectedTargetKey,
    debouncedQuery,
    rangeMinutes,
    customStartIso,
    customEndIso,
    setHistoryEntries,
  ]);

  const { data: groupHistogramData } = useQuery<
    { buckets: VictoriaLogGroupHitBucket[]; seriesKeys: string[] },
    Error
  >({
    queryKey: queryKeys.logsGroupHistogram(
      resolvedHistogramField ?? histogramGroupBy,
      selectedTargetKey,
      activeTabId,
      effectiveQuery,
      rangeMinutes,
      customStartIso ?? '',
      customEndIso ?? '',
      executedNonce,
    ),
    queryFn: ({ signal }) =>
      queryVictoriaLogsFieldHistogram(
        effectiveQuery,
        startDate.toISOString(),
        endDate.toISOString(),
        stepSeconds,
        activeTarget!,
        resolvedHistogramField ?? '_stream',
        10,
        signal,
        useUtc,
      ),
    enabled: Boolean(activeTarget) && resolvedHistogramField !== null,
  });

  const { data: remoteFieldNames = [], isFetching: loadingFieldNames } = useQuery({
    queryKey: queryKeys.logsFieldNames(
      selectedTargetKey,
      effectiveQuery,
      startDate.toISOString(),
      endDate.toISOString(),
      executedNonce,
    ),
    queryFn: ({ signal }) =>
      queryVictoriaLogsFieldNames(
        effectiveQuery,
        startDate.toISOString(),
        endDate.toISOString(),
        activeTarget!,
        signal,
      ),
    enabled: Boolean(activeTarget) && !liveMode,
    staleTime: 15_000,
    retry: false,
  });

  const { data: histogramData } = useQuery<{ buckets: VictoriaLogHitBucket[]; stacked: boolean }, Error>({
    queryKey: queryKeys.logsLevelHistogram(
      selectedTargetKey,
      activeTabId,
      effectiveQuery,
      rangeMinutes,
      customStartIso ?? '',
      customEndIso ?? '',
      selectedLevels.join(','),
      executedNonce,
    ),
    queryFn: ({ signal }) =>
      queryVictoriaLogsLevelHistogram(
        effectiveQuery,
        startDate.toISOString(),
        endDate.toISOString(),
        stepSeconds,
        activeTarget!,
        selectedLevels,
        signal,
        useUtc,
      ),
    enabled: Boolean(activeTarget),
    retry: false,
  });

  const effectiveBuckets = useMemo(() => {
    if (histogramData && histogramData.buckets.length > 0) {
      return histogramData.buckets;
    }
    return buildFallbackBuckets(logsResult?.entries ?? [], startDate.getTime(), endDate.getTime(), useUtc);
  }, [histogramData, logsResult?.entries, startDate, endDate, useUtc]);

  const levelTotals = useMemo(() => {
    const totals: Record<LogLevel, number> = { error: 0, warning: 0, info: 0, debug: 0, other: 0 };
    for (const b of effectiveBuckets) {
      totals.error += b.counts.error;
      totals.warning += b.counts.warning;
      totals.info += b.counts.info;
      totals.debug += b.counts.debug;
      totals.other += b.counts.other;
    }
    return totals;
  }, [effectiveBuckets]);

  const maxBucketCount = Math.max(1, ...effectiveBuckets.map((b) => b.count));

  const entries: NormalizedLogEntry[] = useMemo(
    () => (liveMode ? liveEntries : (logsResult?.entries ?? [])),
    [liveMode, liveEntries, logsResult?.entries],
  );

  const { coreFields, contextFields } = useMemo(
    () => mergeDiscoveredFields(remoteFieldNames, entries),
    [remoteFieldNames, entries],
  );
  const allDiscoveredFieldNames = useMemo(
    () => [...coreFields, ...contextFields].map((f) => f.name),
    [coreFields, contextFields],
  );

  return {
    startDate,
    endDate,
    canCursorPage,
    logsResult,
    loadingLogs,
    fetchingLogs,
    logsError,
    groupHistogramData,
    loadingFieldNames,
    effectiveBuckets,
    levelTotals,
    maxBucketCount,
    entries,
    coreFields,
    contextFields,
    allDiscoveredFieldNames,
  };
}
