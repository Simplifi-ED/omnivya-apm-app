import { test, expect, expectAnyVisible } from '../fixtures';
import { ROUTES } from '../../src/constants';

test.describe('Capacity', () => {
  test.beforeEach(async ({ gotoPage }) => {
    await gotoPage(`/${ROUTES.Capacity}`);
  });

  test('renders toolbar, empty-state, or table — never blank', async ({ page }) => {
    await expectAnyVisible(
      [page.getByText('Capacity metrics unavailable'), page.getByText('Waste by namespace'), page.locator('table')],
      { message: 'Capacity page did not render any meaningful content' }
    );
  });

  test('nav chrome and tabs are visible', async ({ page }) => {
    const chrome = page
      .getByRole('heading', { name: /Capacity/i })
      .or(page.getByRole('link', { name: /Capacity/i }))
      .or(page.getByRole('tab', { name: /Overview/i }));
    await expect(chrome.first()).toBeVisible({ timeout: 15_000 });

    await expect(page.getByRole('tab', { name: /Overview/i }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('tab', { name: /Namespaces/i }).first()).toBeVisible();
    await expect(page.getByRole('tab', { name: /Nodes/i }).first()).toBeVisible();
    await expect(page.getByRole('tab', { name: /Right-sizing/i }).first()).toBeVisible();
  });

  test('right-sizing tab switches without blanking the page', async ({ page }) => {
    await page
      .getByRole('tab', { name: /Right-sizing/i })
      .first()
      .click();
    await expectAnyVisible(
      [
        page.getByText('No recommendations'),
        page.getByText(/Burstable|Workload|Confidence/i),
        page.getByRole('alert'),
        page.locator('table'),
      ],
      { message: 'Right-sizing tab did not render' }
    );
  });

  test('namespaces and nodes tabs switch cleanly and preserve URL state', async ({ page }) => {
    await page
      .getByRole('tab', { name: /Namespaces/i })
      .first()
      .click();
    await expect(page).toHaveURL(/capTab=namespaces/);
    const panel = page.getByRole('tabpanel');
    await expectAnyVisible(
      [
        panel.getByText('Capacity metrics unavailable'),
        panel.getByRole('heading', { name: 'Namespaces' }),
        panel.locator('table'),
      ],
      { message: 'Namespaces tab did not render' }
    );

    await page.getByRole('tab', { name: /Nodes/i }).first().click();
    await expect(page).toHaveURL(/capTab=nodes/);
    await expectAnyVisible(
      [
        panel.getByText('Capacity metrics unavailable'),
        panel.getByRole('heading', { name: 'Nodes' }),
        panel.getByText('No node metrics available.'),
        panel.locator('table'),
      ],
      { message: 'Nodes tab did not render' }
    );
  });

  test('predict drawer opens when namespaces have data and handles < 2h range', async ({ page }) => {
    const predictBtn = page.getByRole('button', { name: /Predict CPU/i }).first();
    const unavailable = page.getByText('Capacity metrics unavailable');
    const matched = await expectAnyVisible([predictBtn, unavailable], {
      timeout: 15_000,
      message: 'Capacity page did not reach a populated or unavailable state',
    });
    if (matched === unavailable) {
      test.skip(true, 'Capacity data unavailable in this environment');
      return;
    }
    await predictBtn.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectAnyVisible(
      [page.getByText('Widen the time range'), page.getByText(/Method:/i), page.getByText('No predict data')],
      { message: 'Predict drawer did not render content' }
    );
  });

  test('right-sizing workload filter chip renders when workload URL param is set', async ({ gotoPage, page }) => {
    await gotoPage(`/${ROUTES.Capacity}?capTab=rightsizing&workload=orders-api`);
    await expect(page).toHaveURL(/capTab=rightsizing/);
    await expect(page).toHaveURL(/workload=orders-api/);
    await expectAnyVisible(
      [
        page.getByRole('button', { name: /Workload: orders-api/i }),
        page.getByText('No recommendations'),
        page.getByText('Capacity metrics unavailable'),
      ],
      { message: 'Right-sizing workload filter view did not render' }
    );
  });
});
