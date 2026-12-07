import { test, expect } from '../fixtures';

const NAMESPACE = 'myteam';
const SERVICE = 'myapp';
const ISSUE_ID = 'v1:replay-repro';
const SESSION_ID = 'sess-replay-e2e';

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
          id: 1,
          childNodes: [
            {
              type: 2,
              id: 2,
              tagName: 'html',
              attributes: {},
              childNodes: [
                {
                  type: 2,
                  id: 3,
                  tagName: 'body',
                  attributes: {},
                  childNodes: [
                    {
                      type: 2,
                      id: 4,
                      tagName: 'h1',
                      attributes: {},
                      childNodes: [{ type: 3, id: 5, textContent: 'Masked checkout' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        initialOffset: { left: 0, top: 0 },
      },
    },
    {
      type: 3,
      timestamp: baseMs + 2000,
      data: { source: 1, positions: [{ x: 10, y: 20, id: 4, timeOffset: 0 }] },
    },
  ];
}

async function mockIssueDrawerRoutes(page: import('@playwright/test').Page, nowMs: number) {
  await page.route(`**/api/plugins/omnivya-apm-app/resources/services/${NAMESPACE}/${SERVICE}/frontend`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ available: true, hasLoki: false, vitals: {} }),
    })
  );

  await page.route(`**/api/plugins/omnivya-apm-app/resources/services/${NAMESPACE}/${SERVICE}/issues?*`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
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
      }),
    })
  );

  await page.route(
    `**/api/plugins/omnivya-apm-app/resources/services/${NAMESPACE}/${SERVICE}/issues/occurrences?*`,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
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
        }),
      })
  );
}

test.describe('Session Replay', () => {
  test('mounts real @grafana/rrweb-replay DOM, iframe, and controls in Chromium', async ({ gotoPage, page }) => {
    const nowMs = Date.now();
    const events = sampleRrwebEvents(nowMs - 30_000);
    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    const chunkResponses: number[] = [];
    page.on('response', (res) => {
      if (res.url().includes('replay-player')) {
        chunkResponses.push(res.status());
      }
    });

    await mockIssueDrawerRoutes(page, nowMs);

    await page.route(
      `**/api/plugins/omnivya-apm-app/resources/services/${NAMESPACE}/${SERVICE}/frontend/sessions/${SESSION_ID}/replay/probe?*`,
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ hasChunks: true, mode: 'recording', chunkCount: 3 }),
        })
    );

    await page.route(
      `**/api/plugins/omnivya-apm-app/resources/services/${NAMESPACE}/${SERVICE}/frontend/sessions/${SESSION_ID}/replay?*`,
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            events,
            mode: 'recording',
            chunkCount: 3,
            eventCount: events.length,
          }),
        })
    );

    // Navigate first without issueId so gotoPage's dismissOverlays does not close the ExceptionDrawer.
    await gotoPage(`/services/${NAMESPACE}/${SERVICE}?tab=frontend&from=now-1h&to=now`);
    await page.goto(
      `/a/omnivya-apm-app/services/${NAMESPACE}/${SERVICE}?tab=frontend&issueId=${encodeURIComponent(ISSUE_ID)}&from=now-1h&to=now`
    );

    const playBtn = page.getByRole('button', { name: /Play replay/i });
    await expect(playBtn).toBeVisible({ timeout: 15_000 });
    await playBtn.click();

    const container = page.getByTestId('replay-player-container');
    await expect(container).toBeVisible({ timeout: 15_000 });
    await expect(container.locator('.replayer-wrapper')).toBeVisible({ timeout: 15_000 });
    await expect(container.getByTestId('replay-controls')).toBeVisible({ timeout: 15_000 });

    const iframe = container.locator('iframe');
    await expect(iframe).toBeAttached({ timeout: 15_000 });
    const box = await iframe.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(0);
    expect(box!.height).toBeGreaterThan(0);

    const frameText = await iframe.evaluate((el) => {
      const doc = (el as HTMLIFrameElement).contentDocument;
      return doc?.body?.textContent ?? '';
    });
    expect(frameText).toContain('Masked checkout');

    // Exercise the React play/pause control against the live Replayer instance.
    await container.getByRole('button', { name: 'Play replay' }).click();
    await expect(container.getByRole('button', { name: 'Pause replay' })).toBeVisible();

    expect(chunkResponses).toContain(200);
    expect(pageErrors).toEqual([]);
  });

  test('probes replay within backend 24h limit when time picker is Last 24 hours', async ({ gotoPage, page }) => {
    const nowMs = Date.now();
    await mockIssueDrawerRoutes(page, nowMs);

    await gotoPage(`/services/${NAMESPACE}/${SERVICE}?tab=frontend&from=now-24h&to=now`);

    const probeResponsePromise = page.waitForResponse(
      (res) => res.url().includes(`/frontend/sessions/${SESSION_ID}/replay/probe`),
      { timeout: 15_000 }
    );

    await page.goto(
      `/a/omnivya-apm-app/services/${NAMESPACE}/${SERVICE}?tab=frontend&issueId=${encodeURIComponent(ISSUE_ID)}&from=now-24h&to=now`
    );

    const probeRes = await probeResponsePromise;
    expect(probeRes.status()).toBe(200);
  });
});
