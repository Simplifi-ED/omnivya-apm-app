/**
 * Drawer-facing replay section: a "Play replay" / "View snapshot" button that
 * fetches one anchored window on demand and mounts the lazy-loaded rrweb
 * player. This module is cheap and eagerly bundled — only the player itself
 * (LazyReplayPlayer → ReplayPlayer) lives in a lazy chunk.
 */
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { Alert, Button, Spinner } from '@grafana/ui';
import { fetchReplay, ReplayData, ReplayMode, ReplayQueryOptions } from './fetchReplay';
import { LazyReplayPlayer } from './LazyReplayPlayer';

/** Start recordings this long before the exception so the lead-up is visible. */
const SEEK_LEAD_MS = 10_000;

/** Keeps the Earlier button from re-requesting the window already on screen. */
const WINDOW_EPSILON_MS = 1000;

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

function windowLabel(fromMs: number, toMs: number): string {
  const from = new Date(fromMs).toLocaleTimeString();
  const to = new Date(toMs).toLocaleTimeString();
  return `${from} to ${to}`;
}

function earlierAnchor(data: ReplayData, fromMs: number): number {
  if (data.snapshotMs > 0) {
    return Math.max(fromMs, data.windowFromMs - WINDOW_EPSILON_MS);
  }
  const span = Math.max(data.windowToMs - data.windowFromMs, WINDOW_EPSILON_MS);
  return Math.max(fromMs, data.windowFromMs - span);
}

function laterMinSnapshot(data: ReplayData): number {
  if (data.snapshotMs > 0 && data.snapshotMs <= data.windowToMs) {
    return data.snapshotMs + 1;
  }
  return data.windowFromMs + 1;
}

export function ReplaySection({
  mode,
  exceptionTsMs,
  autoLoad = false,
  namespace,
  service,
  sessionId,
  fromMs,
  toMs,
  anchorMs: anchorProp,
  environment,
  logsUid,
  environmentLabel,
}: ReplaySectionProps) {
  const initialAnchorMs = anchorProp ?? exceptionTsMs ?? fromMs;
  const [anchorMs, setAnchorMs] = useState(initialAnchorMs);
  const [data, setData] = useState<ReplayData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [requested, setRequested] = useState(false);

  const load = useCallback(
    async (anchor: number, minSnapshot: number) => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchReplay({
          namespace,
          service,
          sessionId,
          fromMs,
          toMs,
          anchorMs: anchor,
          minSnapshotMs: minSnapshot,
          environment,
          logsUid,
          environmentLabel,
        });
        if (!result) {
          throw new Error('No replay chunks found for this session in the selected time range.');
        }
        setData(result);
        setAnchorMs(anchor);
      } catch (err) {
        setError(extractErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [namespace, service, sessionId, fromMs, toMs, environment, logsUid, environmentLabel]
  );

  useEffect(() => {
    if (autoLoad && !requested) {
      setRequested(true);
      void load(initialAnchorMs, fromMs);
    }
  }, [autoLoad, requested, load, initialAnchorMs, fromMs]);

  if (!data) {
    if (loading) {
      return (
        <span>
          <Spinner inline /> Loading replay…
        </span>
      );
    }
    if (error) {
      return (
        <Alert severity="warning" title="Replay unavailable">
          <div>{error}</div>
          <Button
            size="sm"
            variant="secondary"
            icon="sync"
            onClick={() => load(anchorMs, fromMs)}
            style={{ marginTop: 8 }}
          >
            Retry
          </Button>
        </Alert>
      );
    }
    const snapshot = mode === 'snapshot';
    return (
      <Button size="sm" variant="secondary" icon={snapshot ? 'camera' : 'play'} onClick={() => load(anchorMs, fromMs)}>
        {snapshot ? 'View snapshot' : 'Play replay'}
      </Button>
    );
  }

  const canGoEarlier = data.windowFromMs > fromMs;
  const canGoLater = data.hasMore && data.nextAnchorMs !== undefined;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <Button
          size="sm"
          variant="secondary"
          icon="arrow-left"
          disabled={!canGoEarlier || loading}
          onClick={() => load(earlierAnchor(data, fromMs), fromMs)}
        >
          Earlier
        </Button>
        <Button
          size="sm"
          variant="secondary"
          icon="arrow-right"
          disabled={!canGoLater || loading}
          onClick={() => data.nextAnchorMs !== undefined && load(data.nextAnchorMs, laterMinSnapshot(data))}
        >
          Later
        </Button>
        <span style={{ color: 'inherit', opacity: 0.75 }}>
          Window {windowLabel(data.windowFromMs, data.windowToMs)}
        </span>
        {loading && <Spinner inline />}
      </div>
      {error && (
        <Alert severity="warning" title="Could not load that window">
          <div>{error}</div>
        </Alert>
      )}
      {data.hasMore && <Alert severity="info" title="More replay data after this window" />}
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
          seekToMs={
            data.mode === 'recording' && anchorMs === initialAnchorMs && exceptionTsMs !== undefined
              ? exceptionTsMs - SEEK_LEAD_MS
              : undefined
          }
        />
      </Suspense>
    </div>
  );
}
