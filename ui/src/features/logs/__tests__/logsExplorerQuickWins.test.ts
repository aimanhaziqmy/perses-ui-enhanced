import { describe, expect, it } from 'vitest';

import { formatBucketTimeLabel } from '@/lib/api/logs';
import {
  DEFAULT_LOGS_EXPLORER_PREFS,
  LOGS_EXPLORER_PREFS_STORAGE_KEY,
  TIME_RANGES,
  buildFallbackBuckets,
  formatCompactTs,
  formatFullTs,
  formatFullTsFromIso,
  formatRangeLabel,
  fromDatetimeLocalValue,
  loadLogsExplorerPrefs,
  saveLogsExplorerPrefs,
  toDatetimeLocalValue,
  validateCustomTimeRange,
} from '../logsExplorerHelpers';
import {
  MAX_QUERY_HISTORY_ITEMS,
  QUERY_HISTORY_STORAGE_KEY,
  appendQueryHistory,
  clearQueryHistory,
  filterQueryHistory,
  loadQueryHistory,
} from '../queryHistory';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('timezone formatting (useUtc)', () => {
  const iso = '2026-11-18T23:45:12.089Z';
  const date = new Date(iso);

  it('formats compact timestamps in UTC when useUtc is true and Local when false', () => {
    expect(formatCompactTs(iso, true)).toBe('11-18 23:45:12.089');

    const pad = (n: number, len = 2) => String(n).padStart(len, '0');
    const expectedLocal = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
    expect(formatCompactTs(iso, false)).toBe(expectedLocal);
    expect(formatCompactTs('not-a-date', true)).toBe('not-a-date');
  });

  it('formats full timestamps and ISO strings in UTC and Local', () => {
    expect(formatFullTs(date, true)).toBe('2026-11-18 23:45:12.089');
    expect(formatFullTsFromIso(iso, true)).toBe('2026-11-18 23:45:12.089');
    expect(formatFullTsFromIso('invalid', true)).toBe('invalid');

    const pad = (n: number, len = 2) => String(n).padStart(len, '0');
    const expectedLocal = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
    expect(formatFullTs(date, false)).toBe(expectedLocal);
  });

  it('formats histogram bucket labels and fallback buckets in UTC when useUtc is true', () => {
    expect(formatBucketTimeLabel(iso, true)).toBe('23:45');
    expect(formatBucketTimeLabel(iso, true, 86400)).toBe('23:45');
    expect(formatBucketTimeLabel(iso, true, 86401)).toBe('11-18 23:45');
    expect(formatBucketTimeLabel('bad-ts', true)).toBe('bad-ts');

    const startMs = Date.parse('2026-11-18T23:00:00.000Z');
    const endMs = Date.parse('2026-11-18T23:48:00.000Z');
    const buckets = buildFallbackBuckets([], startMs, endMs, true);
    expect(buckets).toHaveLength(48);
    expect(buckets[0].label).toBe('23:00');
    expect(buckets[1].label).toBe('23:01');

    const multiDayStartMs = Date.parse('2026-11-10T00:00:00.000Z');
    const multiDayEndMs = Date.parse('2026-11-15T00:00:00.000Z');
    const multiDayBuckets = buildFallbackBuckets([], multiDayStartMs, multiDayEndMs, true);
    expect(multiDayBuckets[0].label).toBe('11-10 00:00');
  });
});

describe('extended multi-day presets and custom time range helpers', () => {
  it('includes 2d, 5d, 7d, 14d, and 30d presets alongside sub-day presets', () => {
    expect(TIME_RANGES.map((r) => r.minutes)).toEqual([15, 60, 360, 1440, 2880, 7200, 10080, 20160, 43200]);
  });

  it('converts between ISO timestamps and datetime-local strings in UTC and validates end > start', () => {
    const startLocal = toDatetimeLocalValue('2026-11-10T08:30:00.000Z', true);
    const endLocal = toDatetimeLocalValue('2026-11-15T14:45:00.000Z', true);
    expect(startLocal).toBe('2026-11-10T08:30');
    expect(endLocal).toBe('2026-11-15T14:45');
    expect(fromDatetimeLocalValue(startLocal, true)).toBe('2026-11-10T08:30:00.000Z');
    expect(fromDatetimeLocalValue('2026-02-30T10:00', true)).toBeNull();

    expect(validateCustomTimeRange(startLocal, endLocal, true)).toEqual({
      valid: true,
      startIso: '2026-11-10T08:30:00.000Z',
      endIso: '2026-11-15T14:45:00.000Z',
    });
    expect(validateCustomTimeRange(endLocal, startLocal, true).valid).toBe(false);
    expect(validateCustomTimeRange(startLocal, startLocal, true).valid).toBe(false);
    expect(validateCustomTimeRange('', endLocal, true).valid).toBe(false);
  });

  it('formats preset, multi-day, and custom range labels', () => {
    expect(formatRangeLabel(7200)).toBe('Last 5 days');
    expect(formatRangeLabel(4320)).toBe('3d');
    expect(formatRangeLabel(60, '2026-11-10T08:30:00.000Z', '2026-11-15T14:45:00.000Z', true)).toBe(
      '11-10 08:30 ~ 11-15 14:45',
    );
  });
});

