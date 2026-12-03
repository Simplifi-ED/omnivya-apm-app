import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FunnelsPage from './FunnelsPage';

jest.mock('../../utils/useFetch', () => ({
  useFetch: () => ({
    data: {
      columns: ['level', 'users'],
      rows: [
        [1, 60],
        [2, 30],
        [3, 10],
      ],
      meta: { query_ms: 2, rows_scanned: 100 },
    },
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

describe('FunnelsPage', () => {
  it('renders conversion summary and supports adding a step', () => {
    render(
      <MemoryRouter>
        <FunnelsPage embedded />
      </MemoryRouter>
    );

    expect(screen.getByText('Conversion (10%)')).toBeInTheDocument();
    expect(screen.getByText('1. user_signed_up')).toBeInTheDocument();
    expect(screen.getByText('-60 dropped')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
    expect(screen.getByText('4.')).toBeInTheDocument();
  });
});
