import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TrendsPage from './TrendsPage';

const mockUseFetch = jest.fn();

jest.mock('@grafana/scenes', () => {
  const panel = () => ({ setTitle: () => panel(), setData: () => panel(), build: () => ({}) });
  return {
    EmbeddedScene: jest.fn().mockImplementation((cfg: unknown) => ({ ...(cfg as object), Component: () => null })),
    SceneDataNode: jest.fn().mockImplementation(() => ({ setState: jest.fn() })),
    SceneFlexLayout: jest.fn(),
    SceneFlexItem: jest.fn(),
    PanelBuilders: { timeseries: panel, barchart: panel },
  };
});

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
  ...jest.requireActual('../../utils/timeRange'),
  useTimeRange: () => ({ from: 'now-7d', to: 'now', fromMs: 1000, toMs: 2000, refresh: jest.fn() }),
}));

describe('TrendsPage', () => {
  beforeEach(() => {
    mockUseFetch.mockReturnValue({
      data: { columns: ['series', 't', 'breakdown', 'v'], rows: [], meta: { query_ms: 1, rows_scanned: 0 } },
      loading: false,
      error: null,
      refetch: jest.fn(),
    });
  });

  it('renders empty state when no events exist in range', () => {
    render(
      <MemoryRouter>
        <TrendsPage />
      </MemoryRouter>
    );
    expect(screen.getByText('Trends')).toBeInTheDocument();
    expect(screen.getByText('No events in range')).toBeInTheDocument();
  });

  it('supports adding a series and switching to table view', async () => {
    mockUseFetch.mockReturnValue({
      data: {
        columns: ['series', 't', 'breakdown', 'v'],
        rows: [
          ['page_viewed', '2026-12-01T00:00:00Z', '', 42],
          ['page_viewed', '2026-12-02T00:00:00Z', '', 58],
        ],
        meta: { query_ms: 2, rows_scanned: 100 },
      },
      loading: false,
      error: null,
      refetch: jest.fn(),
    });

    render(
      <MemoryRouter>
        <TrendsPage embedded />
      </MemoryRouter>
    );

    expect(screen.getByText('100')).toBeInTheDocument();
    const { SceneDataNode } = jest.requireMock('@grafana/scenes');
    const lastCall = SceneDataNode.mock.calls.at(-1)?.[0];
    expect(lastCall?.data?.timeRange?.from?.valueOf()).toBe(1000);
    expect(lastCall?.data?.timeRange?.to?.valueOf()).toBe(2000);

    fireEvent.click(screen.getByRole('button', { name: 'Add series' }));
    expect(screen.getByText('Series 2')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Table'));
    expect(await screen.findByText('42')).toBeInTheDocument();
  });

  it('parses numeric ClickHouse epoch timestamps into ms for SceneDataNode', () => {
    mockUseFetch.mockReturnValue({
      data: {
        columns: ['series', 't', 'breakdown', 'v'],
        rows: [
          ['page_viewed', 1796256000000, '', 42],
          ['page_viewed', 1796342400, '', 58],
        ],
        meta: { query_ms: 2, rows_scanned: 100 },
      },
      loading: false,
      error: null,
      refetch: jest.fn(),
    });

    render(
      <MemoryRouter>
        <TrendsPage embedded />
      </MemoryRouter>
    );

    const { SceneDataNode } = jest.requireMock('@grafana/scenes');
    const lastCall = SceneDataNode.mock.calls.at(-1)?.[0];
    const timeValues = lastCall?.data?.series?.[0]?.fields?.[0]?.values;
    expect(timeValues).toEqual([1796256000000, 1796342400000]);
  });
});
