import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Capacity from './Capacity';
import { getCapacity, getCapacityRecommendations } from '../api/capacity';

jest.mock('@grafana/runtime', () => ({
  PluginPage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  getBackendSrv: () => ({ fetch: jest.fn() }),
  locationService: { getLocation: () => ({ search: '' }) },
}));

jest.mock('@grafana/scenes', () => {
  const panel = () => ({ setTitle: () => panel(), setUnit: () => panel(), build: () => ({}) });
  return {
    EmbeddedScene: jest.fn().mockImplementation((cfg: unknown) => ({ ...(cfg as object), Component: () => null })),
    SceneDataNode: jest.fn().mockImplementation(() => ({ setState: jest.fn() })),
    SceneFlexLayout: jest.fn(),
    SceneFlexItem: jest.fn(),
    PanelBuilders: { timeseries: panel },
  };
});

jest.mock('../components/HeaderTimeControls', () => ({
  HeaderTimeControls: () => <div data-testid="time-controls" />,
}));

jest.mock('../utils/timeRange', () => ({
  useTimeRange: () => ({ from: 'now-1h', to: 'now', fromMs: 1, toMs: 2, refresh: jest.fn() }),
}));

jest.mock('../api/capacity', () => ({
  getCapacity: jest.fn().mockResolvedValue({
    available: false,
    enablementNote: 'Need kube metrics',
    efficiency: {
      cpuUsedRatio: 0,
      memUsedRatio: 0,
      reclaimableMonthlyUsd: 0,
      deficitMonthlyUsd: 0,
      cpuHourUsd: 0.0316,
      memoryGibHourUsd: 0.0042,
      ratesAreEstimates: true,
    },
    gapCounts: {
      missingRequest: 0,
      missingLimit: 0,
      overRequestedCpu: 0,
      overRequestedMem: 0,
      underProvisioned: 0,
      throttled: 0,
      reservedWithoutUsage: 0,
    },
    namespaces: [],
    nodes: [],
    topWasteCpu: [],
    topWasteMem: [],
    topRiskContainers: [],
  }),
  getCapacityRecommendations: jest.fn().mockResolvedValue({ available: false, recommendations: [] }),
  getCapacityHistory: jest.fn().mockResolvedValue({ available: false, series: [] }),
  getCapacityForecast: jest.fn().mockResolvedValue({
    available: false,
    method: 'linear',
    methodLabel: 'linear projection',
    resource: 'cpu',
    series: [],
  }),
}));

