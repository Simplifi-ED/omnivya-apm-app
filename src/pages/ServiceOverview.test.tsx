import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import ServiceOverview from './ServiceOverview';
import * as capabilitiesUtils from '../utils/capabilities';
import * as datasourceUtils from '../utils/datasources';
import * as client from '../api/client';

/**
 * Tab registry tests: the Issues tab is capability-gated on Loki exactly like
 * Logs; the former Endpoints + Runtime tabs are merged into one "Backend" tab
 * and a new "Alerts" tab sits after Issues (docs/ia-review-2.md). The legacy
 * URL values `tab=server` and `tab=runtime` resolve to `tab=backend` forever
 * (docs/url-contract.md). All heavy Scene-composed tab bodies are stubbed
 * here; this file only exercises the TabsBar registry, not tab content (each
 * tab has its own test file for that).
 */

jest.mock('@grafana/runtime', () => ({
  PluginPage: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  getAppEvents: () => ({ publish: jest.fn() }),
  locationService: { push: jest.fn() },
  getBackendSrv: () => ({ fetch: jest.fn() }),
}));

jest.mock('../api/client', () => ({
  ...jest.requireActual('../api/client'),
  getAlertTemplate: jest.fn(),
}));

jest.mock('../utils/capabilities', () => ({
  ...jest.requireActual('../utils/capabilities'),
  useCapabilities: jest.fn(),
}));

jest.mock('../utils/useServiceData', () => ({
  useServiceData: () => ({
    serviceList: [],
    framework: '',
    envOptions: [],
    hasServerSpans: true,
    operations: [],
    opsLoading: false,
    opsError: null,
    graphNodes: [],
    graphEdges: [],
    connected: null,
    connectedLoading: false,
    depsResp: null,
    depsLoading: false,
    depsError: null,
    health: null,
    healthLoading: false,
  }),
}));

jest.mock('../utils/datasources', () => ({
  usePluginDatasources: () => ({
    metricsUid: 'mimir',
    tracesUid: 'tempo',
    logsUid: 'loki',
    isEnvSpecific: false,
    isLogsEnvSpecific: false,
  }),
  useHasEnvironmentOverrides: () => false,
  usePluginLabelOverrides: jest.fn(() => ({})),
}));

jest.mock('./buildServiceScene', () => ({
  buildServiceScene: () => ({ Component: () => null }),
  buildDeployAnnotationsLayer: () => undefined,
}));

jest.mock('./buildClickStackServiceScene', () => ({
  buildClickStackServiceScene: () => ({ Component: () => null }),
}));

// Every tab body is stubbed — this file tests the registry, not tab content.
jest.mock('./tabs/OverviewTab', () => ({ OverviewTab: () => <div data-testid="overview-tab" /> }));
jest.mock('./tabs/IssuesTab', () => ({ IssuesTab: () => <div data-testid="issues-tab" /> }));
jest.mock('./tabs/AlertsTab', () => ({ AlertsTab: () => <div data-testid="alerts-tab" /> }));
jest.mock('./tabs/BackendTab', () => ({ BackendTab: () => <div data-testid="backend-tab" /> }));
jest.mock('./tabs/DependenciesTab', () => ({ DependenciesTab: () => <div data-testid="dependencies-tab" /> }));
jest.mock('./tabs/TracesTab', () => ({ TracesTab: () => <div data-testid="traces-tab" /> }));
jest.mock('./tabs/LogsTab', () => ({
  LogsTab: ({ clusterFilter, clusterLabel }: { clusterFilter?: string; clusterLabel?: string }) => (
    <div data-testid="logs-tab" data-cluster-filter={clusterFilter} data-cluster-label={clusterLabel} />
  ),
}));
jest.mock('./tabs/DatabaseTab', () => ({ DatabaseTab: () => <div data-testid="database-tab" /> }));
jest.mock('./tabs/ProfilingTab', () => ({ ProfilingTab: () => <div data-testid="profiling-tab" /> }));

function LocationSpy() {
  const location = useLocation();
  return (
    <>
      <div data-testid="location-pathname">{location.pathname}</div>
      <div data-testid="location-search">{location.search}</div>
    </>
  );
}

function renderPage(initialEntries: string[] = ['/services/team-a/my-svc']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route
          path="/services/:namespace/:service"
          element={
            <>
              <ServiceOverview />
              <LocationSpy />
            </>
          }
        />
        <Route path="/a/omnivya-apm-app/frontend/:namespace/:service" element={<LocationSpy />} />
      </Routes>
    </MemoryRouter>
  );
}

const baseCaps = {
  spanMetrics: { detected: true },
  serviceGraph: { detected: true },
  tempo: { available: true },
  loki: { available: true },
  services: [],
};

