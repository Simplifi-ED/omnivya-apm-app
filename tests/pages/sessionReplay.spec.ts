import { test, expect, PLUGIN_ROOT } from '../fixtures';

const NAMESPACE = '_';
const SERVICE = 'nova-frontend';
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
