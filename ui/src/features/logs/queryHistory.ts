export const QUERY_HISTORY_STORAGE_KEY = 'perses_logs_query_history_v1';
export const MAX_QUERY_HISTORY_ITEMS = 100;

export interface QueryHistoryEntry {
  id: string;
  timestamp: string;
  targetKey: string;
  query: string;
  rangeMinutes: number;
  customStartIso?: string;
  customEndIso?: string;
  durationMs: number;
  count: number;
}

export interface AppendQueryHistoryInput {
  targetKey: string;
  query: string;
  rangeMinutes: number;
  customStartIso?: string;
  customEndIso?: string;
  durationMs: number;
  count: number;
  timestamp?: string;
  id?: string;
}

function resolveStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  return null;
}

function isValidEntry(item: unknown): item is QueryHistoryEntry {
  if (!item || typeof item !== 'object') return false;
  const obj = item as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.timestamp === 'string' &&
    typeof obj.targetKey === 'string' &&
    typeof obj.query === 'string' &&
    typeof obj.rangeMinutes === 'number' &&
    Number.isFinite(obj.rangeMinutes) &&
    (obj.customStartIso === undefined || typeof obj.customStartIso === 'string') &&
    (obj.customEndIso === undefined || typeof obj.customEndIso === 'string') &&
    typeof obj.durationMs === 'number' &&
    Number.isFinite(obj.durationMs) &&
    typeof obj.count === 'number' &&
    Number.isFinite(obj.count)
  );
}

export function loadQueryHistory(storage?: Storage | null): QueryHistoryEntry[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(QUERY_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidEntry).slice(0, MAX_QUERY_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

export function appendQueryHistory(
  input: AppendQueryHistoryInput,
  storage?: Storage | null,
): QueryHistoryEntry[] {
  const prev = loadQueryHistory(storage);
  const entry: QueryHistoryEntry = {
    id: input.id ?? `qh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: input.timestamp ?? new Date().toISOString(),
    targetKey: input.targetKey,
    query: input.query.trim() || '*',
    rangeMinutes: input.rangeMinutes,
    ...(input.customStartIso && input.customEndIso
      ? { customStartIso: input.customStartIso, customEndIso: input.customEndIso }
      : {}),
    durationMs: Math.max(0, Math.round(input.durationMs)),
    count: Math.max(0, Math.round(input.count)),
  };
  const next = [entry, ...prev].slice(0, MAX_QUERY_HISTORY_ITEMS);
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(QUERY_HISTORY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function clearQueryHistory(storage?: Storage | null): QueryHistoryEntry[] {
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.removeItem(QUERY_HISTORY_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return [];
}

export function filterQueryHistory(entries: QueryHistoryEntry[], search: string): QueryHistoryEntry[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return entries;
  return entries.filter(
    (item) =>
      item.query.toLowerCase().includes(needle) ||
      item.targetKey.toLowerCase().includes(needle),
  );
}
