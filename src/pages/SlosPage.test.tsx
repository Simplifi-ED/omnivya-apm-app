import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SlosPage from './SlosPage';
import * as sloData from './tabs/overview/sloData';
import * as apiClient from '../api/client';
import * as ownershipApi from '../api/ownership';

jest.mock('../api/client', () => ({
  getServices: jest.fn(),
  buildAlertRuleUrl: (u: string) => u,
}));

jest.mock('../api/ownership', () => ({
  getFleetOwnership: jest.fn(),
}));

jest.mock('../utils/capabilities', () => ({
  useCapabilities: () => ({ caps: {} }),
  getMetricNames: () => ({ callsMetric: 'calls_total' }),
}));

jest.mock('../utils/datasources', () => ({
  usePluginDatasources: () => ({ metricsUid: 'mimir', clickHouseUid: '' }),
}));

jest.mock('../utils/timeRange', () => ({
  useTimeRange: () => ({ from: 'now-1h', to: 'now', fromMs: 1000, toMs: 2000 }),
}));

jest.mock('@grafana/scenes', () => ({
  EmbeddedScene: class {
    Component = () => <div data-testid="sli-28d-chart" />;
  },
  SceneTimeRange: class {},
  SceneFlexLayout: class {},
  SceneFlexItem: class {},
  SceneQueryRunner: class {},
  PanelBuilders: {
    timeseries: () => ({
      setTitle: () => ({
        setData: () => ({
          setUnit: () => ({
            setDecimals: () => ({
              setCustomFieldConfig: () => ({
                setColor: () => ({
                  build: () => ({}),
                }),
              }),
            }),
          }),
        }),
      }),
    }),
  },
}));

jest.mock('./tabs/overview/sloData', () => {
  const actual = jest.requireActual('./tabs/overview/sloData');
  return {
    ...actual,
    fetchFleetSloMetrics: jest.fn(),
    fetchFleetSloClickHouse: jest.fn(),
  };
});

describe('SlosPage', () => {
  beforeEach(() => {
    (apiClient.getServices as jest.Mock).mockResolvedValue([
      { name: 'adservice', namespace: 'prod', rate: 100, errorRate: 0.01, p95Duration: 20 },
    ]);
    (ownershipApi.getFleetOwnership as jest.Mock).mockResolvedValue({
      services: { adservice: { team: 'experience' } },
    });
    (sloData.fetchFleetSloMetrics as jest.Mock).mockResolvedValue([
      {
        service: 'adservice',
        namespace: 'prod',
        raw: { errorRatio30d: 0.0002, total30d: 7000, errorRatio1h: 0.0001 },
        failureEvents: 2,
      },
    ]);
  });

  it('renders SLO rows and expands detail panel with 28d stats on click', async () => {
    render(
      <MemoryRouter>
        <SlosPage />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByTestId('slo-row-adservice')).toBeInTheDocument());
    expect(screen.getByText('adservice — Availability')).toBeInTheDocument();
    expect(screen.getByText('experience')).toBeInTheDocument();

    fireEvent.click(screen.getByText('adservice — Availability'));
    expect(screen.getByTestId('slo-expanded-adservice')).toBeInTheDocument();
    expect(screen.getByText('SLI (28D WINDOW)')).toBeInTheDocument();
    expect(screen.getByText('SLO TARGET')).toBeInTheDocument();
    expect(screen.getByText('FAILURE EVENTS')).toBeInTheDocument();
    expect(screen.getByText('TOTAL EVENTS')).toBeInTheDocument();
  });
});
