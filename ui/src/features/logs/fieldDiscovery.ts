import type { VictoriaLogFieldItem } from '@/lib/api/logs';
import { sanitizeLogsQLFieldName } from '@/lib/api/logs';
import type { NormalizedLogEntry } from './api/logDatasource';

export const CORE_LOG_FIELDS = ['_time', 'level', '_msg', 'msg'] as const;
const CORE_FIELD_SET = new Set<string>(CORE_LOG_FIELDS);
const ALWAYS_CORE_FIELDS = ['_time', 'level', '_msg'] as const;

export interface DiscoveredFieldInfo {
  name: string;
  hits: number;
  batchCount: number;
  isCore: boolean;
}

export interface MergedFieldValueItem {
  value: string;
  hits: number;
  batchHits: number;
}

export function readEntryFieldValue(entry: NormalizedLogEntry, field: string): string {
  if (field === '_time') return entry.timestamp;
  if (field === '_msg' || field === 'msg') {
    if (field === 'msg' && entry.labels.msg !== undefined) return entry.labels.msg;
    return entry.message;
  }
  if (field === '_stream') return entry.stream;
  if (field === 'level') return entry.labels.level || entry.severity;
  if (field === 'kubernetes.pod_namespace') {
    return entry.labels['kubernetes.pod_namespace'] || entry.namespace;
  }
  if (field === 'kubernetes.pod_name') {
    return entry.labels['kubernetes.pod_name'] || entry.pod;
  }
  if (field === 'kubernetes.container_name') {
    return entry.labels['kubernetes.container_name'] || entry.container;
  }
  return entry.labels[field] ?? '';
}

export function mergeDiscoveredFields(
  remoteFields: VictoriaLogFieldItem[],
  entries: NormalizedLogEntry[],
): { coreFields: DiscoveredFieldInfo[]; contextFields: DiscoveredFieldInfo[] } {
  const batchCounts = new Map<string, number>();

  for (const entry of entries) {
    if (entry.timestamp) {
      batchCounts.set('_time', (batchCounts.get('_time') ?? 0) + 1);
    }
    if (entry.labels.level || entry.severity !== 'other') {
      batchCounts.set('level', (batchCounts.get('level') ?? 0) + 1);
    }
    if (entry.message) {
      batchCounts.set('_msg', (batchCounts.get('_msg') ?? 0) + 1);
    }
    if (entry.stream) {
      batchCounts.set('_stream', (batchCounts.get('_stream') ?? 0) + 1);
    }
    for (const [key, val] of Object.entries(entry.labels)) {
      if (val !== '') {
        batchCounts.set(key, (batchCounts.get(key) ?? 0) + 1);
      }
    }
  }

  const remoteMap = new Map<string, number>();
  for (const item of remoteFields) {
    const name = item.value.trim();
    if (!name || name === '_stream_id') continue;
    remoteMap.set(name, Math.max(remoteMap.get(name) ?? 0, item.hits));
  }

  const allNames = new Set<string>([...ALWAYS_CORE_FIELDS, ...remoteMap.keys(), ...batchCounts.keys()]);
  const coreFields: DiscoveredFieldInfo[] = [];
  const contextFields: DiscoveredFieldInfo[] = [];

  for (const name of allNames) {
    if (name === '_stream_id') continue;
    const batchCount = batchCounts.get(name) ?? 0;
    const remoteHits = remoteMap.get(name);
    const hits = remoteHits !== undefined ? remoteHits : batchCount;
    const isCore = CORE_FIELD_SET.has(name);
    const info: DiscoveredFieldInfo = { name, hits, batchCount, isCore };
    if (isCore) {
      coreFields.push(info);
    } else {
      contextFields.push(info);
    }
  }

  const coreOrder = new Map<string, number>(CORE_LOG_FIELDS.map((f, idx) => [f, idx]));
  coreFields.sort((a, b) => (coreOrder.get(a.name) ?? 99) - (coreOrder.get(b.name) ?? 99));
  contextFields.sort((a, b) => b.hits - a.hits || b.batchCount - a.batchCount || a.name.localeCompare(b.name));

  return { coreFields, contextFields };
}

