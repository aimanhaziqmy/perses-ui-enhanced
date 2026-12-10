import { fetchGlobalJsonConfig, saveGlobalJsonConfig } from '@/lib/api/http';
import type { HistogramGroupBy } from '@/lib/api/logs';
import { sanitizeLogsQLFieldName } from '@/lib/api/logs';

export interface ExplorerDefaultsConfig {
  defaultUseUtc: boolean;
  defaultDisplayMode: 'original' | 'table';
  defaultLineBreak: boolean;
  defaultRowsPerPage: number;
  defaultShowFieldsSidebar: boolean;
  defaultShowChart: boolean;
}

export const DEFAULT_EXPLORER_DEFAULTS: ExplorerDefaultsConfig = {
  defaultUseUtc: false,
  defaultDisplayMode: 'original',
  defaultLineBreak: false,
  defaultRowsPerPage: 30,
  defaultShowFieldsSidebar: true,
  defaultShowChart: true,
};

export const EXPLORER_DEFAULTS_VAR_NAME = 'explorer_defaults_config';
export const EXPLORER_DEFAULTS_STORAGE_KEY = 'perses-explorer-defaults-config';
export const LOGS_PREFS_UPDATED_EVENT = 'perses:logs-explorer-prefs-updated';

const VALID_ROWS_PER_PAGE = new Set([15, 30, 50, 100]);

export function normalizeExplorerDefaults(raw: unknown): ExplorerDefaultsConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_EXPLORER_DEFAULTS };
  const obj = raw as Partial<Record<keyof ExplorerDefaultsConfig, unknown>>;
  return {
    defaultUseUtc:
      typeof obj.defaultUseUtc === 'boolean' ? obj.defaultUseUtc : DEFAULT_EXPLORER_DEFAULTS.defaultUseUtc,
    defaultDisplayMode:
      obj.defaultDisplayMode === 'original' || obj.defaultDisplayMode === 'table'
        ? obj.defaultDisplayMode
        : DEFAULT_EXPLORER_DEFAULTS.defaultDisplayMode,
    defaultLineBreak:
      typeof obj.defaultLineBreak === 'boolean' ? obj.defaultLineBreak : DEFAULT_EXPLORER_DEFAULTS.defaultLineBreak,
    defaultRowsPerPage:
      typeof obj.defaultRowsPerPage === 'number' && VALID_ROWS_PER_PAGE.has(obj.defaultRowsPerPage)
        ? obj.defaultRowsPerPage
        : DEFAULT_EXPLORER_DEFAULTS.defaultRowsPerPage,
    defaultShowFieldsSidebar:
      typeof obj.defaultShowFieldsSidebar === 'boolean'
        ? obj.defaultShowFieldsSidebar
        : DEFAULT_EXPLORER_DEFAULTS.defaultShowFieldsSidebar,
    defaultShowChart:
      typeof obj.defaultShowChart === 'boolean' ? obj.defaultShowChart : DEFAULT_EXPLORER_DEFAULTS.defaultShowChart,
  };
}

export function getLocalExplorerDefaults(storage?: Storage | null): ExplorerDefaultsConfig {
  const store = resolveStorage(storage);
  if (!store) return { ...DEFAULT_EXPLORER_DEFAULTS };
  try {
    const raw = store.getItem(EXPLORER_DEFAULTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_EXPLORER_DEFAULTS };
    return normalizeExplorerDefaults(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_EXPLORER_DEFAULTS };
  }
}

export function setLocalExplorerDefaults(
  cfg: ExplorerDefaultsConfig,
  storage?: Storage | null,
): ExplorerDefaultsConfig {
  const normalized = normalizeExplorerDefaults(cfg);
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(EXPLORER_DEFAULTS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota errors
    }
  }
  return normalized;
}

export async function fetchExplorerDefaultsConfig(): Promise<ExplorerDefaultsConfig> {
  const local = getLocalExplorerDefaults();
  return fetchGlobalJsonConfig(
    EXPLORER_DEFAULTS_VAR_NAME,
    EXPLORER_DEFAULTS_STORAGE_KEY,
    normalizeExplorerDefaults,
    local,
    { allowUnauthorizedFallback: true },
  );
}

export async function saveExplorerDefaultsConfig(cfg: ExplorerDefaultsConfig): Promise<ExplorerDefaultsConfig> {
  const normalized = normalizeExplorerDefaults(cfg);
  return saveGlobalJsonConfig(
    EXPLORER_DEFAULTS_VAR_NAME,
    EXPLORER_DEFAULTS_STORAGE_KEY,
    normalized,
    'Explorer Defaults Configuration',
    'Cluster-wide default settings for Logs Explorer.',
  );
}

