import { test, expect } from '../fixtures';

const ANALYTICS_ROUTES = [
  { path: 'analytics/trends', heading: 'Trends' },
  { path: 'analytics/funnels', heading: 'Funnels' },
  { path: 'analytics/retention', heading: 'Retention' },
  { path: 'analytics/paths', heading: 'Paths' },
  { path: 'analytics/events', heading: 'Events Explorer' },
  { path: 'analytics/persons', heading: 'Persons' },
];

test.describe('Product Analytics Pages', () => {
  for (const route of ANALYTICS_ROUTES) {
    test(`renders ${route.heading} page`, async ({ gotoPage, page }) => {
      await gotoPage(route.path);
      await expect(page.getByRole('heading', { name: route.heading })).toBeVisible();
    });
  }
});
