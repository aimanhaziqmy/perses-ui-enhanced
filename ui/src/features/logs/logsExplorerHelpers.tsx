import { Box } from '@mui/material';

import type { LogLevel, VictoriaLogHitBucket } from '@/lib/api/logs';
import { formatBucketTimeLabel } from '@/lib/api/logs';
import { SEVERITY_TOKENS } from '@/theme/persesTheme';
import type { NormalizedLogEntry } from './api/logDatasource';

export type { LogsExplorerPrefs } from '@/lib/api/explorerDefaults';
export {
  DEFAULT_LOGS_EXPLORER_PREFS,
  LOGS_EXPLORER_PREFS_STORAGE_KEY,
  LOGS_PREFS_UPDATED_EVENT,
  explorerDefaultsToPrefs,
  hasPersonalLogsExplorerPrefs,
  loadLogsExplorerPrefs,
  resetLogsExplorerPrefs,
  saveLogsExplorerPrefs,
} from '@/lib/api/explorerDefaults';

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

export interface LogLevelMeta {
  label: string;
  short: string;
  color: string;
  contrastText: string;
}

export const LEVEL_META: Record<LogLevel, LogLevelMeta> = {
  error: { label: 'Error', short: 'ERR', ...SEVERITY_TOKENS.error },
  warning: { label: 'Warning', short: 'WARN', ...SEVERITY_TOKENS.warning },
  info: { label: 'Info', short: 'INFO', ...SEVERITY_TOKENS.info },
  debug: { label: 'Debug', short: 'DBG', ...SEVERITY_TOKENS.debug },
  other: { label: 'Other', short: 'OTHER', ...SEVERITY_TOKENS.other },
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
        color: meta.contrastText,
        bgcolor: meta.color,
        minWidth: 46,
        lineHeight: 1.4,
      }}
    >
      {meta.short}
    </Box>
  );
}
