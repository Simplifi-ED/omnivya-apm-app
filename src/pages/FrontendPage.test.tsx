import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { of } from 'rxjs';
import FrontendPage from './FrontendPage';
import * as apiClient from '../api/client';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  getBackendSrv: () => ({
    fetch: () =>
      of({
        data: {
          results: {
            A: { frames: [{ data: { values: [[0], [432]] } }] },
          },
        },
      }),
  }),
}));

jest.mock('../api/client', () => ({
  getServices: jest.fn(),
  getFrontendMetrics: jest.fn(),
  getFrontendSessions: jest.fn(),
  getFrontendVersions: jest.fn(),
  getIssues: jest.fn(),
}));

jest.mock('../utils/datasources', () => ({
  usePluginDatasources: () => ({ metricsUid: 'mimir', logsUid: 'loki', clickHouseUid: '' }),
  usePluginLabelOverrides: () => ({ deploymentEnvLabel: 'deployment_environment' }),
  useServiceAlias: (svc: string) => svc,
}));

jest.mock('../utils/timeRange', () => ({
  useTimeRange: () => ({ from: 'now-1h', to: 'now', fromMs: 1000, toMs: 2000 }),
}));

jest.mock('../utils/useSceneTimeSync', () => ({
  useSceneTimeSync: jest.fn(),
}));

jest.mock('./buildClickStackFrontendScene', () => ({
  buildClickStackFrontendScene: () => ({ Component: () => <div data-testid="cs-scene" /> }),
  buildClickStackUserActionsScene: () => ({ Component: () => <div data-testid="cs-actions-scene" /> }),
}));

jest.mock('./tabs/frontend/components/PagePerformanceTable', () => ({
  PagePerformanceTable: () => <div data-testid="page-perf-table" />,
}));

jest.mock('./tabs/frontend/components/IssuesTable', () => ({
  IssuesTable: () => <div data-testid="issues-table" />,
}));

jest.mock('./tabs/frontend/components/VersionsPanel', () => ({
  VersionsPanel: () => <div data-testid="versions-panel" />,
}));

jest.mock('./tabs/frontend/components/SessionsPanel', () => ({
  SessionsPanel: () => <div data-testid="sessions-panel" />,
}));

jest.mock('./tabs/frontend/components/FeedbackPanel', () => ({
  FeedbackPanel: () => <div data-testid="feedback-panel" />,
}));

jest.mock('./tabs/frontend/components/UserActionsPanel', () => ({
  UserActionsPanel: () => <div data-testid="user-actions-panel" />,
}));

jest.mock('./tabs/frontend/components/FrontendSettingsPanel', () => ({
  FrontendSettingsPanel: () => <div data-testid="settings-panel" />,
}));

function renderFrontend(route = '/frontend/team-a/storefront') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <Routes>
        <Route path="/frontend" element={<FrontendPage />} />
        <Route path="/frontend/:namespace/:service" element={<FrontendPage />} />
        <Route path="/a/omnivya-apm-app/frontend/:namespace/:service" element={<FrontendPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('FrontendPage', () => {
  beforeEach(() => {
    (apiClient.getServices as jest.Mock).mockResolvedValue([
      { name: 'orders', namespace: 'team-a', hasFrontend: false, rate: 10, errorRate: 0, p95Duration: 20 },
      { name: 'storefront', namespace: 'team-a', hasFrontend: true, rate: 5, errorRate: 0, p95Duration: 50 },
    ]);
    (apiClient.getFrontendMetrics as jest.Mock).mockResolvedValue({
      available: true,
      hasLoki: true,
      vitals: { lcp: 180, fcp: 180, cls: 0.01, inp: 40, ttfb: 26 },
    });
    (apiClient.getFrontendSessions as jest.Mock).mockResolvedValue({ sessions: [{ sessionId: 's1' }] });
    (apiClient.getFrontendVersions as jest.Mock).mockResolvedValue({ versions: [] });
    (apiClient.getIssues as jest.Mock).mockResolvedValue({ groups: [] });
  });

  it('shows setup guide when zero frontend apps exist', async () => {
    (apiClient.getServices as jest.Mock).mockResolvedValue([
      { name: 'orders', namespace: 'team-a', hasFrontend: false, rate: 10, errorRate: 0, p95Duration: 20 },
    ]);

    renderFrontend('/frontend');
    await waitFor(() => expect(screen.getByText('No frontend applications detected')).toBeInTheDocument());
  });

  it('redirects /frontend to the first hasFrontend app without calling service-scoped APIs with empty service', async () => {
    renderFrontend('/frontend');
    await waitFor(() => expect(screen.getByTestId('frontend-kpi-strip')).toBeInTheDocument());
    expect(apiClient.getFrontendMetrics).not.toHaveBeenCalledWith('', '', expect.anything());
    expect(apiClient.getFrontendSessions).not.toHaveBeenCalledWith(
      '',
      '',
      expect.anything(),
      expect.anything(),
      expect.anything()
    );
  });

  it('renders KPI strip and switches across sub-tabs', async () => {
    renderFrontend('/frontend/team-a/storefront');

    await waitFor(() => expect(screen.getByTestId('frontend-kpi-strip')).toBeInTheDocument());
    expect(screen.getByTestId('page-perf-table')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Errors'));
    expect(screen.getByTestId('issues-table')).toBeInTheDocument();
    expect(screen.getByTestId('versions-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Sessions'));
    expect(screen.getByTestId('sessions-panel')).toBeInTheDocument();
    expect(screen.getByTestId('feedback-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByText('User actions'));
    expect(screen.getByTestId('user-actions-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Settings'));
    expect(screen.getByTestId('settings-panel')).toBeInTheDocument();
  });
});
