import { Box } from '@mui/material';

import type { HistogramGroupBy, LogLevel, VictoriaLogHitBucket } from '@/lib/api/logs';
import { formatBucketTimeLabel, sanitizeLogsQLFieldName } from '@/lib/api/logs';
import type { NormalizedLogEntry } from './api/logDatasource';

export interface QueryTabState {
  id: string;
  label: string;
  query: string;
  rangeMinutes: number;
  selectedLevels: LogLevel[];
  customStartIso?: string;
  customEndIso?: string;
}

export const LOG_BATCH_SIZE = 200;

export const TIME_RANGES = [
  { label: 'Last 15 minutes', minutes: 15 },
  { label: 'Last 1 hour', minutes: 60 },
  { label: 'Last 6 hours', minutes: 360 },
  { label: 'Last 24 hours', minutes: 1440 },
];

export const LEVEL_META: Record<LogLevel, { label: string; short: string; color: string }> = {
  error: { label: 'Error', short: 'ERR', color: '#EF4444' },
  warning: { label: 'Warning', short: 'WARN', color: '#F59E0B' },
  info: { label: 'Info', short: 'INFO', color: '#3B82F6' },
  debug: { label: 'Debug', short: 'DBG', color: '#8B5CF6' },
  other: { label: 'Other', short: 'OTHER', color: '#64748B' },
};

export function formatCompactTs(ts: string, useUtc = false): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  const mm = String((useUtc ? d.getUTCMonth() : d.getMonth()) + 1).padStart(2, '0');
  const dd = String(useUtc ? d.getUTCDate() : d.getDate()).padStart(2, '0');
  const hh = String(useUtc ? d.getUTCHours() : d.getHours()).padStart(2, '0');
  const min = String(useUtc ? d.getUTCMinutes() : d.getMinutes()).padStart(2, '0');
  const ss = String(useUtc ? d.getUTCSeconds() : d.getSeconds()).padStart(2, '0');
  const ms = String(useUtc ? d.getUTCMilliseconds() : d.getMilliseconds()).padStart(3, '0');
  return `${mm}-${dd} ${hh}:${min}:${ss}.${ms}`;
}

