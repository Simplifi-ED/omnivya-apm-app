import { test, expect, PLUGIN_ROOT } from '../fixtures';

const NAMESPACE = '_';
const SERVICE = 'nova-frontend';
const SESSION_ID = 'sess-replay-e2e';
const ISSUE_NAMESPACE = 'myteam';
const ISSUE_SERVICE = 'myapp';
const ISSUE_ID = 'v1:replay-repro';

function sampleRrwebEvents(baseMs: number) {
  return [
    {
      type: 4,
      timestamp: baseMs,
      data: { href: 'https://app.example.com/', width: 1024, height: 768 },
    },
    {
      type: 2,
      timestamp: baseMs + 100,
      data: {
        node: {
          type: 0,
          id: 0,
          childNodes: [
            { type: 1, name: 'html', publicId: '', systemId: '', id: 1 },
            {
              type: 2,
              tagName: 'html',
              attributes: {},
              childNodes: [
                { type: 2, tagName: 'head', attributes: {}, childNodes: [], id: 2 },
                {
                  type: 2,
                  tagName: 'body',
                  attributes: {},
                  childNodes: [
                    {
                      type: 2,
                      tagName: 'h1',
                      attributes: {},
                      childNodes: [{ type: 3, id: 4, textContent: 'Visible replay fixture' }],
                      id: 3,
                    },
                  ],
                  id: 5,
                },
              ],
              id: 6,
            },
          ],
        },
        initialOffset: { left: 0, top: 0 },
      },
    },
    {
      type: 3,
      timestamp: baseMs + 30_000,
      data: { source: 0, positions: [], adds: [], removes: [], texts: [], attributes: [] },
    },
  ];
}

async function mockIssueDrawerRoutes(page: import('@playwright/test').Page, nowMs: number) {
  await page.route(
    `**/api/plugins/omnivya-apm-app/resources/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}/frontend`,
    (route) => route.fulfill({ json: { available: true, hasLoki: false, vitals: {} } })
  );

  await page.route(
    `**/api/plugins/omnivya-apm-app/resources/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}/issues?*`,
    (route) =>
      route.fulfill({
        json: {
          fingerprintVersion: 'v1',
          sources: { browser: true, serverLogs: false },
          issues: [
            {
              fingerprint: ISSUE_ID,
              source: 'browser',
              type: 'TypeError',
              title: 'Cannot read properties of undefined',
              memberHashes: [],
              count: 1,
              sessions: 1,
              firstSeenMs: nowMs - 20_000,
              lastSeenMs: nowMs - 20_000,
            },
          ],
        },
      })
  );

  await page.route(
    `**/api/plugins/omnivya-apm-app/resources/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}/issues/occurrences?*`,
    (route) =>
      route.fulfill({
        json: {
          occurrences: [
            {
              timeMs: nowMs - 20_000,
              type: 'TypeError',
              value: 'Cannot read properties of undefined',
              sessionId: SESSION_ID,
              pageUrl: 'https://app.example.com/checkout',
            },
          ],
          stats: {
            uniqueUsers: 1,
            uniqueSessions: 1,
            appVersions: ['1.0.0'],
            browsers: ['Chrome'],
            total: 1,
            firstSeenMs: nowMs - 20_000,
            lastSeenMs: nowMs - 20_000,
          },
        },
      })
  );
}

