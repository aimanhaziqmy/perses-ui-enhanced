import { describe, expect, it } from 'vitest';

import type { NormalizedLogEntry } from '../api/logDatasource';
import {
  DEFAULT_TABLE_COLUMNS,
  LOGS_TABLE_COLUMNS_STORAGE_KEY,
  computeBatchFieldValues,
  loadTableColumns,
  mergeDiscoveredFields,
  mergeFieldValues,
  readEntryFieldValue,
  resetTableColumns,
  saveTableColumns,
  toggleTableColumn,
} from '../fieldDiscovery';
import { loadLogsExplorerPrefs, saveLogsExplorerPrefs, DEFAULT_LOGS_EXPLORER_PREFS } from '../logsExplorerHelpers';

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

function makeEntry(overrides: Partial<NormalizedLogEntry> = {}): NormalizedLogEntry {
  return {
    id: 'e-1',
    timestamp: '2026-11-18T10:00:00.000Z',
    timestampMs: Date.parse('2026-11-18T10:00:00.000Z'),
    severity: 'error',
    message: 'connection refused',
    namespace: 'team-a',
    pod: 'api-0',
    container: 'api',
    stream: '{kubernetes.pod_namespace="team-a"}',
    labels: {
      'kubernetes.pod_namespace': 'team-a',
      'kubernetes.pod_name': 'api-0',
      'kubernetes.container_name': 'api',
      level: 'error',
      status: '502',
    },
    raw: {},
    ...overrides,
  };
}

describe('fieldDiscovery helpers', () => {
  it('merges remote field_names with loaded entries and separates core vs context fields', () => {
    const entries = [
      makeEntry(),
      makeEntry({
        id: 'e-2',
        severity: 'info',
        labels: {
          'kubernetes.pod_namespace': 'team-b',
          'kubernetes.pod_name': 'web-1',
          level: 'info',
        },
      }),
    ];
    const remote = [
      { value: '_stream_id', hits: 999 },
      { value: '_msg', hits: 500 },
      { value: 'kubernetes.pod_namespace', hits: 450 },
      { value: 'http.method', hits: 120 },
    ];

    const { coreFields, contextFields } = mergeDiscoveredFields(remote, entries);

    expect(coreFields.map((f) => f.name)).toEqual(['_time', 'level', '_msg']);
    expect(coreFields.find((f) => f.name === '_msg')?.hits).toBe(500);
    expect(coreFields.find((f) => f.name === '_msg')?.batchCount).toBe(2);

    const contextNames = contextFields.map((f) => f.name);
    expect(contextNames).not.toContain('_stream_id');
    expect(contextNames).toContain('kubernetes.pod_namespace');
    expect(contextNames).toContain('http.method');
    expect(contextNames).toContain('status');
    expect(contextFields[0].name).toBe('kubernetes.pod_namespace');
  });

  it('computes batch field values and merges with remote field_values', () => {
    const entries = [
      makeEntry({ labels: { status: '502' } }),
      makeEntry({ id: 'e-2', labels: { status: '502' } }),
      makeEntry({ id: 'e-3', labels: { status: '200' } }),
    ];
    const batch = computeBatchFieldValues(entries, 'status');
    expect(batch).toEqual([
      { value: '502', hits: 2 },
      { value: '200', hits: 1 },
    ]);

    const merged = mergeFieldValues(
      [
        { value: '200', hits: 900 },
        { value: '404', hits: 50 },
      ],
      batch,
      2,
    );
    expect(merged).toEqual([
      { value: '200', hits: 900, batchHits: 1 },
      { value: '404', hits: 50, batchHits: 0 },
    ]);
  });

  it('reads normalized and label fields via readEntryFieldValue', () => {
    const entry = makeEntry();
    expect(readEntryFieldValue(entry, '_time')).toBe('2026-11-18T10:00:00.000Z');
    expect(readEntryFieldValue(entry, '_msg')).toBe('connection refused');
    expect(readEntryFieldValue(entry, 'kubernetes.pod_namespace')).toBe('team-a');
    expect(readEntryFieldValue(entry, 'status')).toBe('502');
    expect(readEntryFieldValue(entry, 'missing')).toBe('');
  });

  it('persists per-datasource table columns, toggles safely, and resets to default', () => {
    const storage = createMemoryStorage();
    expect(loadTableColumns('global:vl', storage)).toEqual(DEFAULT_TABLE_COLUMNS);

    saveTableColumns('global:vl', ['level', 'status'], storage);
    saveTableColumns('project:prod:vl', ['kubernetes.container_name', '_msg'], storage);

    expect(loadTableColumns('global:vl', storage)).toEqual(['level', 'status']);
    expect(loadTableColumns('project:prod:vl', storage)).toEqual(['kubernetes.container_name', '_msg']);

    // Cannot remove the last remaining column
    expect(toggleTableColumn(['status'], 'status')).toEqual(['status']);
    expect(toggleTableColumn(['status'], 'level')).toEqual(['status', 'level']);
    expect(toggleTableColumn(['status', 'level'], 'status')).toEqual(['level']);

    // Corrupt storage falls back to default
    storage.setItem(LOGS_TABLE_COLUMNS_STORAGE_KEY, '{bad-json');
    expect(loadTableColumns('global:vl', storage)).toEqual(DEFAULT_TABLE_COLUMNS);

    // Reset removes only the targetKey
    saveTableColumns('global:vl', ['status'], storage);
    saveTableColumns('project:prod:vl', ['_msg'], storage);
    expect(resetTableColumns('global:vl', storage)).toEqual(DEFAULT_TABLE_COLUMNS);
    expect(loadTableColumns('global:vl', storage)).toEqual(DEFAULT_TABLE_COLUMNS);
    expect(loadTableColumns('project:prod:vl', storage)).toEqual(['_msg']);
  });

  it('persists fieldsSidebarOpen and arbitrary histogramGroupBy in explorer prefs', () => {
    const storage = createMemoryStorage();
    saveLogsExplorerPrefs(
      {
        ...DEFAULT_LOGS_EXPLORER_PREFS,
        fieldsSidebarOpen: false,
        histogramGroupBy: 'kubernetes.pod_namespace',
      },
      storage,
    );
    const loaded = loadLogsExplorerPrefs(storage);
    expect(loaded.fieldsSidebarOpen).toBe(false);
    expect(loaded.histogramGroupBy).toBe('kubernetes.pod_namespace');
  });
});
