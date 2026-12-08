import React, { useMemo, useState } from 'react';
import { getBackendSrv } from '@grafana/runtime';
import {
  Alert,
  Badge,
  Button,
  Icon,
  Input,
  LinkButton,
  Spinner,
  Stack,
  Text,
  useStyles2,
  useTheme2,
} from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { lastValueFrom } from 'rxjs';
import { useFetch } from '../../../../utils/useFetch';
import { useTimeRange } from '../../../../utils/timeRange';
import { usePluginDatasources, usePluginLabelOverrides, useServiceAlias } from '../../../../utils/datasources';
import { buildExploreUrl } from '../../../../utils/explore';
import { chStringLiteral, escapeQueryString, sanitizeLabelValue } from '../../../../utils/sanitize';
import { otel } from '../../../../otelconfig';
import { getRating } from '../../../../components/BulletGraph';
import { VITAL_DEFS, type VitalKey } from '../constants';
import { probeReplay } from '../replay/fetchReplay';
import { ReplaySection } from '../replay/ReplaySection';
import type { SessionSummary } from '../../../../api/client';

interface SessionDetailViewProps {
  namespace: string;
  service: string;
  sessionId: string;
  environment?: string;
  session?: SessionSummary;
  onBack: () => void;
}

type JourneyCategory = 'vitals' | 'network' | 'actions' | 'errors' | 'lifecycle';

interface JourneyEvent {
  timestampMs: number;
  category: JourneyCategory;
  title: string;
  route?: string;
  attrs: Array<{ key: string; value: string }>;
  isError: boolean;
}

interface SessionBundle {
  events: JourneyEvent[];
  vitals: Partial<Record<VitalKey, number>>;
  jsErrors: number;
  httpErrors: number;
  browser?: string;
  os?: string;
  appVersion?: string;
  user?: string;
}

function classifySpan(name: string, statusCode: string, httpMethod: string): JourneyCategory {
  if (
    statusCode === 'STATUS_CODE_ERROR' ||
    name === 'error' ||
    name === 'unhandledrejection' ||
    name === 'exception' ||
    name.startsWith('error.')
  ) {
    return 'errors';
  }
  if (name === 'webvitals') {
    return 'vitals';
  }
  if (httpMethod || name.startsWith('HTTP ') || name === 'fetch' || name === 'xmlhttprequest') {
    return 'network';
  }
  if (name === 'documentLoad' || name === 'routeChange' || name === 'navigation' || name === 'session_start') {
    return 'lifecycle';
  }
  return 'actions';
}

