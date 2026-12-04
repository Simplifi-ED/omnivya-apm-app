import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RetentionPage from './RetentionPage';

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
  useFetch: () => ({
    data: {
      columns: ['Cohort', 'Size', 'W0', 'W1'],
      rows: [
        ['2026-11-18', 100, 100, 45],
        ['2026-11-25', 80, 80, 32],
      ],
      meta: { query_ms: 3, rows_scanned: 180 },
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
  ...jest.requireActual('../../utils/timeRange'),
  useTimeRange: () => ({ from: 'now-30d', to: 'now', fromMs: 1000, toMs: 2000, refresh: jest.fn() }),
}));

describe('RetentionPage', () => {
  it('renders cohort heatmap percentages and switches to curve mode', () => {
    render(
      <MemoryRouter>
        <RetentionPage embedded />
      </MemoryRouter>
    );

    expect(screen.getByText('45%')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Curve'));
    expect(screen.queryByText('45%')).not.toBeInTheDocument();

    const { SceneDataNode } = jest.requireMock('@grafana/scenes');
    const lastCall = SceneDataNode.mock.calls.at(-1)?.[0];
    expect(lastCall?.data?.timeRange?.from?.valueOf()).toBe(1000);
    expect(lastCall?.data?.timeRange?.to?.valueOf()).toBe(2000);
  });
});