export function computeBatchFieldValues(entries: NormalizedLogEntry[], field: string): VictoriaLogFieldItem[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const val = readEntryFieldValue(entry, field).trim();
    if (!val) continue;
    counts.set(val, (counts.get(val) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([value, hits]) => ({ value, hits }))
    .sort((a, b) => b.hits - a.hits || a.value.localeCompare(b.value));
}

export function mergeFieldValues(
  remoteValues: VictoriaLogFieldItem[],
  batchValues: VictoriaLogFieldItem[],
  limit = 15,
): MergedFieldValueItem[] {
  const merged = new Map<string, MergedFieldValueItem>();

  for (const item of remoteValues) {
    if (!item.value) continue;
    const prev = merged.get(item.value);
    merged.set(item.value, {
      value: item.value,
      hits: Math.max(prev?.hits ?? 0, item.hits),
      batchHits: prev?.batchHits ?? 0,
    });
  }

  for (const item of batchValues) {
    if (!item.value) continue;
    const prev = merged.get(item.value);
    merged.set(item.value, {
      value: item.value,
      hits: prev ? Math.max(prev.hits, item.hits) : item.hits,
      batchHits: item.hits,
    });
  }

  return Array.from(merged.values())
    .sort((a, b) => b.hits - a.hits || b.batchHits - a.batchHits || a.value.localeCompare(b.value))
    .slice(0, Math.max(1, limit));
}

export const LOGS_TABLE_COLUMNS_STORAGE_KEY = 'perses_logs_table_columns_v1';
export const DEFAULT_TABLE_COLUMNS: readonly string[] = [
  'kubernetes.pod_namespace',
  'kubernetes.pod_name',
  '_msg',
  '_stream',
];

function resolveStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  return null;
}

function readAllTableColumnsMap(store: Storage): Record<string, string[]> {
  try {
    const raw = store.getItem(LOGS_TABLE_COLUMNS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, string[]>;
  } catch {
    return {};
  }
}

export function sanitizeTableColumns(columns: unknown): string[] {
  if (!Array.isArray(columns)) return [...DEFAULT_TABLE_COLUMNS];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const col of columns) {
    if (typeof col !== 'string') continue;
    const safe = sanitizeLogsQLFieldName(col);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    valid.push(safe);
  }
  return valid.length > 0 ? valid : [...DEFAULT_TABLE_COLUMNS];
}

export function loadTableColumns(targetKey: string, storage?: Storage | null): string[] {
  const store = resolveStorage(storage);
  if (!store || !targetKey) return [...DEFAULT_TABLE_COLUMNS];
  const map = readAllTableColumnsMap(store);
  const entry = map[targetKey];
  if (!Array.isArray(entry)) return [...DEFAULT_TABLE_COLUMNS];
  return sanitizeTableColumns(entry);
}

export function saveTableColumns(targetKey: string, columns: string[], storage?: Storage | null): string[] {
  const normalized = sanitizeTableColumns(columns);
  const store = resolveStorage(storage);
  if (!store || !targetKey) return normalized;
  try {
    const map = readAllTableColumnsMap(store);
    map[targetKey] = normalized;
    store.setItem(LOGS_TABLE_COLUMNS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
  return normalized;
}

export function resetTableColumns(targetKey: string, storage?: Storage | null): string[] {
  const store = resolveStorage(storage);
  if (store && targetKey) {
    try {
      const map = readAllTableColumnsMap(store);
      delete map[targetKey];
      if (Object.keys(map).length === 0) {
        store.removeItem(LOGS_TABLE_COLUMNS_STORAGE_KEY);
      } else {
        store.setItem(LOGS_TABLE_COLUMNS_STORAGE_KEY, JSON.stringify(map));
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  return [...DEFAULT_TABLE_COLUMNS];
}

export function toggleTableColumn(columns: string[], field: string): string[] {
  const safe = sanitizeLogsQLFieldName(field);
  if (!safe) return columns;
  if (columns.includes(safe)) {
    const next = columns.filter((c) => c !== safe);
    return next.length > 0 ? next : columns;
  }
  return [...columns, safe];
}
