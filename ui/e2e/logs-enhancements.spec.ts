import { expect, test, type Page } from '@playwright/test';

async function installLogsMocks(page: Page) {
  await page.addInitScript(() => {
    window.sessionStorage.setItem('perses-current-user', 'admin');
    window.localStorage.setItem('perses-theme-mode', 'light');
    window.localStorage.removeItem('perses_logs_explorer_prefs_v1');
    window.localStorage.removeItem('perses_logs_query_tabs_v1');
    window.localStorage.removeItem('perses_logs_query_history_v1');
  });

  const baseMs = Date.now() - 120_000;
  const staticLogs = Array.from({ length: 25 }, (_, i) => ({
    _time: new Date(baseMs + i * 1000).toISOString(),
    _msg: `static-log-${i + 1}`,
    _stream: '{kubernetes.pod_namespace="payments-prod",kubernetes.container_name="checkout-api"}',
    level: i % 5 === 0 ? 'error' : 'info',
    'kubernetes.pod_namespace': 'payments-prod',
    'kubernetes.container_name': 'checkout-api',
  }));

  const capturedQueries: Array<{ query: string; start: string | null; end: string | null }> = [];
  let livePollCount = 0;

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;

    if (!pathname.startsWith('/api/') && !pathname.startsWith('/proxy/')) {
      return route.continue();
    }

    const json = (data: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(data),
      });

    if (pathname === '/api/public/branding') {
      return json({ appName: 'Perses', appSubtitle: 'Observability', orgName: 'Obs', logoUrl: '', logoText: 'P' });
    }
    if (pathname === '/api/me') {
      return json({
        authenticated: true,
        authEnabled: true,
        username: 'admin',
        sub: 'admin',
        isSiteAdmin: true,
        roles: ['admin'],
        allowedViews: ['dashboards', 'metrics', 'logs', 'traces', 'alerts', 'events', 'hosts', 'datasources', 'users', 'roles', 'settings', 'about'],
        workspaceIsolationEnabled: false,
        workspaces: [],
        allowedNamespaces: [],
        availableNamespaces: [],
        oidcEndSessionEnabled: false,
      });
    }
    if (pathname === '/api/config') {
      return json({ security: { enable_auth: true, readonly: false }, frontend: { explorer: { enable: true } } });
    }
    if (pathname === '/api/v1/health') {
      return json({ buildTime: '2026-01-01T00:00:00Z', version: '0.55.1', commit: 'test', database: true });
    }
    if (pathname === '/api/v1/globaldatasources') {
      return json([
        {
          kind: 'GlobalDatasource',
          metadata: { name: 'vlogs-main' },
          spec: {
            default: true,
            display: { name: 'VictoriaLogs Main' },
            plugin: { kind: 'VictoriaLogsDatasource', spec: { proxy: { kind: 'HTTPProxy', spec: { url: 'http://vl:9428' } } } },
          },
        },
      ]);
    }
    if (pathname === '/api/v1/projects' || pathname === '/api/v1/globalvariables') {
      return json([]);
    }
    if (pathname.startsWith('/api/v1/globalvariables/')) {
      return json({ message: 'not found' }, 404);
    }
    if (pathname === '/api/v1/users/admin/permissions') {
      return json({ '*': [{ actions: ['*'], scopes: ['*'] }] });
    }
    if (pathname.startsWith('/api/v1/')) {
      return json([]);
    }

    if (pathname.endsWith('/select/logsql/tail')) {
      return route.fulfill({ status: 404, body: 'tail disabled in mock to test poll fallback' });
    }

    if (pathname.endsWith('/select/logsql/query')) {
      const q = url.searchParams.get('query') ?? '*';
      const start = url.searchParams.get('start');
      const end = url.searchParams.get('end');

      // Live poll uses sort by (_time asc)
      if (q.includes('sort by (_time asc)')) {
        livePollCount += 1;
        const now = Date.now();
        let batch: typeof staticLogs = [];
        if (livePollCount === 1) {
          batch = Array.from({ length: 20 }, (_, i) => ({
            _time: new Date(now - (25_000 - i * 500)).toISOString(),
            _msg: `live-msg-${i + 1}`,
            _stream: '{kubernetes.pod_namespace="payments-prod",kubernetes.container_name="checkout-api"}',
            level: 'info',
            'kubernetes.pod_namespace': 'payments-prod',
            'kubernetes.container_name': 'checkout-api',
          }));
        } else if (livePollCount === 2) {
          batch = [
            {
              _time: new Date(now - 200).toISOString(),
              _msg: 'live-msg-21',
              _stream: '{kubernetes.pod_namespace="payments-prod",kubernetes.container_name="checkout-api"}',
              level: 'warn',
              'kubernetes.pod_namespace': 'payments-prod',
              'kubernetes.container_name': 'checkout-api',
            },
            {
              _time: new Date(now - 100).toISOString(),
              _msg: 'live-msg-22',
              _stream: '{kubernetes.pod_namespace="payments-prod",kubernetes.container_name="checkout-api"}',
              level: 'error',
              'kubernetes.pod_namespace': 'payments-prod',
              'kubernetes.container_name': 'checkout-api',
            },
          ];
        } else if (livePollCount === 3) {
          batch = [
            {
              _time: new Date(now - 50).toISOString(),
              _msg: 'live-msg-23',
              _stream: '{kubernetes.pod_namespace="payments-prod",kubernetes.container_name="checkout-api"}',
              level: 'info',
              'kubernetes.pod_namespace': 'payments-prod',
              'kubernetes.container_name': 'checkout-api',
            },
          ];
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/x-ndjson',
          body: batch.map((e) => JSON.stringify(e)).join('\n'),
        });
      }

      if (!q.includes('stats by')) {
        capturedQueries.push({ query: q, start, end });
      }

      return route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: [...staticLogs].reverse().map((e) => JSON.stringify(e)).join('\n'),
      });
    }

    if (pathname.endsWith('/select/logsql/hits')) {
      return json({ hits: [{ timestamps: [new Date(baseMs).toISOString()], values: [25] }] });
    }
    if (pathname.endsWith('/select/logsql/field_names')) {
      return json({ values: [{ value: 'level', hits: 25 }] });
    }
    if (pathname.endsWith('/select/logsql/field_values')) {
      return json({ values: [{ value: 'info', hits: 20 }] });
    }

    return json({});
  });

  return { capturedQueries };
}

