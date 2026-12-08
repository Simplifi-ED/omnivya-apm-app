import { test, expect } from '../fixtures';

const ANALYTICS_TABS = ['Trends', 'Funnels', 'Retention', 'Paths', 'Events', 'Persons'];

async function mockAnalyticsCapabilities(page: import('@playwright/test').Page) {
  await page.route('**/api/plugins/omnivya-apm-app/resources/capabilities', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        environments: ['prod'],
        services: ['storefront'],
        analytics: { available: true, table: 'default.events' },
      }),
    })
  );
}

test.describe('Product Analytics Hub', () => {
  test('renders Analytics hub with all six tabs', async ({ gotoPage, page }) => {
    await gotoPage('analytics');
    await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
    for (const tab of ANALYTICS_TABS) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible();
    }
  });

  test('renders Trends time series with numeric epoch timestamps without Zoom to data', async ({ gotoPage, page }) => {
    const nowMs = Date.now();
    const dayMs = 86_400_000;
    await mockAnalyticsCapabilities(page);

    await page.route('**/api/plugins/omnivya-apm-app/resources/**/trends?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          columns: ['series', 't', 'breakdown', 'v'],
          rows: [
            ['page_viewed', nowMs - 3 * dayMs, '', 40],
            ['page_viewed', nowMs - 2 * dayMs, '', 60],
            ['page_viewed', nowMs - 1 * dayMs, '', 80],
            ['page_viewed', nowMs, '', 70],
          ],
          meta: { query_ms: 4, rows_scanned: 250 },
        }),
      })
    );

    await gotoPage('analytics?tab=trends&from=now-7d&to=now');

    await expect(page.getByText('250')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Zoom to data' })).toHaveCount(0);
    await expect(page.getByText('Data outside time range')).toHaveCount(0);
  });

  test('renders Persons drawer with accurate event count and session-grouped timeline', async ({ gotoPage, page }) => {
    const nowMs = Date.now();
    const personId = '0d118ddc-db0a-43f4-b08e-fcc53d6c3593';
    await mockAnalyticsCapabilities(page);

    await page.route('**/api/plugins/omnivya-apm-app/resources/**/persons?*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          columns: ['distinct_id', 'first_seen', 'last_seen', 'event_count', 'last_session_id'],
          rows: [[personId, nowMs - 15_000, nowMs - 15_000, 1, '8329367b-0000-0000-0000-000000001810']],
          meta: { query_ms: 3, rows_scanned: 1 },
        }),
      })
    );

    await page.route(`**/api/plugins/omnivya-apm-app/resources/**/persons/${encodeURIComponent(personId)}?*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          columns: ['ts', 'event', 'resolved_id', 'anon_id', 'session_id', 'platform', 'env'],
          rows: [
            [
              nowMs,
              'user_signed_up',
              '7962d258-0000-0000-0000-00000000c3ea',
              '07235c73-0000-0000-0000-00000000b6a9',
              '',
              'server',
              'prod',
            ],
            [
              nowMs - 5_000,
              'identify',
              '7962d258-0000-0000-0000-00000000c3ea',
              '07235c73-0000-0000-0000-00000000b6a9',
              '8329367b-0000-0000-0000-000000001810',
              'web',
              'prod',
            ],
            [
              nowMs - 15_000,
              'page_viewed',
              '7962d258-0000-0000-0000-00000000c3ea',
              '07235c73-0000-0000-0000-00000000b6a9',
              '8329367b-0000-0000-0000-000000001810',
              'web',
              'prod',
            ],
          ],
          meta: { query_ms: 4, rows_scanned: 3 },
        }),
      })
    );

    await gotoPage('analytics?tab=persons&from=now-7d&to=now');
    await page.getByRole('button', { name: personId }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByText('1 session')).toBeVisible();
    await expect(dialog.getByText('2 events')).toBeVisible();
    await expect(dialog.getByText('1 event')).toBeVisible();
    await expect(dialog.getByText('user_signed_up')).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Replay' })).toBeVisible();
  });
});
