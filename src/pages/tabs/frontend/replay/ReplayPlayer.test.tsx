/**
 * Unit tests for the React ReplayPlayer wrapper. Real Chromium iframe rendering
 * is verified separately in tests/pages/sessionReplay.spec.ts.
 */
import React, { Suspense } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('@grafana/rrweb-replay', () => {
  const instance = {
    wrapper: document.createElement('div'),
    play: jest.fn(),
    pause: jest.fn(),
    destroy: jest.fn(),
    setConfig: jest.fn(),
    getMetaData: jest.fn(() => ({ startTime: 1000, endTime: 60000, totalTime: 59000 })),
    getCurrentTime: jest.fn(() => 0),
    on: jest.fn(),
  };
  const ctor = jest.fn().mockImplementation(() => instance);
  return { __esModule: true, Replayer: ctor, __instance: instance };
});

import { Replayer } from '@grafana/rrweb-replay';
import ReplayPlayer from './ReplayPlayer';
import { LazyReplayPlayer } from './LazyReplayPlayer';
import { ReplayEventWithTime } from './fetchReplay';

const mockCtor = Replayer as unknown as jest.Mock;
const mockInstance = (jest.requireMock('@grafana/rrweb-replay') as any).__instance;

const ev = (timestamp: number, type = 3): ReplayEventWithTime => ({ type, data: {}, timestamp });
const snapshotEvents = [ev(1000, 4), ev(1000, 2)];
const recordingEvents = [ev(1000, 4), ev(1000, 2), ev(5000), ev(60000)];

beforeEach(() => {
  mockCtor.mockClear();
  mockInstance.play.mockClear();
  mockInstance.pause.mockClear();
  mockInstance.destroy.mockClear();
  mockInstance.setConfig.mockClear();
  mockInstance.on.mockClear();
});

describe('ReplayPlayer', () => {
  it('renders a snapshot as a static frame without controls', () => {
    render(<ReplayPlayer events={snapshotEvents} mode="snapshot" />);

    expect(screen.getByText('Masked snapshot')).toBeInTheDocument();
    expect(screen.getByText(/Recorded with all text and inputs masked at capture time/)).toBeInTheDocument();
    expect(screen.queryByTestId('replay-controls')).not.toBeInTheDocument();

    expect(mockCtor).toHaveBeenCalledTimes(1);
    const [, opts] = mockCtor.mock.calls[0];
    expect(opts.skipInactive).toBe(false);
    expect(mockInstance.pause).toHaveBeenCalledWith(0);
  });

  it('renders a recording with controls and seeks paused to the requested time', () => {
    render(<ReplayPlayer events={recordingEvents} mode="recording" seekToMs={31000} />);

    expect(screen.getByText('Session replay')).toBeInTheDocument();
    expect(screen.getByTestId('replay-controls')).toBeInTheDocument();

    const [, opts] = mockCtor.mock.calls[0];
    expect(opts.skipInactive).toBe(true);
    // Absolute 31000ms - first event at 1000ms = 30000ms offset, paused.
    expect(mockInstance.pause).toHaveBeenCalledWith(30000);
  });

  it('clamps a pre-recording seek target to the start', () => {
    render(<ReplayPlayer events={recordingEvents} mode="recording" seekToMs={500} />);
    expect(mockInstance.pause).toHaveBeenCalledWith(0);
  });

  it('toggles play/pause and updates playback speed', () => {
    render(<ReplayPlayer events={recordingEvents} mode="recording" />);

    fireEvent.click(screen.getByRole('button', { name: 'Play replay' }));
    expect(mockInstance.play).toHaveBeenCalledWith(0);

    fireEvent.click(screen.getByRole('button', { name: 'Pause replay' }));
    expect(mockInstance.pause).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '4x' }));
    expect(mockInstance.setConfig).toHaveBeenCalledWith({ speed: 4 });
  });

  it('shows an info alert instead of mounting the player when there are not enough events', () => {
    render(<ReplayPlayer events={[ev(1000, 4)]} mode="recording" />);
    expect(screen.getByText('Replay incomplete')).toBeInTheDocument();
    expect(mockCtor).not.toHaveBeenCalled();
  });

  it('destroys the replayer on unmount', () => {
    const { unmount } = render(<ReplayPlayer events={snapshotEvents} mode="snapshot" />);
    unmount();
    expect(mockInstance.destroy).toHaveBeenCalled();
  });
});

describe('LazyReplayPlayer', () => {
  it('resolves through the guarded lazy boundary and renders the badge and privacy notice', async () => {
    render(
      <Suspense fallback={<span>loading…</span>}>
        <LazyReplayPlayer events={snapshotEvents} mode="snapshot" />
      </Suspense>
    );

    expect(await screen.findByText('Masked snapshot')).toBeInTheDocument();
    expect(screen.getByText(/Recorded with all text and inputs masked at capture time/)).toBeInTheDocument();
  });
});
