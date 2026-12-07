import { dateTime } from '@grafana/data';

export interface FormattedTimestamp {
  label: string;
  title: string;
}

/** Parse Unix epoch ms/s (number or numeric string) or ISO timestamps into epoch ms. */
export function parseTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (Number.isFinite(num) && num > 1e9) {
    return num < 1e12 ? num * 1000 : num;
  }
  const parsed = Date.parse(String(raw));
  return Number.isNaN(parsed) ? null : parsed;
}

/** Format Unix epoch ms/s or ISO timestamps into a compact, readable label with ISO tooltip. */
export function formatEventTimestamp(raw: unknown): FormattedTimestamp {
  if (raw === null || raw === undefined || raw === '') {
    return { label: '—', title: '' };
  }
  const ms = parseTimestampMs(raw);
  if (ms !== null) {
    return {
      label: dateTime(ms).format('MMM D, HH:mm:ss'),
      title: new Date(ms).toISOString(),
    };
  }
  const str = String(raw);
  return { label: str, title: str };
}

/** Shorten long UUIDs/IDs for table cells while preserving the full value for tooltips. */
export function truncateId(raw: unknown, head = 8, tail = 4): { short: string; full: string } {
  const full = String(raw ?? '');
  if (!full) {
    return { short: '—', full: '' };
  }
  if (full.length <= head + tail + 3) {
    return { short: full, full };
  }
  return { short: `${full.slice(0, head)}…${full.slice(-tail)}`, full };
}

/** Parse ClickHouse array column (already array or JSON-encoded string) into string items. */
export function parseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item ?? '')).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item ?? '')).filter(Boolean);
      }
    } catch {
      // fall through to single-item fallback
    }
  }
  const s = String(raw ?? '').trim();
  return s ? [s] : [];
}

/** Parse ClickHouse Map/JSON properties column into key/value pairs. */
export function parsePropsEntries(raw: unknown): Array<[string, string]> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return Object.entries(raw as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]);
  }
  if (typeof raw === 'string' && raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]);
      }
    } catch {
      return [];
    }
  }
  return [];
}
