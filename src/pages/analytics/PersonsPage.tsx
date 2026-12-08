import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import {
  Badge,
  Button,
  Drawer,
  Icon,
  IconButton,
  Input,
  LinkButton,
  RadioButtonGroup,
  Stack,
  Text,
  useStyles2,
} from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { useSearchParams } from 'react-router-dom';
import { getPersonDetail, searchPersons } from '../../api/productAnalytics';
import { AnalyticsFilterBar } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { AnalyticsPanelCard } from '../../components/analytics/AnalyticsWorkbench';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import { formatEventTimestamp, truncateId } from '../../components/analytics/analyticsFormatters';
import { buildPersonDetailSummary } from './personTimeline';
import { PLUGIN_BASE_URL } from '../../constants';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';
import { useUrlParams } from '../../utils/useUrlState';

function PersonsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const [searchParams] = useSearchParams();
  const setUrlParams = useUrlParams();
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();

  const initialQ = searchParams.get('q') ?? '';
  const droppedStep = searchParams.get('dropped_step');
  const eventFilter = searchParams.get('event') ?? '';
  const [queryInput, setQueryInput] = useState(initialQ);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerView, setDrawerView] = useState<'timeline' | 'table'>('timeline');

  const canQuery = !capsLoading && analyticsCap?.available !== false;

  const { data, loading, error, refetch } = useFetch(
    () => searchPersons(initialQ, fromMs, toMs, eventFilter || undefined),
    [initialQ, eventFilter, fromMs, toMs],
    { skip: !canQuery }
  );

  const {
    data: detailData,
    loading: detailLoading,
    error: detailError,
  } = useFetch(() => getPersonDetail(selectedId ?? '', fromMs, toMs), [selectedId, fromMs, toMs], {
    skip: !selectedId,
  });

  const selectedRow = useMemo(() => {
    if (!selectedId || !data) {
      return null;
    }
    return data.rows.find((r) => String(r[0] ?? '') === selectedId) ?? null;
  }, [data, selectedId]);

  const detailSummary = useMemo(() => {
    if (!detailData || detailData.rows.length === 0) {
      return null;
    }
    return buildPersonDetailSummary(detailData.columns, detailData.rows);
  }, [detailData]);

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setUrlParams({ q: queryInput.trim() || null }, { replace: true });
  };

  const defaultService = caps?.services?.[0];

  const searchControls = (
    <Stack direction="row" gap={1} alignItems="center" justifyContent="space-between" wrap="wrap">
      <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
        <form onSubmit={onSearch} className={styles.searchForm}>
          <Input
            width={32}
            value={queryInput}
            placeholder="Search distinct_id or anon_id..."
            onChange={(e) => setQueryInput(e.currentTarget.value)}
          />
          <Button type="submit" size="sm" variant="secondary">
            Search
          </Button>
        </form>
        {(droppedStep || eventFilter) && (
          <span className={styles.contextPill}>
            <span>
              {droppedStep ? `Funnel step ${droppedStep}` : 'Event'}
              {eventFilter ? `: ${eventFilter}` : ''}
            </span>
            <IconButton
              name="times"
              size="sm"
              tooltip="Clear funnel filter"
              onClick={() => setUrlParams({ dropped_step: null, event: null }, { replace: true })}
            />
          </span>
        )}
      </Stack>
    </Stack>
  );

  const body = (
    <>
      {!embedded && (
        <div className={styles.header}>
          <h2>Persons</h2>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading} />
        </div>
      )}
      <div className={styles.toolbar}>{searchControls}</div>

      {loading && <PanelSkeleton height={280} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <AnalyticsPanelCard title="Persons" actions={<SqlPreviewButton sql={data?.meta?.sql} />}>
          <AnalyticsTable
            rows={data.rows}
            columns={[
              {
                id: 'distinct_id',
                label: 'Person ID',
                render: (row: unknown[]) => {
                  const pid = String(row[0] ?? '');
                  return (
                    <button type="button" className={styles.linkBtn} onClick={() => setSelectedId(pid)}>
                      {pid}
                    </button>
                  );
                },
              },
              {
                id: 'first_seen',
                label: 'First seen',
                render: (row: unknown[]) => {
                  const ts = formatEventTimestamp(row[1]);
                  return (
                    <span className={styles.nowrap} title={ts.title}>
                      {ts.label}
                    </span>
                  );
                },
              },
              {
                id: 'last_seen',
                label: 'Last seen',
                render: (row: unknown[]) => {
                  const ts = formatEventTimestamp(row[2]);
                  return (
                    <span className={styles.nowrap} title={ts.title}>
                      {ts.label}
                    </span>
                  );
                },
              },
              {
                id: 'events',
                label: 'Events',
                render: (row: unknown[]) => <span className={styles.num}>{Number(row[3] ?? 0).toLocaleString()}</span>,
              },
              {
                id: 'session',
                label: 'Last session',
                render: (row: unknown[]) => {
                  const sid = String(row[4] ?? '');
                  if (!sid) {
                    return '';
                  }
                  if (defaultService) {
                    return (
                      <LinkButton
                        href={`${PLUGIN_BASE_URL}/frontend/_/${encodeURIComponent(defaultService)}?tab=sessions&sessionId=${encodeURIComponent(sid)}`}
                        size="sm"
                        variant="secondary"
                      >
                        Replay {sid.slice(0, 8)}
                      </LinkButton>
                    );
                  }
                  return sid;
                },
              },
            ]}
            keyField={(row: unknown[]) => String(row[0] ?? '')}
          />
        </AnalyticsPanelCard>
      )}

      {selectedId && (
        <Drawer title={`Person: ${selectedId}`} size="lg" onClose={() => setSelectedId(null)}>
          {(selectedRow || detailSummary) && (
            <div className={styles.summaryCard}>
              <div className={styles.metaGrid}>
                <div>
                  <Text variant="bodySmall" color="secondary">
                    Person ID
                  </Text>
                  <div className={styles.metaValue}>{selectedId}</div>
                </div>
                <div>
                  <Text variant="bodySmall" color="secondary">
                    Events
                  </Text>
                  <div className={styles.metaValue}>
                    {(detailSummary ? detailSummary.totalEvents : Number(selectedRow?.[3] ?? 0)).toLocaleString()}
                  </div>
                </div>
                <div>
                  <Text variant="bodySmall" color="secondary">
                    First seen
                  </Text>
                  <div
                    className={styles.metaValue}
                    title={formatEventTimestamp(detailSummary?.firstSeenMs ?? selectedRow?.[1]).title}
                  >
                    {formatEventTimestamp(detailSummary?.firstSeenMs ?? selectedRow?.[1]).label}
                  </div>
                </div>
                <div>
                  <Text variant="bodySmall" color="secondary">
                    Last seen
                  </Text>
                  <div
                    className={styles.metaValue}
                    title={formatEventTimestamp(detailSummary?.lastSeenMs ?? selectedRow?.[2]).title}
                  >
                    {formatEventTimestamp(detailSummary?.lastSeenMs ?? selectedRow?.[2]).label}
                  </div>
                </div>
              </div>
              {detailSummary && (
                <div className={styles.identityChips}>
                  {detailSummary.sessionCount > 0 && (
                    <Badge
                      text={`${detailSummary.sessionCount} session${detailSummary.sessionCount === 1 ? '' : 's'}`}
                      color="blue"
                    />
                  )}
                  {detailSummary.platforms.map((p) => (
                    <Badge key={p} text={p} color={p === 'web' ? 'green' : 'purple'} />
                  ))}
                  {detailSummary.envs.map((e) => (
                    <Badge key={e} text={e} color="darkgrey" />
                  ))}
                  {detailSummary.anonIds.map((id) => {
                    const t = truncateId(id);
                    return <Badge key={id} text={`anon: ${t.short}`} color="darkgrey" tooltip={t.full} />;
                  })}
                </div>
              )}
            </div>
          )}
          {detailLoading && <PanelSkeleton height={200} />}
          {!detailLoading && detailError && <AnalyticsEmptyState analyticsCap={analyticsCap} message={detailError} />}
          {!detailLoading && !detailError && (!detailData || detailData.rows.length === 0) && (
            <AnalyticsEmptyState analyticsCap={analyticsCap} />
          )}
          {detailData && detailData.rows.length > 0 && detailSummary && (
            <>
              <div className={styles.drawerToolbar}>
                <Text variant="h5">Activity</Text>
                <RadioButtonGroup
                  size="sm"
                  options={[
                    { label: 'Timeline', value: 'timeline' },
                    { label: 'Table', value: 'table' },
                  ]}
                  value={drawerView}
                  onChange={(v) => setDrawerView((v as 'timeline' | 'table') ?? 'timeline')}
                />
              </div>

              {drawerView === 'timeline' ? (
                <div className={styles.sessionList}>
                  {detailSummary.sessions.map((group) => (
                    <div key={group.sessionId || 'no-session'} className={styles.sessionCard}>
                      <div className={styles.sessionHeader}>
                        <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
                          <Icon name={group.sessionId ? 'monitor' : 'cube'} size="sm" />
                          <span className={styles.sessionTitle}>
                            {group.sessionId ? `Session ${truncateId(group.sessionId).short}` : 'Server / no session'}
                          </span>
                          <Badge
                            text={`${group.events.length} event${group.events.length === 1 ? '' : 's'}`}
                            color="darkgrey"
                          />
                          {group.platforms.map((p) => (
                            <Badge key={p} text={p} color={p === 'web' ? 'green' : 'purple'} />
                          ))}
                        </Stack>
                        {group.sessionId && defaultService && (
                          <LinkButton
                            href={`${PLUGIN_BASE_URL}/frontend/_/${encodeURIComponent(defaultService)}?tab=sessions&sessionId=${encodeURIComponent(group.sessionId)}`}
                            size="sm"
                            variant="secondary"
                            icon="play"
                          >
                            Replay
                          </LinkButton>
                        )}
                      </div>
                      <div className={styles.timelineRail}>
                        {group.events.map((ev, idx) => (
                          <div key={`${ev.event}-${idx}`} className={styles.timelineRow}>
                            <span className={styles.timelineDot} />
                            <div className={styles.timelineBody}>
                              <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
                                <Badge
                                  text={ev.event}
                                  color={ev.event.includes('error') || ev.event.includes('exception') ? 'red' : 'blue'}
                                />
                                <span className={styles.timelineDelta}>{ev.deltaLabel}</span>
                              </Stack>
                              <span className={styles.timelineTime} title={ev.tsFormatted.title}>
                                {ev.tsFormatted.label}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <AnalyticsTable
                  rows={detailData.rows}
                  columns={detailData.columns.map((col, idx) => ({
                    id: col,
                    label: col === 'ts' ? 'Time' : col,
                    render: (r: unknown[]) => {
                      const val = r[idx];
                      if (col === 'ts') {
                        const ts = formatEventTimestamp(val);
                        return (
                          <span className={styles.nowrap} title={ts.title}>
                            {ts.label}
                          </span>
                        );
                      }
                      if (col === 'resolved_id' || col === 'anon_id' || col === 'session_id') {
                        const id = truncateId(val);
                        return (
                          <code className={styles.nowrap} title={id.full}>
                            {id.short}
                          </code>
                        );
                      }
                      return String(val ?? '');
                    },
                  }))}
                  keyField={(r: unknown[], idx: number) => `${String(r[0])}-${idx}`}
                />
              )}
            </>
          )}
        </Drawer>
      )}
    </>
  );

  if (embedded) {
    return body;
  }

  return <PluginPage layout={PageLayoutType.Canvas}>{body}</PluginPage>;
}

const getStyles = (theme: GrafanaTheme2) => ({
  header: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: ${theme.spacing(2)};
  `,
  toolbar: css`
    margin-bottom: ${theme.spacing(2)};
  `,
  searchForm: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
  `,
  contextPill: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
    padding: ${theme.spacing(0.25, 0.75)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  linkBtn: css`
    background: none;
    border: none;
    padding: 0;
    color: ${theme.colors.text.link};
    cursor: pointer;
    text-align: left;
    &:hover {
      text-decoration: underline;
    }
  `,
  num: css`
    font-variant-numeric: tabular-nums;
  `,
  nowrap: css`
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  `,
  summaryCard: css`
    padding: ${theme.spacing(1.5)};
    margin-bottom: ${theme.spacing(2)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
  `,
  metaGrid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: ${theme.spacing(1.5)};
  `,
  identityChips: css`
    display: flex;
    flex-wrap: wrap;
    gap: ${theme.spacing(0.75)};
    margin-top: ${theme.spacing(1.5)};
    padding-top: ${theme.spacing(1)};
    border-top: 1px solid ${theme.colors.border.weak};
  `,
  drawerToolbar: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: ${theme.spacing(1.5)};
  `,
  sessionList: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1.5)};
  `,
  sessionCard: css`
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.primary};
    padding: ${theme.spacing(1.5)};
  `,
  sessionHeader: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${theme.spacing(1)};
    margin-bottom: ${theme.spacing(1.25)};
  `,
  sessionTitle: css`
    font-weight: ${theme.typography.fontWeightMedium};
    font-family: ${theme.typography.fontFamilyMonospace};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  timelineRail: css`
    border-left: 2px solid ${theme.colors.border.medium};
    margin-left: ${theme.spacing(1)};
    padding-left: ${theme.spacing(2)};
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
  `,
  timelineRow: css`
    position: relative;
  `,
  timelineDot: css`
    position: absolute;
    left: calc(-${theme.spacing(2)} - 5px);
    top: 6px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: ${theme.colors.primary.main};
  `,
  timelineBody: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${theme.spacing(1)};
  `,
  timelineDelta: css`
    font-family: ${theme.typography.fontFamilyMonospace};
    font-size: ${theme.typography.bodySmall.fontSize};
    color: ${theme.colors.text.secondary};
  `,
  timelineTime: css`
    font-variant-numeric: tabular-nums;
    font-size: ${theme.typography.bodySmall.fontSize};
    color: ${theme.colors.text.secondary};
    white-space: nowrap;
  `,
  metaValue: css`
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
  `,
});

export default PersonsPage;