describe('ServiceOverview tab registry', () => {
  it('shows the Issues, Alerts and merged Backend tabs when Loki is available', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage();

    expect(screen.getByText('Issues')).toBeInTheDocument();
    expect(screen.getByText('Alerts')).toBeInTheDocument();
    expect(screen.getByText('Backend')).toBeInTheDocument();
    // The former standalone tabs are gone (merged into Backend / renamed).
    expect(screen.queryByText('Endpoints')).not.toBeInTheDocument();
    expect(screen.queryByText('Runtime')).not.toBeInTheDocument();
    expect(screen.queryByText('Operations')).not.toBeInTheDocument();
  });

  it('hides the Issues tab when Loki is unavailable, but Alerts and Backend stay', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({
      caps: { ...baseCaps, loki: { available: false } },
      loading: false,
    });
    renderPage();

    expect(screen.queryByText('Issues')).not.toBeInTheDocument();
    // Alerts is not capability-gated; Backend is always present.
    expect(screen.getByText('Alerts')).toBeInTheDocument();
    expect(screen.getByText('Backend')).toBeInTheDocument();
  });

  it('the Backend tab click sets tab=backend and mounts the Backend tab', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage();

    fireEvent.click(screen.getByText('Backend'));

    const params = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
    expect(params.get('tab')).toBe('backend');
    expect(screen.getByTestId('backend-tab')).toBeInTheDocument();
  });

  it('the Alerts tab click sets tab=alerts and mounts the Alerts tab', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage();

    fireEvent.click(screen.getByText('Alerts'));

    const params = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
    expect(params.get('tab')).toBe('alerts');
    expect(screen.getByTestId('alerts-tab')).toBeInTheDocument();
  });

  it('resolves the legacy tab=server and tab=runtime aliases to the Backend tab', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage(['/services/team-a/my-svc?tab=server']);
    expect(screen.getByTestId('backend-tab')).toBeInTheDocument();

    renderPage(['/services/team-a/my-svc?tab=runtime']);
    expect(screen.getAllByTestId('backend-tab').length).toBeGreaterThan(0);
  });

  it('the Issues tab click sets tab=issues and mounts the Issues tab', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage();

    fireEvent.click(screen.getByText('Issues'));

    const params = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
    expect(params.get('tab')).toBe('issues');
    expect(screen.getByTestId('issues-tab')).toBeInTheDocument();
  });
});

describe('ServiceOverview alert action', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
  });

  it.each([
    ['no environment', '/services/team-a/my-svc'],
    ['multiple environments', '/services/team-a/my-svc?environment=dev,prod'],
  ])('disables the header alert action for %s', (_name, route) => {
    renderPage([route]);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    const action = screen.getByText('Alert on error rate — select a team and exactly one environment');
    expect(action.closest('[role="menuitem"]')).toBeDisabled();
    fireEvent.click(action);
    expect(client.getAlertTemplate).not.toHaveBeenCalled();
  });

  it('enables the header alert action for one environment', () => {
    renderPage(['/services/team-a/my-svc?environment=prod']);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    const action = screen.getByText('Alert on error rate');
    expect(action.closest('[role="menuitem"]')).not.toBeDisabled();
  });
});

describe('ServiceOverview Profiling tab (letter J / Pyroscope)', () => {
  const capsWithPyroscope = {
    ...baseCaps,
    pyroscope: { available: true, uid: 'pyro-uid' },
  };

  it('always shows the Profiling tab; empty enablement hint when no Pyroscope DS', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage();

    expect(screen.getByText('Profiling')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Profiling'));

    expect(screen.queryByTestId('profiling-tab')).not.toBeInTheDocument();
    expect(screen.getByText('Pyroscope not configured')).toBeInTheDocument();
    expect(screen.getByText(/ticket 18/i)).toBeInTheDocument();
  });

  describe('ServiceOverview Logs tab', () => {
    it('passes the configured environment label when filtering a shared Loki datasource', () => {
      (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
      (datasourceUtils.usePluginLabelOverrides as jest.Mock).mockReturnValue({
        deploymentEnvLabel: 'deployment_environment',
      });

      renderPage(['/services/team-a/my-svc?tab=logs&environment=dev']);

      expect(screen.getByTestId('logs-tab')).toHaveAttribute('data-cluster-filter', 'dev');
      expect(screen.getByTestId('logs-tab')).toHaveAttribute('data-cluster-label', 'deployment_environment');
    });
  });

  it('mounts ProfilingTab when a Pyroscope datasource is available', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: capsWithPyroscope, loading: false });
    renderPage();

    expect(screen.getByText('Profiling')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Profiling'));

    const params = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
    expect(params.get('tab')).toBe('profiling');
    expect(screen.getByTestId('profiling-tab')).toBeInTheDocument();
  });

  it('keeps tab=profiling when deep-linked without the datasource (empty hint, not Overview fallback)', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage(['/services/team-a/my-svc?tab=profiling']);

    expect(screen.queryByTestId('profiling-tab')).not.toBeInTheDocument();
    expect(screen.getByText('Pyroscope not configured')).toBeInTheDocument();
    const params = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
    expect(params.get('tab')).toBe('profiling');
  });

  it('does not render a Frontend tab on ServiceOverview', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage();

    expect(screen.queryByRole('tab', { name: 'Frontend' })).not.toBeInTheDocument();
  });

  it('redirects legacy ?tab=frontend deep links to /frontend/:namespace/:service', () => {
    (capabilitiesUtils.useCapabilities as jest.Mock).mockReturnValue({ caps: baseCaps, loading: false });
    renderPage(['/services/team-a/my-svc?tab=frontend&exceptionHash=abc123&environment=prod']);

    expect(screen.getByTestId('location-pathname').textContent).toBe('/a/omnivya-apm-app/frontend/team-a/my-svc');
    const params = new URLSearchParams(screen.getByTestId('location-search').textContent ?? '');
    expect(params.get('tab')).toBe('errors');
    expect(params.get('exceptionHash')).toBe('abc123');
    expect(params.get('environment')).toBe('prod');
  });
});