function formatOffset(deltaMs: number): string {
  if (deltaMs <= 0) {
    return '+00:00.000';
  }
  const totalSec = Math.floor(deltaMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const ms = Math.floor(deltaMs % 1000);
  return `+${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  if (isNaN(d.getTime())) {
    return '-';
  }
  return d.toISOString().slice(11, 23);
}

function formatVitalBadgeValue(key: VitalKey, val: number): string {
  if (key === 'cls') {
    return val.toFixed(2);
  }
  if (val >= 1000) {
    return `${(val / 1000).toFixed(2)}s`;
  }
  return `${Math.round(val)}ms`;
}

export function SessionDetailView({
  namespace,
  service,
  sessionId,
  environment,
  session,
  onBack,
}: SessionDetailViewProps) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const ds = usePluginDatasources(environment);
  const labelOverrides = usePluginLabelOverrides();
  const browserService = useServiceAlias(service);
  const { from, to, fromMs, toMs } = useTimeRange();
  const [activeCategories, setActiveCategories] = useState<Set<JourneyCategory>>(new Set());
  const [journeySearch, setJourneySearch] = useState('');

  const { data: probe, loading: probeLoading } = useFetch(
    () =>
      probeReplay({
        namespace,
        service: browserService,
        sessionId,
        fromMs,
        toMs,
        logsUid: ds.logsUid,
        environment,
      }),
    [namespace, browserService, sessionId, fromMs, toMs, ds.logsUid, environment]
  );

  const clusterEnvLabel = labelOverrides.deploymentEnvLabel;

  const { data: bundle, loading: eventsLoading } = useFetch<SessionBundle>(async () => {
    const vitals: Partial<Record<VitalKey, number>> = {};
    let jsErrors = 0;
    let httpErrors = 0;

    if (ds.clickHouseUid && !ds.logsUid) {
      const envClause = environment ? `AND ResourceAttributes['cluster'] = ${chStringLiteral(environment)}` : '';
      const rawSql = `
SELECT
  toUnixTimestamp64Milli(Timestamp) AS ts_ms,
  SpanName,
  StatusCode,
  round(Duration / 1e6, 1) AS duration_ms,
  SpanAttributes['location.href'] AS page,
  SpanAttributes['http.method'] AS http_method,
  SpanAttributes['http.url'] AS http_url,
  SpanAttributes['http.status_code'] AS http_status,
  SpanAttributes['lcp'] AS lcp,
  SpanAttributes['fcp'] AS fcp,
  SpanAttributes['ttfb'] AS ttfb,
  SpanAttributes['cls'] AS cls,
  SpanAttributes['inp'] AS inp,
  SpanAttributes['error.message'] AS err_msg,
  SpanAttributes['component'] AS component
FROM \`default\`.\`otel_traces\`
WHERE ServiceName = ${chStringLiteral(browserService)}
  AND ResourceAttributes['rum.sessionId'] = ${chStringLiteral(sessionId)}
  ${envClause}
  AND $__timeFilter(Timestamp)
ORDER BY Timestamp ASC
LIMIT 250`.trim();

      const resp = await lastValueFrom(
        getBackendSrv().fetch<any>({
          url: '/api/ds/query',
          method: 'POST',
          data: {
            from: String(fromMs),
            to: String(toMs),
            queries: [
              {
                refId: 'A',
                datasource: { uid: ds.clickHouseUid, type: 'grafana-clickhouse-datasource' },
                rawSql,
                format: 1,
                queryType: 'sql',
              },
            ],
          },
        })
      );

      const frame = resp.data?.results?.A?.frames?.[0];
      const fields: Array<{ name: string }> = frame?.schema?.fields ?? [];
      const cols: unknown[][] = frame?.data?.values ?? [];
      const col = (name: string) => cols[fields.findIndex((f) => f.name === name)] ?? [];

      const tsCol = col('ts_ms');
      const nameCol = col('SpanName');
      const statusCol = col('StatusCode');
      const durCol = col('duration_ms');
      const pageCol = col('page');
      const methodCol = col('http_method');
      const urlCol = col('http_url');
      const httpStatusCol = col('http_status');
      const errCol = col('err_msg');

      const events: JourneyEvent[] = [];
      for (let i = 0; i < tsCol.length; i++) {
        const name = String(nameCol[i] ?? '');
        const status = String(statusCol[i] ?? '');
        const httpMethod = String(methodCol[i] ?? '');
        const httpStatus = String(httpStatusCol[i] ?? '');
        const category = classifySpan(name, status, httpMethod);
        const isError = category === 'errors';

        if (isError) {
          if (httpMethod) {
            httpErrors++;
          } else {
            jsErrors++;
          }
        }

        for (const vk of ['lcp', 'fcp', 'ttfb', 'cls', 'inp'] as VitalKey[]) {
          const rawVal = Number(col(vk)[i]);
          if (Number.isFinite(rawVal) && rawVal > 0) {
            vitals[vk] = Math.max(vitals[vk] ?? 0, rawVal);
          }
        }

        const attrs: Array<{ key: string; value: string }> = [];
        if (httpMethod) {
          attrs.push({ key: 'Method', value: httpMethod });
        }
        if (urlCol[i]) {
          attrs.push({ key: 'Path', value: String(urlCol[i]) });
        }
        if (httpStatus) {
          attrs.push({ key: 'Status', value: httpStatus });
        }
        if (Number(durCol[i]) > 0) {
          attrs.push({ key: 'Duration', value: `${durCol[i]}ms` });
        }
        if (errCol[i]) {
          attrs.push({ key: 'Error', value: String(errCol[i]) });
        }
        for (const vk of ['ttfb', 'fcp', 'lcp', 'cls', 'inp'] as VitalKey[]) {
          const v = col(vk)[i];
          if (v !== undefined && v !== '' && Number(v) >= 0) {
            attrs.push({ key: vk, value: String(v) });
          }
        }

        let route = String(pageCol[i] ?? '');
        if (route.startsWith('http')) {
          try {
            route = new URL(route).pathname;
          } catch {
            // keep raw string
          }
        }

        events.push({
          timestampMs: Number(tsCol[i] ?? 0),
          category,
          title: httpMethod ? 'HTTP' : name,
          route: route || undefined,
          attrs,
          isError,
        });
      }

      return { events, vitals, jsErrors, httpErrors };
    }

    if (ds.logsUid) {
      const fl = otel.faroLoki;
      const clusterMatcher =
        !ds.isLogsEnvSpecific && environment
          ? `, ${clusterEnvLabel || otel.labels.deploymentEnv}="${sanitizeLabelValue(environment)}"`
          : '';
      const query = `{${fl.serviceName}="${sanitizeLabelValue(browserService)}"${clusterMatcher}} |= \`${sanitizeLabelValue(sessionId)}\``;
      const resp = await lastValueFrom(
        getBackendSrv().fetch<any>({
          url: `/api/datasources/proxy/uid/${encodeURIComponent(ds.logsUid)}/loki/api/v1/query_range`,
          method: 'GET',
          params: {
            query,
            limit: '250',
            direction: 'forward',
            start: `${fromMs}000000`,
            end: `${toMs}000000`,
          },
        })
      );
      const streams = resp.data?.data?.result ?? [];
      const events: JourneyEvent[] = [];
      for (const s of streams) {
        const kind = String(s.stream?.kind ?? 'log');
        const category: JourneyCategory =
          kind === 'exception'
            ? 'errors'
            : kind === 'measurement'
              ? 'vitals'
              : kind === 'event'
                ? 'actions'
                : 'lifecycle';
        for (const [ns, line] of s.values ?? []) {
          if (kind === 'exception') {
            jsErrors++;
          }
          events.push({
            timestampMs: Math.floor(Number(ns) / 1_000_000),
            category,
            title: kind,
            attrs: [{ key: 'log', value: String(line ?? '').slice(0, 180) }],
            isError: kind === 'exception',
          });
        }
      }
      events.sort((a, b) => a.timestampMs - b.timestampMs);
      return { events, vitals, jsErrors, httpErrors };
    }

    return { events: [], vitals: {}, jsErrors: 0, httpErrors: 0 };
  }, [
    ds.clickHouseUid,
    ds.logsUid,
    ds.isLogsEnvSpecific,
    browserService,
    sessionId,
    environment,
    fromMs,
    toMs,
    clusterEnvLabel,
  ]);

  const events = useMemo(() => bundle?.events ?? [], [bundle]);
  const firstEventMs = events[0]?.timestampMs ?? 0;

  const counts = useMemo(() => {
    const c: Record<JourneyCategory, number> = { vitals: 0, lifecycle: 0, network: 0, actions: 0, errors: 0 };
    events.forEach((e) => {
      c[e.category]++;
    });
    return c;
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = journeySearch.trim().toLowerCase();
    return events.filter((e) => {
      if (activeCategories.size > 0 && !activeCategories.has(e.category)) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        e.title.toLowerCase().includes(q) ||
        (e.route ?? '').toLowerCase().includes(q) ||
        e.attrs.some((a) => a.key.toLowerCase().includes(q) || a.value.toLowerCase().includes(q))
      );
    });
  }, [events, activeCategories, journeySearch]);

  const toggleCategory = (cat: JourneyCategory) => {
    setActiveCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
  };

  const tracesExploreUrl = useMemo(() => {
    const escaped = escapeQueryString(sessionId);
    if (ds.tracesUid) {
      return buildExploreUrl({
        datasourceUid: ds.tracesUid,
        queries: [
          {
            refId: 'A',
            queryType: 'traceql',
            query: `{span.session_id="${escaped}" || span.session.id="${escaped}"}`,
            limit: 20,
          },
        ],
        range: { from, to },
      });
    }
    if (ds.clickHouseUid) {
      return buildExploreUrl({
        datasourceUid: ds.clickHouseUid,
        queries: [
          {
            refId: 'A',
            rawSql: `SELECT Timestamp, TraceId, SpanName, Duration FROM \`default\`.\`otel_traces\` WHERE ResourceAttributes['rum.sessionId'] = ${chStringLiteral(sessionId)} AND $__timeFilter(Timestamp) ORDER BY Timestamp DESC LIMIT 50`,
            format: 1,
            queryType: 'sql',
          },
        ],
        range: { from, to },
      });
    }
    return undefined;
  }, [ds.tracesUid, ds.clickHouseUid, sessionId, from, to]);

  const categoryChips: Array<{ id: JourneyCategory; label: string }> = [
    { id: 'vitals', label: `Web Vitals (${counts.vitals})` },
    { id: 'lifecycle', label: `Lifecycle (${counts.lifecycle})` },
    { id: 'network', label: `Network (${counts.network})` },
    { id: 'actions', label: `User actions (${counts.actions})` },
    { id: 'errors', label: `Errors (${counts.errors})` },
  ];

  return (
    <Stack direction="column" gap={2}>
      <div className={styles.topHeader}>
        <div>
          <div className={styles.titleRow}>
            <Button size="sm" variant="secondary" icon="arrow-left" onClick={onBack}>
              Back to sessions
            </Button>
            <Text element="h2" variant="h2">
              {sessionId}
            </Text>
            <Badge text="User session" color="orange" />
          </div>
          <div className={styles.subTitle}>in application {service}</div>
        </div>
        {tracesExploreUrl && (
          <LinkButton href={tracesExploreUrl} size="sm" variant="secondary" icon="compass">
            View session traces in Explore
          </LinkButton>
        )}
      </div>

      {/* 3-card Summary Row matching Grafana Cloud User session */}
      <div className={styles.summaryGrid}>
        <div className={styles.summaryCard}>
          <div className={styles.cardHeading}>Session</div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>ID</span>
            <span className={styles.kvVal}>{sessionId}</span>
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>Lifecycle</span>
            <Badge text="Start" color="green" />
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>User</span>
            <span className={styles.kvVal}>{session?.userEmail || session?.userId || '-'}</span>
          </div>
        </div>

        <div className={styles.summaryCard}>
          <div className={styles.cardHeading}>Environment</div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>App Version</span>
            {session?.appVersion ? (
              <Badge text={session.appVersion} color="darkgrey" />
            ) : (
              <span className={styles.kvVal}>-</span>
            )}
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>Browser</span>
            <span className={styles.kvVal}>{session?.browser || '-'}</span>
          </div>
          <div className={styles.kvRow}>
            <span className={styles.kvKey}>Platform</span>
            <span className={styles.kvVal}>{session?.os || '-'}</span>
          </div>
        </div>

        <div className={styles.summaryCard}>
          <div className={styles.cardHeading}>User Experience</div>
          <div className={styles.uxGrid}>
            <div className={styles.kvRow}>
              <span className={styles.kvKey}>Errors (JS | HTTP)</span>
              <span className={styles.kvVal}>
                {bundle?.jsErrors ?? session?.errors ?? 0} | {bundle?.httpErrors ?? 0}
              </span>
            </div>
            {VITAL_DEFS.map((def) => {
              const val = bundle?.vitals?.[def.key];
              const rating = val !== undefined ? getRating(val, def.thresholds) : null;
              return (
                <div key={def.key} className={styles.kvRow}>
                  <span className={styles.kvKey}>{def.label}</span>
                  <span className={styles.vitalRight}>
                    <span className={styles.kvVal}>
                      {val !== undefined ? formatVitalBadgeValue(def.key, val) : '-'}
                    </span>
                    {rating && (
                      <Badge
                        text={rating.label}
                        color={rating.color === 'red' ? 'red' : rating.color === 'orange' ? 'orange' : 'green'}
                      />
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2-column Split: Session Replay (left) + User Journey (right) */}
      <div className={styles.splitLayout}>
        <div className={styles.replayCol}>
          <div className={styles.colTitle}>Session Replay</div>
          <div className={styles.card}>
            {probeLoading ? (
              <span>
                <Spinner inline /> Checking replay availability…
              </span>
            ) : probe?.hasChunks && probe.mode ? (
              <ReplaySection
                key={sessionId}
                mode={probe.mode}
                namespace={namespace}
                service={service}
                sessionId={sessionId}
                fromMs={fromMs}
                toMs={toMs}
                anchorMs={session?.firstSeenMs || probe.firstMs}
                logsUid={ds.logsUid}
                environment={environment}
                autoLoad
              />
            ) : (
              <Alert severity="info" title="No replay recording found">
                No rrweb replay chunks were recorded for session <code>{sessionId}</code> in the selected time range.
              </Alert>
            )}
          </div>
        </div>

        <div className={styles.journeyCol}>
          <div className={styles.colTitle}>User Journey</div>
          <div className={styles.chipRow}>
            {categoryChips.map((chip) => {
              const active = activeCategories.has(chip.id);
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => toggleCategory(chip.id)}
                  className={`${styles.chip} ${active ? styles.chipActive : ''}`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          <div className={styles.card}>
            <div className={styles.journeySearch}>
              <Input
                prefix={<Icon name="search" />}
                placeholder="Find in session..."
                value={journeySearch}
                onChange={(e) => setJourneySearch(e.currentTarget.value)}
                aria-label="Find in session"
              />
            </div>

            {eventsLoading ? (
              <span>
                <Spinner inline /> Loading user journey…
              </span>
            ) : filteredEvents.length === 0 ? (
              <div className={styles.muted}>No matching events in this session.</div>
            ) : (
              <div className={styles.timeline}>
                {filteredEvents.map((ev, i) => (
                  <div
                    key={`${ev.timestampMs}-${i}`}
                    className={styles.journeyItem}
                    style={ev.isError ? { borderLeftColor: theme.colors.error.main } : undefined}
                  >
                    <div className={styles.journeyTimeCol}>
                      <span className={styles.clock}>{formatClock(ev.timestampMs)}</span>
                      <span className={styles.offset}>{formatOffset(ev.timestampMs - firstEventMs)}</span>
                    </div>
                    <div className={styles.journeyBody}>
                      <div className={styles.journeyTitle}>
                        <Badge text={ev.title} color={ev.isError ? 'red' : 'blue'} />
                        {ev.route && <span className={styles.route}>{ev.route}</span>}
                      </div>
                      {ev.attrs.length > 0 && (
                        <div className={styles.attrList}>
                          {ev.attrs.map((a, idx) => (
                            <span key={`${a.key}-${idx}`} className={styles.attrPill}>
                              <span className={styles.attrKey}>{a.key}</span> {a.value}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  topHeader: css`
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: ${theme.spacing(1)};
  `,
  titleRow: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    flex-wrap: wrap;
  `,
  subTitle: css`
    margin-top: ${theme.spacing(0.5)};
    font-size: ${theme.typography.sm.fontSize};
    color: ${theme.colors.text.secondary};
  `,
  summaryGrid: css`
    display: grid;
    grid-template-columns: 1fr 1fr 1.6fr;
    gap: ${theme.spacing(1.5)};
    @media (max-width: 1100px) {
      grid-template-columns: 1fr;
    }
  `,
  summaryCard: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(1.5, 2)};
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
  `,
  cardHeading: css`
    font-size: ${theme.typography.base.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.primary};
    margin-bottom: ${theme.spacing(0.25)};
  `,
  kvRow: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${theme.spacing(1)};
    font-size: ${theme.typography.sm.fontSize};
  `,
  kvKey: css`
    color: ${theme.colors.text.secondary};
  `,
  kvVal: css`
    color: ${theme.colors.text.primary};
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
  `,
  uxGrid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: ${theme.spacing(0.75, 2)};
  `,
  vitalRight: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
  `,
  splitLayout: css`
    display: grid;
    grid-template-columns: 1.45fr 1fr;
    gap: ${theme.spacing(2)};
    align-items: start;
    @media (max-width: 1100px) {
      grid-template-columns: 1fr;
    }
  `,
  replayCol: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
    min-width: 0;
  `,
  journeyCol: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
    min-width: 0;
  `,
  colTitle: css`
    font-size: ${theme.typography.base.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.primary};
  `,
  chipRow: css`
    display: flex;
    flex-wrap: wrap;
    gap: ${theme.spacing(0.75)};
  `,
  chip: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: 16px;
    padding: ${theme.spacing(0.5, 1.25)};
    font-size: ${theme.typography.sm.fontSize};
    color: ${theme.colors.text.secondary};
    cursor: pointer;
    &:hover {
      border-color: ${theme.colors.border.strong};
      color: ${theme.colors.text.primary};
    }
  `,
  chipActive: css`
    background: ${theme.colors.primary.transparent};
    border-color: ${theme.colors.primary.border};
    color: ${theme.colors.primary.text};
  `,
  card: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(1.5)};
  `,
  journeySearch: css`
    margin-bottom: ${theme.spacing(1.5)};
  `,
  muted: css`
    color: ${theme.colors.text.secondary};
  `,
  timeline: css`
    display: flex;
    flex-direction: column;
    max-height: 560px;
    overflow-y: auto;
  `,
  journeyItem: css`
    display: grid;
    grid-template-columns: 92px 1fr;
    gap: ${theme.spacing(1)};
    padding: ${theme.spacing(1, 0, 1, 1)};
    border-left: 2px solid ${theme.colors.border.weak};
    border-bottom: 1px solid ${theme.colors.border.weak};
  `,
  journeyTimeCol: css`
    display: flex;
    flex-direction: column;
    font-family: ${theme.typography.fontFamilyMonospace};
    font-size: 11px;
  `,
  clock: css`
    color: ${theme.colors.text.primary};
  `,
  offset: css`
    color: ${theme.colors.success.text};
  `,
  journeyBody: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(0.5)};
    min-width: 0;
  `,
  journeyTitle: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(0.75)};
    flex-wrap: wrap;
  `,
  route: css`
    color: ${theme.colors.primary.text};
    font-size: ${theme.typography.sm.fontSize};
  `,
  attrList: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(0.25)};
  `,
  attrPill: css`
    font-size: 11px;
    color: ${theme.colors.text.primary};
    background: ${theme.colors.background.primary};
    padding: ${theme.spacing(0.25, 0.75)};
    border-radius: ${theme.shape.radius.default};
    word-break: break-word;
  `,
  attrKey: css`
    color: ${theme.colors.text.secondary};
    margin-right: ${theme.spacing(0.5)};
  `,
});
