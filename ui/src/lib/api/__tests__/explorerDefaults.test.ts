import { describe, expect, it } from 'vitest';

import {
  DEFAULT_EXPLORER_DEFAULTS,
  LOGS_EXPLORER_PREFS_STORAGE_KEY,
  explorerDefaultsToPrefs,
  hasPersonalLogsExplorerPrefs,
  loadLogsExplorerPrefs,
  normalizeExplorerDefaults,
  resetLogsExplorerPrefs,
  saveLogsExplorerPrefs,
} from '../explorerDefaults';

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

describe('explorerDefaults & user preferences merge', () => {
  it('normalizes cluster-wide explorer defaults and rejects invalid values', () => {
    expect(normalizeExplorerDefaults(null)).toEqual(DEFAULT_EXPLORER_DEFAULTS);
    expect(
      normalizeExplorerDefaults({
        defaultUseUtc: true,
        defaultDisplayMode: 'table',
        defaultLineBreak: true,
        defaultRowsPerPage: 100,
        defaultShowFieldsSidebar: false,
        defaultShowChart: false,
      }),
    ).toEqual({
      defaultUseUtc: true,
      defaultDisplayMode: 'table',
      defaultLineBreak: true,
      defaultRowsPerPage: 100,
      defaultShowFieldsSidebar: false,
      defaultShowChart: false,
    });

    expect(
      normalizeExplorerDefaults({
        defaultUseUtc: 'yes',
        defaultDisplayMode: 'grid',
        defaultRowsPerPage: 999,
      }),
    ).toEqual(DEFAULT_EXPLORER_DEFAULTS);
  });

  it('merges personal localStorage overrides on top of cluster defaults and supports reset', () => {
    const storage = createMemoryStorage();
    const clusterDefaults = {
      defaultUseUtc: true,
      defaultDisplayMode: 'table' as const,
      defaultLineBreak: true,
      defaultRowsPerPage: 50,
      defaultShowFieldsSidebar: false,
      defaultShowChart: false,
    };

    expect(hasPersonalLogsExplorerPrefs(storage)).toBe(false);
    expect(loadLogsExplorerPrefs(storage, clusterDefaults)).toEqual(explorerDefaultsToPrefs(clusterDefaults));

    // Partial personal override: user overrides useUtc=false and rowsPerPage=15, inherits rest from cluster defaults
    storage.setItem(
      LOGS_EXPLORER_PREFS_STORAGE_KEY,
      JSON.stringify({ useUtc: false, rowsPerPage: 15, displayMode: 'invalid' }),
    );
    expect(hasPersonalLogsExplorerPrefs(storage)).toBe(true);
    const merged = loadLogsExplorerPrefs(storage, clusterDefaults);
    expect(merged.useUtc).toBe(false);
    expect(merged.rowsPerPage).toBe(15);
    expect(merged.displayMode).toBe('table');
    expect(merged.lineBreak).toBe(true);
    expect(merged.fieldsSidebarOpen).toBe(false);
    expect(merged.showChart).toBe(false);

    // Full save and reset back to cluster defaults
    saveLogsExplorerPrefs({ ...merged, fieldsSidebarOpen: true }, storage);
    expect(loadLogsExplorerPrefs(storage, clusterDefaults).fieldsSidebarOpen).toBe(true);

    resetLogsExplorerPrefs(storage);
    expect(hasPersonalLogsExplorerPrefs(storage)).toBe(false);
    expect(loadLogsExplorerPrefs(storage, clusterDefaults)).toEqual(explorerDefaultsToPrefs(clusterDefaults));
  });
});