test.describe('Logs Explorer enhancements', () => {
  test('fullscreen expands results card, toggles query bar, and Esc closes drawer before exiting fullscreen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installLogsMocks(page);

    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto('/explore/logs', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('static-log-25')).toBeVisible();

    const fsBtn = page.getByRole('button', { name: 'Expand to fullscreen' });
    const customBtn = page.getByRole('button', { name: 'Custom time range' });
    await expect(fsBtn).toBeVisible();
    await expect(customBtn).toBeVisible();

    expect(Math.round((await fsBtn.boundingBox())!.height)).toBe(34);
    expect(Math.round((await customBtn.boundingBox())!.height)).toBe(34);

    // Enter fullscreen
    await fsBtn.click();
    await expect(page.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show query bar' })).toBeVisible();
    await expect(page.getByPlaceholder(/Enter LogsQL query/)).toHaveCount(0);

    // Results TableContainer fills viewport height beyond normal 580px cap
    const tableHeight = await page.locator('.MuiTableContainer-root').evaluate((el) => el.getBoundingClientRect().height);
    expect(tableHeight).toBeGreaterThan(700);

    // Show & hide query bar inside fullscreen
    await page.getByRole('button', { name: 'Show query bar' }).click();
    await expect(page.getByPlaceholder(/Enter LogsQL query/)).toBeVisible();
    await page.getByRole('button', { name: 'Hide query bar' }).click();
    await expect(page.getByPlaceholder(/Enter LogsQL query/)).toHaveCount(0);

    // Open LogDetailDrawer, press Esc -> closes drawer first while staying fullscreen
    await page.getByText('static-log-25').click();
    await expect(page.getByRole('button', { name: 'Close detail drawer' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Close detail drawer' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible();

    // Second Esc exits fullscreen
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Expand to fullscreen' })).toBeVisible();
    await expect(page.getByPlaceholder(/Enter LogsQL query/)).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('supports multi-day presets, custom datetime-local validation, and history custom range restore', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { capturedQueries } = await installLogsMocks(page);

    const consoleWarnings: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'warning' || msg.type() === 'error') {
        consoleWarnings.push(msg.text());
      }
    });

    await page.goto('/explore/logs', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('static-log-25')).toBeVisible();

    // Select Last 5 days preset
    await page.getByRole('combobox', { name: 'Time range' }).click();
    await expect(page.getByRole('option', { name: 'Last 5 days' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Last 30 days' })).toBeVisible();
    await page.getByRole('option', { name: 'Last 5 days' }).click();

    await expect.poll(() => {
      const last = capturedQueries[capturedQueries.length - 1];
      if (!last?.start || !last?.end) return 0;
      return Math.round((Date.parse(last.end) - Date.parse(last.start)) / (60 * 60 * 1000));
    }).toBe(120);

    // Open Custom range popover and test validation
    await page.getByRole('button', { name: 'Custom time range' }).click();
    const startInput = page.locator('input[aria-label="Custom range start"]');
    const endInput = page.locator('input[aria-label="Custom range end"]');
    await startInput.fill('2026-11-15T10:00');
    await endInput.fill('2026-11-10T10:00');
    await expect(page.getByText('End time must be after start time.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply range' })).toBeDisabled();

    // Apply valid 10-day range
    await startInput.fill('2026-11-05T08:00');
    await endInput.fill('2026-11-15T08:00');
    await expect(page.getByRole('button', { name: 'Apply range' })).toBeEnabled();
    await page.getByRole('button', { name: 'Apply range' }).click();

    await expect.poll(() => {
      const last = capturedQueries[capturedQueries.length - 1];
      if (!last?.start || !last?.end) return 0;
      return Math.round((Date.parse(last.end) - Date.parse(last.start)) / (24 * 60 * 60 * 1000));
    }).toBe(10);

    // Switch back to Last 1 hour, then restore custom range from Query History
    await page.getByRole('combobox', { name: 'Time range' }).click();
    await page.getByRole('option', { name: 'Last 1 hour' }).click();
    await expect(page.getByRole('combobox', { name: 'Time range' })).toContainText('Last 1 hour');

    await page.getByRole('button', { name: 'Query History' }).click();
    await expect(page.getByText('Query History')).toBeVisible();
    await page.getByRole('button', { name: 'Load' }).nth(1).click();
    await expect(page.getByRole('combobox', { name: 'Time range' })).toContainText('Custom range');

    // Re-selecting Custom range from the Select while already active still opens the popover
    await page.getByRole('combobox', { name: 'Time range' }).click();
    await page.getByRole('option', { name: 'Custom range…' }).click();
    await expect(page.getByText(/Custom Time Range/)).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    const muiOutOfRange = consoleWarnings.filter((w) => w.includes('out-of-range'));
    expect(muiOutOfRange).toEqual([]);
  });

  test('live tail defaults to newest-first, queues when paused, flushes on Jump to Latest, keeps drawer anchored, and toggles order without clearing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installLogsMocks(page);

    await page.goto('/explore/logs', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Live', exact: true }).click();

    const newestToggle = page.getByRole('button', { name: 'Newest first' });
    const oldestToggle = page.getByRole('button', { name: 'Oldest first' });
    await expect(newestToggle).toHaveAttribute('aria-pressed', 'true');
    expect(Math.round((await newestToggle.boundingBox())!.height)).toBe(34);
    expect(Math.round((await oldestToggle.boundingBox())!.height)).toBe(34);
    await expect(page.getByText('live-msg-20')).toBeVisible();

    // Pause by scrolling down past 48px
    await page.evaluate(() => {
      const container = document.querySelector('[style*="font-family: monospace"]') as HTMLElement | null;
      // Find the scrollable live container
      const candidates = Array.from(document.querySelectorAll('div')).filter(
        (el) => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto',
      );
      const scroller = candidates.find((el) => el.textContent?.includes('live-msg-20')) ?? container;
      if (scroller) {
        scroller.scrollTop = 180;
        scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
      }
    });

    await expect(page.getByRole('button', { name: /Jump to Latest/ }).first()).toBeVisible();

    // Next poll brings live-msg-21 and live-msg-22 into paused queue without jitter
    await expect(page.getByRole('button', { name: 'Jump to Latest (+2 new)' }).first()).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('live-msg-22')).toHaveCount(0);

    // Click Jump to Latest to flush queued entries and scroll back to top (newest at top)
    await page.getByRole('button', { name: 'Jump to Latest (+2 new)' }).first().click();
    await expect(page.getByText('live-msg-22')).toBeVisible();
    await expect(page.getByText('live-msg-21')).toBeVisible();
    const y22 = (await page.getByText('live-msg-22').boundingBox())!.y;
    const y20 = (await page.getByText('live-msg-20').boundingBox())!.y;
    expect(y22).toBeLessThan(y20);

    // Click live-msg-21 to open LogDetailDrawer and verify it stays anchored when live-msg-23 arrives
    await page.getByText('live-msg-21').click();
    await expect(page.getByRole('button', { name: 'Close detail drawer' })).toBeVisible();
    await expect(page.getByText('live-msg-23')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('.MuiDrawer-root').getByText('live-msg-21')).toBeVisible();
    await page.getByRole('button', { name: 'Close detail drawer' }).click();

    // Toggle to Oldest first without clearing the live buffer
    await oldestToggle.click();
    await expect(oldestToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Live Tail · 23 / 2,000 FIFO')).toBeVisible();
  });
});
