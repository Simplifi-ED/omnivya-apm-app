import React, { Suspense } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('@grafana/rrweb-replay', () => {
  const instance = {
    on: jest.fn(),
    getMetaData: jest.fn(() => ({ totalTime: 59000 })),
    getCurrentTime: jest.fn(() => 12000),
    pause: jest.fn(),
    play: jest.fn(),
    setConfig: jest.fn(),
    destroy: jest.fn(),
    wrapper: { style: { transform: '' } },
  };
  const Replayer = jest.fn(() => instance);
  return { Replayer, __instance: instance };
});

import { Replayer } from '@grafana/rrweb-replay';
import ReplayPlayer from './ReplayPlayer';
import { LazyReplayPlayer } from './LazyReplayPlayer';
import { ReplayEventWithTime } from './fetchReplay';

const mockCtor = Replayer as unknown as jest.Mock;
const mockInstance = (jest.requireMock('@grafana/rrweb-replay') as { __instance: Record<string, jest.Mock> })
  .__instance;

const ev = (timestamp: number, type = 3): ReplayEventWithTime => ({ type, data: {}, timestamp });
const snapshotEvents = [ev(1000, 4), ev(1000, 2)];
const recordingEvents = [ev(1000, 4), ev(1000, 2), ev(5000), ev(60000)];

beforeEach(() => {
  mockCtor.mockClear();
  mockInstance.on.mockClear();
  mockInstance.getMetaData.mockClear().mockReturnValue({ totalTime: 59000 });
  mockInstance.getCurrentTime.mockClear().mockReturnValue(12000);
  mockInstance.pause.mockClear();
  mockInstance.play.mockClear();
  mockInstance.setConfig.mockClear();
  mockInstance.destroy.mockClear();
});

describe('ReplayPlayer', () => {
  it('renders a static snapshot without recording controls', () => {
    render(<ReplayPlayer events={snapshotEvents} mode="snapshot" />);

    expect(screen.getByText('Masked snapshot')).toBeInTheDocument();
    expect(screen.getByText(/Recorded with all text and inputs masked at capture time/)).toBeInTheDocument();
    expect(screen.queryByTestId('replay-controls')).not.toBeInTheDocument();

    const [events, config] = mockCtor.mock.calls[0];
    expect(events).toBe(snapshotEvents);
    expect(config.skipInactive).toBe(false);
    expect(config.showWarning).toBe(false);
    expect(mockInstance.pause).toHaveBeenCalledWith(0);
  });

  it('renders playback controls and seeks to the requested time while paused', () => {
    render(<ReplayPlayer events={recordingEvents} mode="recording" seekToMs={31000} />);

    expect(screen.getByText('Session replay')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play replay' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Replay timeline' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '4x speed' })).toBeInTheDocument();
    expect(mockCtor.mock.calls[0][1].skipInactive).toBe(true);
    expect(mockInstance.pause).toHaveBeenCalledWith(30000);
  });

  it('clamps a pre-recording seek target to the start', () => {
    render(<ReplayPlayer events={recordingEvents} mode="recording" seekToMs={500} />);
    expect(mockInstance.pause).toHaveBeenCalledWith(0);
  });

  it('clamps a seek target past the loaded window to the last event', () => {
    render(<ReplayPlayer events={recordingEvents} mode="recording" seekToMs={99999} />);
    expect(mockInstance.pause).toHaveBeenCalledWith(59000);
  });

  it('allows playback, scrubbing, and changing playback speed', () => {
    render(<ReplayPlayer events={recordingEvents} mode="recording" />);

    fireEvent.click(screen.getByRole('button', { name: 'Play replay' }));
    expect(mockInstance.play).toHaveBeenCalledWith(0);
    expect(screen.getByRole('button', { name: 'Pause replay' })).toBeInTheDocument();

    fireEvent.change(screen.getByRole('slider', { name: 'Replay timeline' }), { target: { value: '25000' } });
    expect(mockInstance.play).toHaveBeenCalledWith(25000);

    fireEvent.click(screen.getByRole('button', { name: '2x speed' }));
    expect(mockInstance.setConfig).toHaveBeenCalledWith({ speed: 2 });
  });

  it('shows an info alert instead of mounting the player when there are not enough events', () => {
    render(<ReplayPlayer events={[ev(1000, 4)]} mode="recording" />);
    expect(screen.getByText('Replay incomplete')).toBeInTheDocument();
    expect(mockCtor).not.toHaveBeenCalled();
  });

  it('tears down the replayer on unmount', () => {
    const { unmount } = render(<ReplayPlayer events={snapshotEvents} mode="snapshot" />);
    unmount();
    expect(mockInstance.destroy).toHaveBeenCalled();
  });
});

describe('LazyReplayPlayer', () => {
  it('resolves through the guarded lazy boundary and renders the snapshot', async () => {
    render(
      <Suspense fallback={<span>loading…</span>}>
        <LazyReplayPlayer events={snapshotEvents} mode="snapshot" />
      </Suspense>
    );

    expect(await screen.findByText('Masked snapshot')).toBeInTheDocument();
    expect(screen.getByText(/Recorded with all text and inputs masked at capture time/)).toBeInTheDocument();
  });
});
