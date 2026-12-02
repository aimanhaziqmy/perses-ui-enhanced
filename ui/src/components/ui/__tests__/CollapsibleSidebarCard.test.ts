import { createTheme, ThemeProvider } from '@mui/material/styles';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import { createPersesTheme } from '../../../theme/persesTheme';
import {
  CollapsibleSidebarCard,
  readSidebarOpenState,
  writeSidebarOpenState,
} from '../CollapsibleSidebarCard';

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

describe('CollapsibleSidebarCard storage helpers', () => {
  it('defaults to expanded (true) on first visit when key is absent', () => {
    const storage = createMemoryStorage();
    expect(readSidebarOpenState('perses.sidebar.hosts.open', true, storage)).toBe(true);
    expect(readSidebarOpenState('perses.sidebar.hosts.open', false, storage)).toBe(false);
  });

  it('persists and reads boolean open/collapsed state per storage key', () => {
    const storage = createMemoryStorage();
    writeSidebarOpenState('perses.sidebar.hosts.open', false, storage);
    writeSidebarOpenState('perses.sidebar.site-settings.open', true, storage);

    expect(readSidebarOpenState('perses.sidebar.hosts.open', true, storage)).toBe(false);
    expect(readSidebarOpenState('perses.sidebar.site-settings.open', false, storage)).toBe(true);
    expect(readSidebarOpenState('perses.sidebar.alert-rules.open', true, storage)).toBe(true);
  });

  it('falls back to defaultOpen when stored value is invalid', () => {
    const storage = createMemoryStorage();
    storage.setItem('perses.sidebar.hosts.open', 'invalid');
    expect(readSidebarOpenState('perses.sidebar.hosts.open', true, storage)).toBe(true);

    storage.setItem('perses.sidebar.hosts.open', '');
    expect(readSidebarOpenState('perses.sidebar.hosts.open', false, storage)).toBe(false);
  });

  it('handles null or throwing storage gracefully without throwing', () => {
    expect(readSidebarOpenState('perses.sidebar.hosts.open', true, null)).toBe(true);
    expect(() => writeSidebarOpenState('perses.sidebar.hosts.open', false, null)).not.toThrow();

    const throwingStorage = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };

    expect(readSidebarOpenState('perses.sidebar.hosts.open', true, throwingStorage)).toBe(true);
    expect(() =>
      writeSidebarOpenState('perses.sidebar.hosts.open', false, throwingStorage),
    ).not.toThrow();
  });
});

describe('CollapsibleSidebarCard component rendering', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('renders expanded sidebar with header, collapse button, and children by default', () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: createPersesTheme('light') },
        createElement(CollapsibleSidebarCard, {
          title: 'Site settings',
          storageKey: 'perses.sidebar.site-settings.open',
          children: createElement('div', null, 'Branding Navigation'),
        }),
      ),
    );

    expect(html).toContain('Site settings');
    expect(html).toContain('aria-label="Collapse Site settings sidebar"');
    expect(html).toContain('Branding Navigation');
    expect(html).not.toContain('aria-label="Expand Site settings sidebar"');
  });

  it('renders collapsed 38px strip with vertical label when localStorage has false', () => {
    const storage = createMemoryStorage();
    storage.setItem('perses.sidebar.hosts.open', 'false');
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage },
      configurable: true,
      writable: true,
    });

    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: createPersesTheme('dark') },
        createElement(CollapsibleSidebarCard, {
          title: 'Host filters',
          collapsedLabel: 'Filters (12)',
          storageKey: 'perses.sidebar.hosts.open',
          children: createElement('div', null, 'All hosts (12)'),
        }),
      ),
    );

    expect(html).toContain('Filters (12)');
    expect(html).toContain('aria-label="Expand Host filters sidebar"');
    expect(html).toContain('writing-mode:vertical-rl');
    expect(html).not.toContain('All hosts (12)');
    expect(html).not.toContain('aria-label="Collapse Host filters sidebar"');
  });

  it('falls back gracefully when rendered with a default MUI theme without palette.surface', () => {
    const html = renderToStaticMarkup(
      createElement(
        ThemeProvider,
        { theme: createTheme() },
        createElement(CollapsibleSidebarCard, {
          title: 'Rule filters',
          storageKey: 'perses.sidebar.alert-rules.open',
          defaultOpen: false,
          children: createElement('div', null, 'Rule groups'),
        }),
      ),
    );

    expect(html).toContain('Rule filters');
    expect(html).toContain('aria-label="Expand Rule filters sidebar"');
    expect(html).not.toContain('Rule groups');
  });
});