export type LiveLogOrder = 'newest-first' | 'oldest-first';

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
  liveOrder?: LiveLogOrder;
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

function resolveStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  return null;
}

export function explorerDefaultsToPrefs(defaults: ExplorerDefaultsConfig): LogsExplorerPrefs {
  const normalized = normalizeExplorerDefaults(defaults);
  return {
    ...DEFAULT_LOGS_EXPLORER_PREFS,
    useUtc: normalized.defaultUseUtc,
    displayMode: normalized.defaultDisplayMode,
    lineBreak: normalized.defaultLineBreak,
    rowsPerPage: normalized.defaultRowsPerPage,
    showChart: normalized.defaultShowChart,
    fieldsSidebarOpen: normalized.defaultShowFieldsSidebar,
  };
}

export function hasPersonalLogsExplorerPrefs(storage?: Storage | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(LOGS_EXPLORER_PREFS_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadLogsExplorerPrefs(
  storage?: Storage | null,
  clusterDefaults?: ExplorerDefaultsConfig,
): LogsExplorerPrefs {
  const basePrefs = clusterDefaults ? explorerDefaultsToPrefs(clusterDefaults) : { ...DEFAULT_LOGS_EXPLORER_PREFS };
  const store = resolveStorage(storage);
  if (!store) return basePrefs;
  try {
    const raw = store.getItem(LOGS_EXPLORER_PREFS_STORAGE_KEY);
    if (!raw) return basePrefs;
    const parsed = JSON.parse(raw) as Partial<Record<keyof LogsExplorerPrefs, unknown>>;
    if (!parsed || typeof parsed !== 'object') return basePrefs;

    const nextPrefs: LogsExplorerPrefs = {
      useUtc: typeof parsed.useUtc === 'boolean' ? parsed.useUtc : basePrefs.useUtc,
      displayMode:
        parsed.displayMode === 'original' || parsed.displayMode === 'table'
          ? parsed.displayMode
          : basePrefs.displayMode,
      lineBreak: typeof parsed.lineBreak === 'boolean' ? parsed.lineBreak : basePrefs.lineBreak,
      showLineNum: typeof parsed.showLineNum === 'boolean' ? parsed.showLineNum : basePrefs.showLineNum,
      showLogTime: typeof parsed.showLogTime === 'boolean' ? parsed.showLogTime : basePrefs.showLogTime,
      rowsPerPage:
        typeof parsed.rowsPerPage === 'number' && VALID_ROWS_PER_PAGE.has(parsed.rowsPerPage)
          ? parsed.rowsPerPage
          : basePrefs.rowsPerPage,
      drawerSize:
        parsed.drawerSize === 'small' || parsed.drawerSize === 'medium' || parsed.drawerSize === 'large'
          ? parsed.drawerSize
          : basePrefs.drawerSize,
      showChart: typeof parsed.showChart === 'boolean' ? parsed.showChart : basePrefs.showChart,
      histogramGroupBy:
        typeof parsed.histogramGroupBy === 'string' && sanitizeLogsQLFieldName(parsed.histogramGroupBy)
          ? sanitizeLogsQLFieldName(parsed.histogramGroupBy)
          : basePrefs.histogramGroupBy,
    };
    if (typeof parsed.fieldsSidebarOpen === 'boolean') {
      nextPrefs.fieldsSidebarOpen = parsed.fieldsSidebarOpen;
    } else if (basePrefs.fieldsSidebarOpen !== undefined) {
      nextPrefs.fieldsSidebarOpen = basePrefs.fieldsSidebarOpen;
    }
    if (parsed.liveOrder === 'newest-first' || parsed.liveOrder === 'oldest-first') {
      nextPrefs.liveOrder = parsed.liveOrder;
    } else if (basePrefs.liveOrder !== undefined) {
      nextPrefs.liveOrder = basePrefs.liveOrder;
    }
    return nextPrefs;
  } catch {
    return basePrefs;
  }
}

export function saveLogsExplorerPrefs(prefs: LogsExplorerPrefs, storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(LOGS_EXPLORER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    if (storage === undefined && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LOGS_PREFS_UPDATED_EVENT));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function resetLogsExplorerPrefs(storage?: Storage | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(LOGS_EXPLORER_PREFS_STORAGE_KEY);
    if (storage === undefined && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(LOGS_PREFS_UPDATED_EVENT));
    }
  } catch {
    // Ignore storage errors
  }
}
