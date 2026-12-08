/**
 * Drawer-facing replay section (#58/#67): a "Play replay" / "View snapshot"
 * button that fetches the session's chunks on demand and mounts the
 * lazy-loaded rrweb player. This module is cheap and eagerly bundled — only
 * the player itself (LazyReplayPlayer → ReplayPlayer) lives in a lazy chunk.
 */
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { Alert, Button, Spinner } from '@grafana/ui';
import { fetchReplay, ReplayData, ReplayMode, ReplayQueryOptions } from './fetchReplay';
import { LazyReplayPlayer } from './LazyReplayPlayer';

/** Start recordings this long before the exception so the lead-up is visible. */
const SEEK_LEAD_MS = 10_000;

export interface ReplaySectionProps extends ReplayQueryOptions {
  /** Mode reported by probeReplay — decides the button wording before any chunks are fetched. */
  mode: ReplayMode;
  /** Absolute epoch-ms of the exception, when derivable — recordings seek to this minus 10s. */
  exceptionTsMs?: number;
  /** When true, fetch and mount the replay immediately without requiring a button click. */
  autoLoad?: boolean;
}

function cleanReplayError(raw: string): string {
  if (raw.includes('context deadline exceeded')) {
    return 'Session replay timed out while reading chunks from ClickHouse. Try narrowing the time range.';
  }
  const jsonStart = raw.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as { results?: Record<string, { error?: string }> };
      const firstErr = Object.values(parsed.results ?? {}).find((r) => typeof r?.error === 'string')?.error;
      if (firstErr) {
        return firstErr.includes('context deadline exceeded')
          ? 'Session replay timed out while reading chunks from ClickHouse. Try narrowing the time range.'
          : firstErr;
      }
    } catch {
      // Fall back to trimmed raw message.
    }
  }
  return raw.length > 220 ? `${raw.slice(0, 220)}…` : raw;
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return cleanReplayError(err.message);
  }
  if (err && typeof err === 'object') {
    const e = err as { data?: { error?: unknown; message?: unknown }; statusText?: unknown };
    if (typeof e.data?.error === 'string' && e.data.error) {
      return cleanReplayError(e.data.error);
    }
    if (typeof e.data?.message === 'string' && e.data.message) {
      return cleanReplayError(e.data.message);
    }
    if (typeof e.statusText === 'string' && e.statusText) {
      return cleanReplayError(e.statusText);
    }
  }
  return 'Failed to load replay data.';
}

export function ReplaySection({ mode, exceptionTsMs, autoLoad = false, ...query }: ReplaySectionProps) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [data, setData] = useState<ReplayData | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Session switches remount this component (the drawer keys it by
  // sessionId), so no reset-on-change effect is needed here.
  const load = useCallback(async () => {
    setStatus('loading');
    setError(null);
    try {
      const result = await fetchReplay(query);
      if (result) {
        setData(result);
        setStatus('ready');
      } else {
        setError('No replay chunks found for this session in the selected time range.');
        setStatus('error');
      }
    } catch (err) {
      setError(extractErrorMessage(err));
      setStatus('error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.namespace, query.service, query.sessionId, query.fromMs, query.toMs, query.environment]);

  useEffect(() => {
    if (autoLoad && status === 'idle') {
      void load();
    }
  }, [autoLoad, status, load]);

  if (status === 'idle') {
    const snapshot = mode === 'snapshot';
    return (
      <Button size="sm" variant="secondary" icon={snapshot ? 'camera' : 'play'} onClick={load}>
        {snapshot ? 'View snapshot' : 'Play replay'}
      </Button>
    );
  }

  if (status === 'loading') {
    return (
      <span>
        <Spinner inline /> Loading replay…
      </span>
    );
  }

  if (status === 'error' || !data) {
    return (
      <Alert severity="warning" title="Replay unavailable">
        <div>{error ?? 'Failed to load replay data.'}</div>
        <Button size="sm" variant="secondary" icon="sync" onClick={load} style={{ marginTop: 8 }}>
          Retry
        </Button>
      </Alert>
    );
  }

  return (
    <Suspense
      fallback={
        <span>
          <Spinner inline /> Loading player…
        </span>
      }
    >
      <LazyReplayPlayer
        events={data.events}
        mode={data.mode}
        seekToMs={data.mode === 'recording' && exceptionTsMs !== undefined ? exceptionTsMs - SEEK_LEAD_MS : undefined}
      />
    </Suspense>
  );
}
