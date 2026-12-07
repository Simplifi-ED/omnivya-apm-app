import React, { useMemo } from 'react';
import { getBackendSrv } from '@grafana/runtime';
import { Alert, Badge, Button, LinkButton, Spinner, Stack, Text, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { lastValueFrom } from 'rxjs';
import { useFetch } from '../../../../utils/useFetch';
import { useTimeRange } from '../../../../utils/timeRange';
import { usePluginDatasources, usePluginLabelOverrides, useServiceAlias } from '../../../../utils/datasources';
import { buildExploreUrl } from '../../../../utils/explore';
import { chStringLiteral, escapeQueryString, sanitizeLabelValue } from '../../../../utils/sanitize';
import { otel } from '../../../../otelconfig';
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

interface SessionEventRow {
  timestamp: string;
  name: string;
  detail: string;
  isError: boolean;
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
  const ds = usePluginDatasources(environment);
  const labelOverrides = usePluginLabelOverrides();
  const browserService = useServiceAlias(service);
  const { from, to, fromMs, toMs } = useTimeRange();

  const { data: probe, loading: probeLoading } = useFetch(
    () =>
      probeReplay({
        namespace,
        service,
        sessionId,
        fromMs,
        toMs,
        logsUid: ds.logsUid,
        environment,
      }),
    [namespace, service, sessionId, fromMs, toMs, ds.logsUid, environment]
  );

  const { data: events = [], loading: eventsLoading } = useFetch<SessionEventRow[]>(async () => {
    if (ds.clickHouseUid && !ds.logsUid) {
      const envClause = environment ? `AND ResourceAttributes['cluster'] = ${chStringLiteral(environment)}` : '';
      const rawSql = `
SELECT
  Timestamp,
  SpanName,
  StatusCode,
  SpanAttributes['location.href'] AS page
FROM \`default\`.\`otel_traces\`
WHERE ServiceName = ${chStringLiteral(browserService)}
  AND ResourceAttributes['rum.sessionId'] = ${chStringLiteral(sessionId)}
  ${envClause}
  AND $__timeFilter(Timestamp)
ORDER BY Timestamp ASC
LIMIT 100`.trim();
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
      const cols: unknown[][] = frame?.data?.values ?? [];
      const tsCol = cols[0] ?? [];
      const nameCol = cols[1] ?? [];
      const statusCol = cols[2] ?? [];
      const pageCol = cols[3] ?? [];
      return tsCol.map((ts, i) => ({
        timestamp: String(ts ?? ''),
        name: String(nameCol[i] ?? ''),
        detail: String(pageCol[i] ?? ''),
        isError: String(statusCol[i] ?? '') === 'STATUS_CODE_ERROR' || String(nameCol[i] ?? '').includes('error'),
      }));
    }

    if (ds.logsUid) {
      const fl = otel.faroLoki;
      const clusterMatcher =
        !ds.isLogsEnvSpecific && environment
          ? `, ${labelOverrides.deploymentEnvLabel || otel.labels.deploymentEnv}="${sanitizeLabelValue(environment)}"`
          : '';
      const query = `{${fl.serviceName}="${sanitizeLabelValue(browserService)}"${clusterMatcher}} |= \`${sanitizeLabelValue(sessionId)}\``;
      const resp = await lastValueFrom(
        getBackendSrv().fetch<any>({
          url: `/api/datasources/proxy/uid/${encodeURIComponent(ds.logsUid)}/loki/api/v1/query_range`,
          method: 'GET',
          params: {
            query,
            limit: '100',
            direction: 'forward',
            start: `${fromMs}000000`,
            end: `${toMs}000000`,
          },
        })
      );
      const streams = resp.data?.data?.result ?? [];
      const out: SessionEventRow[] = [];
      for (const s of streams) {
        for (const [ns, line] of s.values ?? []) {
          const ms = Math.floor(Number(ns) / 1_000_000);
          out.push({
            timestamp: new Date(ms).toISOString(),
            name: String(s.stream?.kind ?? 'log'),
            detail: String(line ?? '').slice(0, 180),
            isError: String(s.stream?.kind ?? '') === 'exception',
          });
        }
      }
      return out;
    }

    return [];
  }, [
    ds.clickHouseUid,
    ds.logsUid,
    ds.isLogsEnvSpecific,
    browserService,
    sessionId,
    environment,
    fromMs,
    toMs,
    labelOverrides,
  ]);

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

  return (
    <Stack direction="column" gap={2}>
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <Button size="sm" variant="secondary" icon="arrow-left" onClick={onBack}>
            Back to sessions
          </Button>
          <Text element="h3" variant="h3">
            Session {sessionId}
          </Text>
          {session?.browser && <Badge text={[session.browser, session.os].filter(Boolean).join(' / ')} color="blue" />}
          {session?.appVersion && <Badge text={session.appVersion} color="darkgrey" />}
          {session?.userEmail && <Badge text={session.userEmail} color="purple" />}
        </div>
        {tracesExploreUrl && (
          <LinkButton href={tracesExploreUrl} size="sm" variant="secondary" icon="compass">
            View session traces in Explore
          </LinkButton>
        )}
      </div>

      <div className={styles.card}>
        <Text element="h4" variant="h4">
          Session Replay
        </Text>
        <div className={styles.sectionBody}>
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

      <div className={styles.card}>
        <Text element="h4" variant="h4">
          Session Events ({events?.length ?? 0})
        </Text>
        <div className={styles.sectionBody}>
          {eventsLoading ? (
            <span>
              <Spinner inline /> Loading session events…
            </span>
          ) : !events || events.length === 0 ? (
            <div className={styles.muted}>No session events or spans found in the selected time range.</div>
          ) : (
            <div className={styles.timeline}>
              {events.map((ev, i) => (
                <div key={`${ev.timestamp}-${i}`} className={styles.eventRow}>
                  <span className={styles.ts}>{ev.timestamp}</span>
                  <Badge text={ev.name} color={ev.isError ? 'red' : 'darkgrey'} />
                  <span className={styles.detail}>{ev.detail}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Stack>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  header: css`
    display: flex;
    align-items: center;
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
  card: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(2)};
  `,
  sectionBody: css`
    margin-top: ${theme.spacing(1.5)};
  `,
  muted: css`
    color: ${theme.colors.text.secondary};
  `,
  timeline: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(0.75)};
    max-height: 360px;
    overflow-y: auto;
  `,
  eventRow: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    font-size: ${theme.typography.sm.fontSize};
    padding: ${theme.spacing(0.5, 0)};
    border-bottom: 1px solid ${theme.colors.border.weak};
  `,
  ts: css`
    font-family: ${theme.typography.fontFamilyMonospace};
    color: ${theme.colors.text.secondary};
    white-space: nowrap;
  `,
  detail: css`
    color: ${theme.colors.text.primary};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
});