test('session replay renders captured content and working playback controls', async ({ page }) => {
  const baseMs = Date.now() - 30_000;
  const events = sampleRrwebEvents(baseMs);
  const pageErrors: string[] = [];
  const playerChunkResponses: number[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (response) => {
    if (response.url().includes('replay-player')) {
      playerChunkResponses.push(response.status());
    }
  });

  await page.route(
    `**/api/plugins/omnivya-apm-app/resources/services/${NAMESPACE}/${SERVICE}/frontend/sessions/${SESSION_ID}/replay/probe?*`,
    (route) =>
      route.fulfill({
        json: {
          hasChunks: true,
          mode: 'recording',
          chunkCount: events.length,
          eventCount: events.length,
          firstMs: baseMs,
        },
      })
  );
  await page.route(
    `**/api/plugins/omnivya-apm-app/resources/services/${NAMESPACE}/${SERVICE}/frontend/sessions/${SESSION_ID}/replay?*`,
    (route) =>
      route.fulfill({
        json: {
          events,
          mode: 'recording',
          chunkCount: events.length,
          eventCount: events.length,
          windowFromMs: baseMs,
          windowToMs: baseMs + 30_000,
          snapshotMs: baseMs + 100,
          hasMore: false,
        },
      })
  );

  await page.goto(
    `${PLUGIN_ROOT}/frontend/${NAMESPACE}/${SERVICE}?tab=sessions&sessionId=${SESSION_ID}&from=now-1h&to=now`
  );

  const container = page.getByTestId('replay-player-container');
  await expect(container).toBeVisible({ timeout: 15_000 });
  await expect(container.getByTestId('replay-controls')).toBeVisible();

  const iframe = container.locator('.replayer-wrapper iframe');
  await expect(iframe).toBeAttached();
  await expect
    .poll(() => iframe.evaluate((element) => element.contentDocument?.body?.textContent ?? ''))
    .toContain('Visible replay fixture');

  await page.setViewportSize({ width: 320, height: 900 });
  const playerWidth = await container.evaluate((element) => ({
    client: element.clientWidth,
    scroll: element.scrollWidth,
    controls: element.querySelector('[data-testid="replay-controls"]')?.scrollWidth ?? 0,
  }));
  expect(playerWidth.scroll).toBeLessThanOrEqual(playerWidth.client + 1);
  expect(playerWidth.controls).toBeLessThanOrEqual(playerWidth.client + 1);

  await container.getByRole('button', { name: 'Play replay' }).click();
  await expect(container.getByRole('button', { name: 'Pause replay' })).toBeVisible();
  await expect(container.getByRole('button', { name: '2x speed' })).toBeVisible();

  expect(playerChunkResponses).toContain(200);
  expect(pageErrors).toEqual([]);
});

test('exception drawer mounts replay content and its playback controls', async ({ gotoPage, page }) => {
  const nowMs = Date.now();
  const events = sampleRrwebEvents(nowMs - 30_000);
  const pageErrors: string[] = [];
  const chunkResponses: number[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (response) => {
    if (response.url().includes('replay-player')) {
      chunkResponses.push(response.status());
    }
  });

  await mockIssueDrawerRoutes(page, nowMs);
  await page.route(
    `**/api/plugins/omnivya-apm-app/resources/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}/frontend/sessions/${SESSION_ID}/replay/probe?*`,
    (route) => route.fulfill({ json: { hasChunks: true, mode: 'recording', chunkCount: events.length } })
  );
  await page.route(
    `**/api/plugins/omnivya-apm-app/resources/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}/frontend/sessions/${SESSION_ID}/replay?*`,
    (route) =>
      route.fulfill({ json: { events, mode: 'recording', chunkCount: events.length, eventCount: events.length } })
  );

  await gotoPage(`/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}?tab=frontend&from=now-1h&to=now`);
  await page.goto(
    `/a/omnivya-apm-app/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}?tab=frontend&issueId=${encodeURIComponent(ISSUE_ID)}&from=now-1h&to=now`
  );

  const playButton = page.getByRole('button', { name: /Play replay/i });
  await expect(playButton).toBeVisible({ timeout: 15_000 });
  await playButton.click();

  const container = page.getByTestId('replay-player-container');
  await expect(container).toBeVisible({ timeout: 15_000 });
  await expect(container.locator('.replayer-wrapper')).toBeVisible({ timeout: 15_000 });
  await expect(container.getByTestId('replay-controls')).toBeVisible({ timeout: 15_000 });

  const iframe = container.locator('iframe');
  await expect(iframe).toBeAttached({ timeout: 15_000 });
  const frameText = await iframe.evaluate((element) => {
    const document = (element as HTMLIFrameElement).contentDocument;
    return document?.body?.textContent ?? '';
  });
  expect(frameText).toContain('Visible replay fixture');

  await container.getByRole('button', { name: 'Play replay' }).click();
  await expect(container.getByRole('button', { name: 'Pause replay' })).toBeVisible();
  expect(chunkResponses).toContain(200);
  expect(pageErrors).toEqual([]);
});

test('probes exception replay within the backend 24-hour limit', async ({ gotoPage, page }) => {
  const nowMs = Date.now();
  await mockIssueDrawerRoutes(page, nowMs);
  await gotoPage(`/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}?tab=frontend&from=now-24h&to=now`);

  const probeResponse = page.waitForResponse(
    (response) => response.url().includes(`/frontend/sessions/${SESSION_ID}/replay/probe`),
    { timeout: 15_000 }
  );
  await page.goto(
    `/a/omnivya-apm-app/services/${ISSUE_NAMESPACE}/${ISSUE_SERVICE}?tab=frontend&issueId=${encodeURIComponent(ISSUE_ID)}&from=now-24h&to=now`
  );

  expect((await probeResponse).status()).toBe(200);
});
