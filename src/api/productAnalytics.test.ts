import { of } from 'rxjs';
import { queryTrends, queryFunnel, listAnalyticsEvents, searchPersons } from './productAnalytics';

const mockFetch = jest.fn();

jest.mock('@grafana/runtime', () => ({
  getBackendSrv: () => ({
    fetch: mockFetch,
  }),
}));

describe('productAnalytics API client', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockReturnValue(of({ data: { columns: [], rows: [], meta: { query_ms: 1, rows_scanned: 0 } } }));
  });

  it('posts trends with epoch-second time params', async () => {
    await queryTrends(1700000000000, 1700086400000, {
      series: [{ event: 'page_viewed', math: 'total' }],
      interval: 'day',
    });

    expect(mockFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: '/api/plugins/omnivya-apm-app/resources/analytics/trends?from=1700000000&to=1700086400',
      })
    );
  });

  it('posts funnel query to /analytics/funnel', async () => {
    await queryFunnel(1000, 2000, {
      steps: [{ event: 'user_signed_up' }, { event: 'feature_used' }],
      windowSeconds: 86400,
      firstOccurrenceOnly: true,
    });
    expect(mockFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: '/api/plugins/omnivya-apm-app/resources/analytics/funnel?from=1&to=2',
      })
    );
  });

  it('lists events and searches persons via GET', async () => {
    await listAnalyticsEvents('prod', 'web');
    expect(mockFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: '/api/plugins/omnivya-apm-app/resources/analytics/events?environment=prod&platform=web',
      })
    );

    await listAnalyticsEvents();
    expect(mockFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: '/api/plugins/omnivya-apm-app/resources/analytics/events',
      })
    );

    await searchPersons('user-123', 1000, 2000);
    expect(mockFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: '/api/plugins/omnivya-apm-app/resources/analytics/persons?from=1&to=2&q=user-123',
      })
    );
  });
});
