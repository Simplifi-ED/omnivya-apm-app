import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import EventsPage from './EventsPage';

const mockUseFetch = jest.fn();

jest.mock('../../utils/useFetch', () => ({
  useFetch: (...args: unknown[]) => mockUseFetch(...args),
}));

jest.mock('../../utils/capabilities', () => ({
  useCapabilities: () => ({
    caps: { environments: ['prod'], analytics: { available: true, table: 'default.events' } },
    loading: false,
  }),
  getAnalytics: (caps: any) => caps?.analytics,
}));

jest.mock('../../utils/timeRange', () => ({
  useTimeRange: () => ({ from: 'now-7d', to: 'now', fromMs: 1000, toMs: 2000, refresh: jest.fn() }),
}));

describe('EventsPage', () => {
  beforeEach(() => {
    mockUseFetch.mockImplementation((_fn: unknown, deps: unknown[]) => {
      if (deps.length === 2) {
        return {
          data: {
            columns: ['event', '24h', '7d', 'users', 'last_seen'],
            rows: [
              ['page_viewed', 1200, 8400, 950, '2026-12-03'],
              ['custom_beta_click', 15, 42, 8, '2026-12-03'],
            ],
            meta: { query_ms: 1, rows_scanned: 200 },
          },
          loading: false,
          error: null,
          refetch: jest.fn(),
        };
      }
      return {
        data: { columns: [], rows: [], meta: { query_ms: 1, rows_scanned: 0 } },
        loading: false,
        error: null,
        refetch: jest.fn(),
      };
    });
  });

  it('filters events by search query and registry status', async () => {
    render(
      <MemoryRouter>
        <EventsPage embedded />
      </MemoryRouter>
    );

    expect(await screen.findByText('page_viewed')).toBeInTheDocument();
    expect(screen.getByText('custom_beta_click')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Unregistered' }));
    expect(screen.queryByText('page_viewed')).not.toBeInTheDocument();
    expect(screen.getByText('custom_beta_click')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    fireEvent.change(screen.getByPlaceholderText('Search events...'), { target: { value: 'page' } });
    expect(screen.getByText('page_viewed')).toBeInTheDocument();
    expect(screen.queryByText('custom_beta_click')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('page_viewed'));
    expect(screen.getByText('No events in range')).toBeInTheDocument();
  });
});
