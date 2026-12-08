import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { of } from 'rxjs';
import { getBackendSrv } from '@grafana/runtime';
import { SessionDetailView } from './SessionDetailView';
import { probeReplay } from '../replay/fetchReplay';

jest.mock('@grafana/runtime', () => ({
  getBackendSrv: jest.fn(),
}));

jest.mock('../../../../utils/timeRange', () => ({
  useTimeRange: () => ({ from: 'now-1h', to: 'now', fromMs: 1000, toMs: 2000 }),
}));

const mockDs = { logsUid: 'loki', tracesUid: 'tempo', metricsUid: 'mimir', clickHouseUid: '' };
const mockLabelOverrides = { deploymentEnvLabel: 'deployment_environment' };

jest.mock('../../../../utils/datasources', () => ({
  usePluginDatasources: () => mockDs,
  usePluginLabelOverrides: () => mockLabelOverrides,
  useServiceAlias: (s: string) => s,
}));

jest.mock('../replay/fetchReplay', () => ({
  probeReplay: jest.fn(),
}));

jest.mock('../replay/ReplaySection', () => ({
  ReplaySection: ({ sessionId, autoLoad }: { sessionId: string; autoLoad?: boolean }) => (
    <div data-testid="replay-section" data-session-id={sessionId} data-auto-load={String(autoLoad)} />
  ),
}));

describe('SessionDetailView', () => {
  beforeEach(() => {
    (probeReplay as jest.Mock).mockResolvedValue({
      hasChunks: true,
      mode: 'recording',
      chunkCount: 3,
    });
    (getBackendSrv as jest.Mock).mockReturnValue({
      fetch: () =>
        of({
          data: {
            data: {
              result: [
                {
                  stream: { kind: 'event' },
                  values: [['1700000000000000000', 'page_view /cart']],
                },
              ],
            },
          },
        }),
    });
  });

  it('renders 3-card summary, ReplaySection, User Journey, and TraceQL Explore link', async () => {
    const onBack = jest.fn();
    render(
      <SessionDetailView
        namespace="team-a"
        service="storefront"
        sessionId="2f1HnFvyrh"
        session={{
          sessionId: '2f1HnFvyrh',
          appVersion: '1.0.0',
          browser: 'Chrome 149.0.0.0',
          os: 'Linux',
          pages: 3,
          events: 10,
          errors: 0,
          firstSeenMs: 1000,
          lastSeenMs: 2000,
          userId: '',
          userEmail: '',
        }}
        onBack={onBack}
      />
    );

    expect(screen.getAllByText('2f1HnFvyrh').length).toBeGreaterThan(0);
    expect(screen.getByText('User session')).toBeInTheDocument();
    expect(screen.getByText('Session')).toBeInTheDocument();
    expect(screen.getByText('Environment')).toBeInTheDocument();
    expect(screen.getByText('User Experience')).toBeInTheDocument();
    expect(screen.getByText('1.0.0')).toBeInTheDocument();
    expect(screen.getByText('Chrome 149.0.0.0')).toBeInTheDocument();

    const exploreLink = screen.getByRole('link', { name: /View session traces in Explore/i });
    expect(exploreLink.getAttribute('href')).toContain('span.session_id');
    expect(exploreLink.getAttribute('href')).toContain('2f1HnFvyrh');

    await waitFor(() => expect(screen.getByTestId('replay-section')).toBeInTheDocument());
    expect(screen.getByTestId('replay-section')).toHaveAttribute('data-auto-load', 'true');
    expect(screen.getByText('User Journey')).toBeInTheDocument();
    expect(screen.getByText(/page_view \/cart/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Back to sessions/i }));
    expect(onBack).toHaveBeenCalled();
  });
});
