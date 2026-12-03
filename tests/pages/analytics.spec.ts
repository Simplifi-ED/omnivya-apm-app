import { test, expect } from '../fixtures';

const ANALYTICS_TABS = ['Trends', 'Funnels', 'Retention', 'Paths', 'Events', 'Persons'];

test.describe('Product Analytics Hub', () => {
  test('renders Analytics hub with all six tabs', async ({ gotoPage, page }) => {
    await gotoPage('analytics');
    await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
    for (const tab of ANALYTICS_TABS) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible();
    }
  });
});
