import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TrendsPage from './TrendsPage';

jest.mock('../../utils/useFetch', () => ({
  useFetch: () => ({
    data: { columns: ['series', 't', 'breakdown', 'v'], rows: [], meta: { query_ms: 1, rows_scanned: 0 } },
    loading: false,
    error: null,
    refetch: jest.fn(),
  }),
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

describe('TrendsPage', () => {
  it('renders empty state when no events exist in range', () => {
    render(
      <MemoryRouter>
        <TrendsPage />
      </MemoryRouter>
    );
    expect(screen.getByText('Trends')).toBeInTheDocument();
    expect(screen.getByText('No events in range. Check collector pipeline.')).toBeInTheDocument();
  });
});