export function formatFullTs(date: Date, useUtc = false): string {
  const yyyy = useUtc ? date.getUTCFullYear() : date.getFullYear();
  const mm = String((useUtc ? date.getUTCMonth() : date.getMonth()) + 1).padStart(2, '0');
  const dd = String(useUtc ? date.getUTCDate() : date.getDate()).padStart(2, '0');
  const hh = String(useUtc ? date.getUTCHours() : date.getHours()).padStart(2, '0');
  const min = String(useUtc ? date.getUTCMinutes() : date.getMinutes()).padStart(2, '0');
  const ss = String(useUtc ? date.getUTCSeconds() : date.getSeconds()).padStart(2, '0');
  const ms = String(useUtc ? date.getUTCMilliseconds() : date.getMilliseconds()).padStart(3, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}.${ms}`;
}

export function formatFullTsFromIso(ts: string, useUtc = false): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return formatFullTs(d, useUtc);
}

export interface LogsExplorerPrefs {
  useUtc: boolean;
  displayMode: 'original' | 'table';
  lineBreak: boolean;
  showLineNum: boolean;
  showLogTime: boolean;
  rowsPerPage: number;
  drawerSize: 'small' | 'medium' | 'large';
  showChart: boolean;
  histogramGroupBy: HistogramGroupBy;
  fieldsSidebarOpen?: boolean;
}

export const LOGS_EXPLORER_PREFS_STORAGE_KEY = 'perses_logs_explorer_prefs_v1';

export const DEFAULT_LOGS_EXPLORER_PREFS: LogsExplorerPrefs = {
  useUtc: false,
  displayMode: 'original',
  lineBreak: false,
  showLineNum: true,
  showLogTime: true,
  rowsPerPage: 30,
  drawerSize: 'medium',
  showChart: true,
  histogramGroupBy: 'level',
};

const VALID_ROWS_PER_PAGE = new Set([15, 30, 50, 100]);

function resolveStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  return null;
}

export function loadLogsExplorerPrefs(storage?: Storage | null): LogsExplorerPrefs {
  const store = resolveStorage(storage);
  if (!store) return { ...DEFAULT_LOGS_EXPLORER_PREFS };
  try {
    const raw = store.getItem(LOGS_EXPLORER_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LOGS_EXPLORER_PREFS };
    const parsed = JSON.parse(raw) as Partial<Record<keyof LogsExplorerPrefs, unknown>>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_LOGS_EXPLORER_PREFS };

    const nextPrefs: LogsExplorerPrefs = {
      useUtc: typeof parsed.useUtc === 'boolean' ? parsed.useUtc : DEFAULT_LOGS_EXPLORER_PREFS.useUtc,
      displayMode:
        parsed.displayMode === 'original' || parsed.displayMode === 'table'
          ? parsed.displayMode
          : DEFAULT_LOGS_EXPLORER_PREFS.displayMode,
      lineBreak: typeof parsed.lineBreak === 'boolean' ? parsed.lineBreak : DEFAULT_LOGS_EXPLORER_PREFS.lineBreak,
      showLineNum:
        typeof parsed.showLineNum === 'boolean' ? parsed.showLineNum : DEFAULT_LOGS_EXPLORER_PREFS.showLineNum,
      showLogTime:
        typeof parsed.showLogTime === 'boolean' ? parsed.showLogTime : DEFAULT_LOGS_EXPLORER_PREFS.showLogTime,
      rowsPerPage:
        typeof parsed.rowsPerPage === 'number' && VALID_ROWS_PER_PAGE.has(parsed.rowsPerPage)
          ? parsed.rowsPerPage
          : DEFAULT_LOGS_EXPLORER_PREFS.rowsPerPage,
      drawerSize:
        parsed.drawerSize === 'small' || parsed.drawerSize === 'medium' || parsed.drawerSize === 'large'
          ? parsed.drawerSize
          : DEFAULT_LOGS_EXPLORER_PREFS.drawerSize,
      showChart: typeof parsed.showChart === 'boolean' ? parsed.showChart : DEFAULT_LOGS_EXPLORER_PREFS.showChart,
      histogramGroupBy:
        typeof parsed.histogramGroupBy === 'string' && sanitizeLogsQLFieldName(parsed.histogramGroupBy)
          ? sanitizeLogsQLFieldName(parsed.histogramGroupBy)
          : DEFAULT_LOGS_EXPLORER_PREFS.histogramGroupBy,
    };
    if (typeof parsed.fieldsSidebarOpen === 'boolean') {
      nextPrefs.fieldsSidebarOpen = parsed.fieldsSidebarOpen;
    }
    return nextPrefs;
  } catch {
    return { ...DEFAULT_LOGS_EXPLORER_PREFS };
  }
}

export function saveLogsExplorerPrefs(prefs: LogsExplorerPrefs, storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(LOGS_EXPLORER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildFallbackBuckets(
  entries: NormalizedLogEntry[],
  startMs: number,
  endMs: number,
  useUtc = false,
): VictoriaLogHitBucket[] {
  const bucketCount = 48;
  const span = Math.max(1000, endMs - startMs);
  const stepMs = span / bucketCount;
  const bucketsCounts: Array<Record<LogLevel, number>> = Array.from({ length: bucketCount }, () => ({
    error: 0,
    warning: 0,
    info: 0,
    debug: 0,
    other: 0,
  }));

  for (const entry of entries) {
    const t = entry.timestampMs || new Date(entry.timestamp).getTime();
    if (!Number.isFinite(t)) continue;
    const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((t - startMs) / stepMs)));
    bucketsCounts[idx][entry.severity] += 1;
  }

  return bucketsCounts.map((counts, i) => {
    const d = new Date(startMs + i * stepMs);
    const dEnd = new Date(startMs + (i + 1) * stepMs);
    const count = counts.error + counts.warning + counts.info + counts.debug + counts.other;
    return {
      timestamp: d.toISOString(),
      endTimestamp: dEnd.toISOString(),
      label: formatBucketTimeLabel(d, useUtc),
      count,
      counts,
    };
  });
}

export function LevelBadge({ level }: { level: LogLevel }) {
  const meta = LEVEL_META[level];
  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        px: 0.75,
        py: 0.15,
        borderRadius: 0.75,
        fontSize: 10.5,
        fontWeight: 700,
        fontFamily: 'monospace',
        letterSpacing: '0.03em',
        color: '#FFFFFF',
        bgcolor: meta.color,
        minWidth: 46,
        lineHeight: 1.4,
      }}
    >
      {meta.short}
    </Box>
  );
}
