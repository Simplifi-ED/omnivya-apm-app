import {
  formatEventTimestamp,
  FormattedTimestamp,
  parseTimestampMs,
} from '../../components/analytics/analyticsFormatters';

export interface PersonEventItem {
  tsMs: number | null;
  tsFormatted: FormattedTimestamp;
  deltaLabel: string;
  event: string;
  resolvedId: string;
  anonId: string;
  sessionId: string;
  platform: string;
  env: string;
}

export interface PersonSessionGroup {
  sessionId: string;
  platforms: string[];
  envs: string[];
  startMs: number | null;
  endMs: number | null;
  events: PersonEventItem[];
}

export interface PersonDetailSummary {
  totalEvents: number;
  sessionCount: number;
  resolvedIds: string[];
  anonIds: string[];
  platforms: string[];
  envs: string[];
  firstSeenMs: number | null;
  lastSeenMs: number | null;
  sessions: PersonSessionGroup[];
}

function formatDeltaMs(deltaMs: number): string {
  const sec = Math.max(0, Math.round(deltaMs / 1000));
  if (sec < 60) {
    return `+${sec}s`;
  }
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) {
    return remSec > 0 ? `+${min}m ${remSec}s` : `+${min}m`;
  }
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `+${hr}h ${remMin}m` : `+${hr}h`;
}

/**
 * Group raw PersonDetailSQL rows into deduplicated identity metadata and
 * chronological session journeys.
 */
export function buildPersonDetailSummary(columns: string[], rows: unknown[][]): PersonDetailSummary {
  const colIdx = new Map<string, number>();
  columns.forEach((c, i) => colIdx.set(c, i));

  const get = (row: unknown[], name: string, fallbackIdx: number): unknown => {
    const idx = colIdx.get(name) ?? fallbackIdx;
    return row[idx];
  };

  const resolvedSet = new Set<string>();
  const anonSet = new Set<string>();
  const platformSet = new Set<string>();
  const envSet = new Set<string>();
  const sessionMap = new Map<string, PersonEventItem[]>();

  let firstSeenMs: number | null = null;
  let lastSeenMs: number | null = null;

  for (const row of rows) {
    const rawTs = get(row, 'ts', 0);
    const tsMs = parseTimestampMs(rawTs);
    if (tsMs !== null) {
      firstSeenMs = firstSeenMs === null ? tsMs : Math.min(firstSeenMs, tsMs);
      lastSeenMs = lastSeenMs === null ? tsMs : Math.max(lastSeenMs, tsMs);
    }

    const event = String(get(row, 'event', 1) ?? '');
    const resolvedId = String(get(row, 'resolved_id', 2) ?? '');
    const anonId = String(get(row, 'anon_id', 3) ?? '');
    const sessionId = String(get(row, 'session_id', 4) ?? '');
    const platform = String(get(row, 'platform', 5) ?? '');
    const env = String(get(row, 'env', 6) ?? '');

    if (resolvedId) {
      resolvedSet.add(resolvedId);
    }
    if (anonId) {
      anonSet.add(anonId);
    }
    if (platform) {
      platformSet.add(platform);
    }
    if (env) {
      envSet.add(env);
    }

    const key = sessionId || '__no_session__';
    const list = sessionMap.get(key) ?? [];
    list.push({
      tsMs,
      tsFormatted: formatEventTimestamp(rawTs),
      deltaLabel: '+0s',
      event,
      resolvedId,
      anonId,
      sessionId,
      platform,
      env,
    });
    sessionMap.set(key, list);
  }

  const sessions: PersonSessionGroup[] = [];
  for (const [key, items] of sessionMap.entries()) {
    // Order events chronologically within each session so the journey reads top-to-bottom.
    items.sort((a, b) => (a.tsMs ?? 0) - (b.tsMs ?? 0));
    const startMs = items[0]?.tsMs ?? null;
    const endMs = items[items.length - 1]?.tsMs ?? null;
    const platforms = [...new Set(items.map((i) => i.platform).filter(Boolean))];
    const envs = [...new Set(items.map((i) => i.env).filter(Boolean))];

    for (const item of items) {
      if (startMs !== null && item.tsMs !== null) {
        item.deltaLabel = formatDeltaMs(item.tsMs - startMs);
      }
    }

    sessions.push({
      sessionId: key === '__no_session__' ? '' : key,
      platforms,
      envs,
      startMs,
      endMs,
      events: items,
    });
  }

  // Most recent session first.
  sessions.sort((a, b) => (b.endMs ?? 0) - (a.endMs ?? 0));

  const realSessionCount = sessions.filter((s) => s.sessionId !== '').length;

  return {
    totalEvents: rows.length,
    sessionCount: realSessionCount,
    resolvedIds: [...resolvedSet],
    anonIds: [...anonSet],
    platforms: [...platformSet],
    envs: [...envSet],
    firstSeenMs,
    lastSeenMs,
    sessions,
  };
}