describe('Capacity page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(navigator, {
      clipboard: {
        writeText: jest.fn().mockResolvedValue(undefined),
      },
    });
  });

  it('shows Efficiency IA tabs and enablement empty state', async () => {
    render(
      <MemoryRouter initialEntries={['/a/omnivya-apm-app/capacity']}>
        <Capacity />
      </MemoryRouter>
    );
    expect(screen.getByTestId('time-controls')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Namespaces' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Nodes' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Right-sizing' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'History' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Forecast' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Capacity metrics unavailable')).toBeInTheDocument();
    });
    expect(screen.getByText('Need kube metrics')).toBeInTheDocument();
  });

  it('renders Overview cards, topWasteMem, topRiskContainers, and clickable gap tiles filtering Right-sizing', async () => {
    (getCapacity as jest.Mock).mockResolvedValueOnce({
      available: true,
      efficiency: {
        cpuUsedRatio: 0.45,
        memUsedRatio: 0.6,
        cpuAllocRatio: 0.72,
        reclaimableMonthlyUsd: 120,
        deficitMonthlyUsd: 30,
        cpuHourUsd: 0.0316,
        memoryGibHourUsd: 0.0042,
        ratesAreEstimates: true,
      },
      population: {
        clusters: {
          total: 1,
          bands: { cpu: { under: 0.2, ok: 0.7, over: 0.1 }, mem: { under: 0.3, ok: 0.6, over: 0.1 } },
        },
        nodes: {
          total: 3,
          bands: { cpu: { under: 0.2, ok: 0.7, over: 0.1 }, mem: { under: 0.3, ok: 0.6, over: 0.1 } },
        },
        namespaces: {
          total: 2,
          bands: { cpu: { under: 0.2, ok: 0.7, over: 0.1 }, mem: { under: 0.3, ok: 0.6, over: 0.1 } },
        },
      },
      gapCounts: {
        missingRequest: 1,
        missingLimit: 0,
        overRequestedCpu: 1,
        overRequestedMem: 0,
        underProvisioned: 1,
        throttled: 1,
        reservedWithoutUsage: 0,
      },
      namespaces: [
        {
          namespace: 'payments',
          environment: 'prod',
          wasteCpu: 0.5,
          wasteMem: 256 * 1024 * 1024,
          reclaimableMonthlyUsd: 50,
          missingRequest: 0,
          missingLimit: 0,
          underProvisioned: 1,
          throttled: 1,
        },
      ],
      nodes: [],
      topWasteCpu: [{ namespace: 'payments', pod: 'pay-1', container: 'api', wasteCpu: 0.5 }],
      topWasteMem: [{ namespace: 'payments', pod: 'pay-2', container: 'worker', wasteMem: 512 * 1024 * 1024 }],
      topRiskContainers: [
        { namespace: 'payments', pod: 'pay-3', container: 'risky', risk: 'OOM risk', throttled: 0.25 },
      ],
    });

    (getCapacityRecommendations as jest.Mock).mockResolvedValue({
      available: true,
      recommendations: [
        {
          namespace: 'payments',
          environment: 'prod',
          workloadKind: 'Deployment',
          workloadName: 'throttled-svc',
          container: 'app',
          replicas: 2,
          confidence: 'high',
          current: { cpuReq: 0.2, cpuLim: 0.5, memReq: 256 * 1024 * 1024, memLim: 512 * 1024 * 1024 },
          observed: {
            cpuP50: 0.15,
            cpuP90: 0.3,
            cpuP95: 0.35,
            cpuMax: 0.45,
            memP50: 128 * 1024 * 1024,
            memP90: 200 * 1024 * 1024,
            memP95: 220 * 1024 * 1024,
            memMax: 240 * 1024 * 1024,
            throttledRate: 0.15,
          },
          bounds: {},
          burstable: { cpuReq: 0.2, cpuLim: 0.5, memReq: 128 * 1024 * 1024, memLim: 256 * 1024 * 1024 },
          guaranteed: { cpuReq: 0.3, cpuLim: 0.3, memReq: 240 * 1024 * 1024, memLim: 240 * 1024 * 1024 },
          reclaimableMonthlyUsd: 0,
          deficitMonthlyUsd: 12,
          yamlPatch: 'burstable-yaml',
          yamlPatchGuaranteed: 'guaranteed-yaml',
          qosClass: 'Burstable',
        },
        {
          namespace: 'payments',
          environment: 'prod',
          workloadKind: 'Deployment',
          workloadName: 'healthy-svc',
          container: 'sidecar',
          replicas: 1,
          confidence: 'medium',
          current: { cpuReq: 0.5, cpuLim: 1, memReq: 512 * 1024 * 1024, memLim: 1024 * 1024 * 1024 },
          observed: {
            cpuP50: 0.1,
            cpuP90: 0.15,
            cpuP95: 0.2,
            cpuMax: 0.25,
            memP50: 100 * 1024 * 1024,
            memP90: 120 * 1024 * 1024,
            memP95: 130 * 1024 * 1024,
            memMax: 150 * 1024 * 1024,
            throttledRate: 0,
          },
          bounds: {},
          burstable: { cpuReq: 0.1, cpuLim: 0.3, memReq: 100 * 1024 * 1024, memLim: 180 * 1024 * 1024 },
          guaranteed: { cpuReq: 0.15, cpuLim: 0.15, memReq: 150 * 1024 * 1024, memLim: 150 * 1024 * 1024 },
          reclaimableMonthlyUsd: 25,
          deficitMonthlyUsd: 0,
          yamlPatch: 'healthy-burstable',
          yamlPatchGuaranteed: 'healthy-guaranteed',
          qosClass: 'Burstable',
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={['/a/omnivya-apm-app/capacity']}>
        <Capacity />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Cluster efficiency')).toBeInTheDocument();
    });
    expect(screen.getByText('Top waste memory')).toBeInTheDocument();
    expect(await screen.findByText('pay-2')).toBeInTheDocument();
    expect(screen.getByText('Top risk containers')).toBeInTheDocument();
    expect(await screen.findByText('OOM risk')).toBeInTheDocument();

    const gapGroup = screen.getByRole('group', { name: 'Gap counts' });
    fireEvent.click(within(gapGroup).getByRole('button', { name: /Throttled/i }));

    await waitFor(() => {
      expect(screen.getByText('Deployment/throttled-svc')).toBeInTheDocument();
    });
    expect(screen.queryByText('Deployment/healthy-svc')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Filter: Throttled/i })).toBeInTheDocument();
  });

  it('shows Right-sizing drawer comparison table, YAML profile toggle, and Copy YAML feedback', async () => {
    (getCapacityRecommendations as jest.Mock).mockResolvedValueOnce({
      available: true,
      recommendations: [
        {
          namespace: 'payments',
          environment: 'prod',
          workloadKind: 'Deployment',
          workloadName: 'orders-api',
          container: 'api',
          replicas: 3,
          confidence: 'high',
          current: { cpuReq: 0.5, cpuLim: 1, memReq: 512 * 1024 * 1024, memLim: 1024 * 1024 * 1024 },
          observed: {
            cpuP50: 0.2,
            cpuP90: 0.3,
            cpuP95: 0.35,
            cpuMax: 0.4,
            memP50: 200 * 1024 * 1024,
            memP90: 250 * 1024 * 1024,
            memP95: 280 * 1024 * 1024,
            memMax: 300 * 1024 * 1024,
            throttledRate: 0.05,
          },
          bounds: {},
          burstable: { cpuReq: 0.2, cpuLim: 0.4, memReq: 200 * 1024 * 1024, memLim: 350 * 1024 * 1024 },
          guaranteed: { cpuReq: 0.3, cpuLim: 0.3, memReq: 300 * 1024 * 1024, memLim: 300 * 1024 * 1024 },
          reclaimableMonthlyUsd: 40,
          deficitMonthlyUsd: 0,
          yamlPatch: 'burstable-patch',
          yamlPatchGuaranteed: 'guaranteed-patch',
          qosClass: 'Burstable',
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={['/a/omnivya-apm-app/capacity?capTab=rightsizing&workload=orders-api']}>
        <Capacity />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('orders-api / api')).toBeInTheDocument();
    });
    expect(screen.getByText('Current Request')).toBeInTheDocument();
    expect(screen.getByText('Recommended Request')).toBeInTheDocument();
    expect(screen.getByText('Replicas: 3')).toBeInTheDocument();
    expect(screen.getByText('Throttled Rate: 5.0%')).toBeInTheDocument();
    expect(screen.getByDisplayValue('burstable-patch')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Guaranteed'));
    expect(screen.getByDisplayValue('guaranteed-patch')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy YAML' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('guaranteed-patch');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('shows < 2h alert with Switch to 24h in Predict drawer', async () => {
    (getCapacity as jest.Mock).mockResolvedValueOnce({
      available: true,
      efficiency: {
        cpuUsedRatio: 0.5,
        memUsedRatio: 0.5,
        reclaimableMonthlyUsd: 10,
        deficitMonthlyUsd: 0,
        cpuHourUsd: 0.0316,
        memoryGibHourUsd: 0.0042,
        ratesAreEstimates: false,
      },
      gapCounts: {
        missingRequest: 0,
        missingLimit: 0,
        overRequestedCpu: 0,
        overRequestedMem: 0,
        underProvisioned: 0,
        throttled: 0,
        reservedWithoutUsage: 0,
      },
      namespaces: [
        {
          namespace: 'payments',
          wasteCpu: 0.1,
          wasteMem: 1024,
          reclaimableMonthlyUsd: 10,
          missingRequest: 0,
          missingLimit: 0,
          underProvisioned: 0,
          throttled: 0,
        },
      ],
      nodes: [],
      topWasteCpu: [],
      topWasteMem: [],
      topRiskContainers: [],
    });

    render(
      <MemoryRouter initialEntries={['/a/omnivya-apm-app/capacity']}>
        <Capacity />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Predict CPU' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Predict CPU' }));

    expect(screen.getByText('Widen the time range')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to 24h' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to 7d' })).toBeInTheDocument();
  });
});
