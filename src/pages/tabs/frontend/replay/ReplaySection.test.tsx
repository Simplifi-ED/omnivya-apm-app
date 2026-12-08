import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as replayApi from './fetchReplay';
import { ReplayData } from './fetchReplay';
import { ReplaySection } from './ReplaySection';

jest.mock('./fetchReplay', () => ({
  fetchReplay: jest.fn(),
}));

jest.mock('./LazyReplayPlayer', () => ({
  LazyReplayPlayer: (props: { events: unknown[] }) => <div data-testid="replay-player">{props.events.length}</div>,
}));

const fetchReplay = replayApi.fetchReplay as jest.Mock;

const BASE = 1751500000000;

const props = {
  namespace: 'ns',
  service: 'my-app',
  sessionId: 'sess-1',
  fromMs: BASE,
  toMs: BASE + 3600000,
  mode: 'recording' as const,
};

function windowData(overrides: Partial<ReplayData> = {}): ReplayData {
  return {
    events: [
      { type: 4, data: {}, timestamp: BASE + 1000 },
      { type: 2, data: {}, timestamp: BASE + 1000 },
      { type: 3, data: {}, timestamp: BASE + 2000 },
    ],
    mode: 'recording',
    chunkCount: 3,
    windowFromMs: BASE,
    windowToMs: BASE + 300000,
    snapshotMs: BASE + 15000,
    hasMore: false,
    ...overrides,
  };
}

beforeEach(() => {
  fetchReplay.mockReset();
});

it('anchors the fetch on the exception and renders the returned window', async () => {
  fetchReplay.mockResolvedValue(windowData());
  render(<ReplaySection {...props} autoLoad exceptionTsMs={BASE + 120000} />);

  expect(await screen.findByTestId('replay-player')).toBeInTheDocument();
  expect(fetchReplay).toHaveBeenCalledWith(expect.objectContaining({ anchorMs: BASE + 120000, minSnapshotMs: BASE }));
  expect(screen.getByText(/Window/)).toBeInTheDocument();
});

it('navigates later with the backend next anchor', async () => {
  fetchReplay
    .mockResolvedValueOnce(windowData({ hasMore: true, nextAnchorMs: BASE + 300000 }))
    .mockResolvedValueOnce(windowData({ windowFromMs: BASE + 300000, windowToMs: BASE + 600000 }));
  render(<ReplaySection {...props} autoLoad />);

  await screen.findByTestId('replay-player');
  fireEvent.click(screen.getByRole('button', { name: /Later/ }));

  await waitFor(() =>
    expect(fetchReplay).toHaveBeenLastCalledWith(
      expect.objectContaining({ anchorMs: BASE + 300000, minSnapshotMs: BASE + 15001 })
    )
  );
});

it('allows the next window to reuse a snapshot that was cut off', async () => {
  fetchReplay
    .mockResolvedValueOnce(
      windowData({
        windowToMs: BASE + 60000,
        snapshotMs: BASE + 120000,
        hasMore: true,
        nextAnchorMs: BASE + 60000,
      })
    )
    .mockResolvedValueOnce(windowData({ windowFromMs: BASE + 45000 }));
  render(<ReplaySection {...props} autoLoad />);

  await screen.findByTestId('replay-player');
  fireEvent.click(screen.getByRole('button', { name: /Later/ }));

  await waitFor(() =>
    expect(fetchReplay).toHaveBeenLastCalledWith(
      expect.objectContaining({ anchorMs: BASE + 60000, minSnapshotMs: BASE + 1 })
    )
  );
});

it('navigates earlier from the window start and disables Earlier at the range start', async () => {
  fetchReplay.mockResolvedValue(windowData({ windowFromMs: BASE + 60000, snapshotMs: BASE + 75000 }));
  render(<ReplaySection {...props} autoLoad />);

  await screen.findByTestId('replay-player');
  fireEvent.click(screen.getByRole('button', { name: /Earlier/ }));
  await waitFor(() =>
    expect(fetchReplay).toHaveBeenLastCalledWith(expect.objectContaining({ anchorMs: BASE + 59000 }))
  );

  fetchReplay.mockResolvedValue(windowData({ windowFromMs: BASE }));
  fireEvent.click(screen.getByRole('button', { name: /Earlier/ }));
  await waitFor(() => expect(screen.getByRole('button', { name: /Earlier/ })).toBeDisabled());
});

it('steps back a full window when the window has no snapshot', async () => {
  fetchReplay.mockResolvedValue(windowData({ windowFromMs: BASE + 300000, windowToMs: BASE + 600000, snapshotMs: 0 }));
  render(<ReplaySection {...props} autoLoad />);

  await screen.findByTestId('replay-player');
  fireEvent.click(screen.getByRole('button', { name: /Earlier/ }));

  await waitFor(() => expect(fetchReplay).toHaveBeenLastCalledWith(expect.objectContaining({ anchorMs: BASE })));
});

it('keeps the loaded window when navigation fails', async () => {
  fetchReplay
    .mockResolvedValueOnce(windowData({ hasMore: true, nextAnchorMs: BASE + 300000 }))
    .mockRejectedValueOnce(new Error('clickhouse timeout'));
  render(<ReplaySection {...props} autoLoad />);

  await screen.findByTestId('replay-player');
  fireEvent.click(screen.getByRole('button', { name: /Later/ }));

  expect(await screen.findByText(/clickhouse timeout/)).toBeInTheDocument();
  expect(screen.getByTestId('replay-player')).toHaveTextContent('3');
});

it('announces that more replay data exists beyond the window', async () => {
  fetchReplay.mockResolvedValue(windowData({ hasMore: true, nextAnchorMs: BASE + 300000 }));
  render(<ReplaySection {...props} autoLoad />);

  expect(await screen.findByText('More replay data after this window')).toBeInTheDocument();
});