describe('logs explorer display preferences persistence', () => {
  it('saves and loads valid preferences and falls back safely on invalid/corrupt data', () => {
    const storage = createMemoryStorage();
    expect(loadLogsExplorerPrefs(storage)).toEqual(DEFAULT_LOGS_EXPLORER_PREFS);

    const custom = {
      useUtc: true,
      displayMode: 'table' as const,
      lineBreak: true,
      showLineNum: false,
      showLogTime: false,
      rowsPerPage: 50,
      drawerSize: 'large' as const,
      showChart: false,
      histogramGroupBy: 'container' as const,
    };
    saveLogsExplorerPrefs(custom, storage);
    expect(loadLogsExplorerPrefs(storage)).toEqual(custom);

    storage.setItem(LOGS_EXPLORER_PREFS_STORAGE_KEY, '{corrupt json');
    expect(loadLogsExplorerPrefs(storage)).toEqual(DEFAULT_LOGS_EXPLORER_PREFS);

    storage.setItem(
      LOGS_EXPLORER_PREFS_STORAGE_KEY,
      JSON.stringify({ rowsPerPage: 999, displayMode: 'invalid', useUtc: true, liveOrder: 'bogus' }),
    );
    expect(loadLogsExplorerPrefs(storage)).toEqual({
      ...DEFAULT_LOGS_EXPLORER_PREFS,
      useUtc: true,
    });

    saveLogsExplorerPrefs({ ...DEFAULT_LOGS_EXPLORER_PREFS, liveOrder: 'oldest-first' }, storage);
    expect(loadLogsExplorerPrefs(storage).liveOrder).toBe('oldest-first');
  });
});

describe('query history ring buffer', () => {
  it('appends newest entries first and enforces the 100-entry ring buffer cap', () => {
    const storage = createMemoryStorage();

    for (let i = 1; i <= 105; i++) {
      appendQueryHistory(
        {
          id: `id-${i}`,
          timestamp: `2026-11-18T10:00:${String(i % 60).padStart(2, '0')}Z`,
          targetKey: 'global:victorialogs',
          query: `level:="error" #${i}`,
          rangeMinutes: 60,
          durationMs: 12,
          count: i,
        },
        storage,
      );
    }

    const loaded = loadQueryHistory(storage);
    expect(loaded).toHaveLength(MAX_QUERY_HISTORY_ITEMS);
    expect(loaded[0].id).toBe('id-105');
    expect(loaded[loaded.length - 1].id).toBe('id-6');
  });

  it('normalizes empty query, filters by query or targetKey, and clears history', () => {
    const storage = createMemoryStorage();

    appendQueryHistory(
      {
        id: 'a',
        timestamp: '2026-11-18T10:00:00.000Z',
        targetKey: 'global:prod-logs',
        query: '   ',
        rangeMinutes: 15,
        durationMs: -5,
        count: 42,
      },
      storage,
    );
    appendQueryHistory(
      {
        id: 'b',
        timestamp: '2026-11-18T10:05:00.000Z',
        targetKey: 'project:staging:vl',
        query: 'stream:="k8s_events" OOMKilled',
        rangeMinutes: 60,
        durationMs: 88,
        count: 3,
      },
      storage,
    );

    const all = loadQueryHistory(storage);
    expect(all[1].query).toBe('*');
    expect(all[1].durationMs).toBe(0);

    expect(filterQueryHistory(all, 'oomkilled')).toHaveLength(1);
    expect(filterQueryHistory(all, 'prod-logs')).toHaveLength(1);
    expect(filterQueryHistory(all, '')).toHaveLength(2);

    const cleared = clearQueryHistory(storage);
    expect(cleared).toEqual([]);
    expect(storage.getItem(QUERY_HISTORY_STORAGE_KEY)).toBeNull();
    expect(loadQueryHistory(storage)).toEqual([]);
  });

  it('preserves customStartIso and customEndIso in query history entries', () => {
    const storage = createMemoryStorage();
    appendQueryHistory(
      {
        id: 'custom-1',
        timestamp: '2026-11-18T10:00:00.000Z',
        targetKey: 'global:victorialogs',
        query: 'level:="error"',
        rangeMinutes: 60,
        customStartIso: '2026-11-10T08:00:00.000Z',
        customEndIso: '2026-11-15T12:00:00.000Z',
        durationMs: 25,
        count: 10,
      },
      storage,
    );

    const loaded = loadQueryHistory(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].customStartIso).toBe('2026-11-10T08:00:00.000Z');
    expect(loaded[0].customEndIso).toBe('2026-11-15T12:00:00.000Z');
  });

  it('handles corrupt JSON or invalid items in storage gracefully', () => {
    const storage = createMemoryStorage();
    storage.setItem(QUERY_HISTORY_STORAGE_KEY, 'not-json');
    expect(loadQueryHistory(storage)).toEqual([]);

    storage.setItem(QUERY_HISTORY_STORAGE_KEY, JSON.stringify([{ bad: true }, null]));
    expect(loadQueryHistory(storage)).toEqual([]);
  });
});
