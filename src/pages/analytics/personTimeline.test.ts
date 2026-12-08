import { buildPersonDetailSummary } from './personTimeline';

describe('buildPersonDetailSummary', () => {
  const columns = ['ts', 'event', 'resolved_id', 'anon_id', 'session_id', 'platform', 'env'];

  it('deduplicates identities, counts all rows, and groups chronologically by session', () => {
    const t0 = 1796256000000;
    const rows = [
      [t0 + 15000, 'user_signed_up', 'user-1', 'anon-a', '', 'server', 'prod'],
      [t0 + 12000, 'page_viewed', 'user-1', 'anon-a', 'sess-1', 'web', 'prod'],
      [t0 + 5000, 'identify', 'user-1', 'anon-a', 'sess-1', 'web', 'prod'],
      [t0, 'page_viewed', 'user-1', 'anon-a', 'sess-1', 'web', 'prod'],
    ];

    const summary = buildPersonDetailSummary(columns, rows);

    expect(summary.totalEvents).toBe(4);
    expect(summary.sessionCount).toBe(1);
    expect(summary.resolvedIds).toEqual(['user-1']);
    expect(summary.anonIds).toEqual(['anon-a']);
    expect(summary.platforms).toEqual(['server', 'web']);
    expect(summary.envs).toEqual(['prod']);
    expect(summary.firstSeenMs).toBe(t0);
    expect(summary.lastSeenMs).toBe(t0 + 15000);

    // Most recent session group first (server event at t0+15s), then sess-1 (ending at t0+12s).
    expect(summary.sessions).toHaveLength(2);
    expect(summary.sessions[0].sessionId).toBe('');
    expect(summary.sessions[0].events[0].event).toBe('user_signed_up');

    expect(summary.sessions[1].sessionId).toBe('sess-1');
    expect(summary.sessions[1].events.map((e) => [e.event, e.deltaLabel])).toEqual([
      ['page_viewed', '+0s'],
      ['identify', '+5s'],
      ['page_viewed', '+12s'],
    ]);
  });
});
