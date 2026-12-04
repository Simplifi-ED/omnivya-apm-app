import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Button, Drawer, IconButton, Input, LinkButton, Stack, Text, useStyles2 } from '@grafana/ui';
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
                        href={`${PLUGIN_BASE_URL}/services/_/${encodeURIComponent(defaultService)}?tab=frontend&sessionId=${encodeURIComponent(sid)}`}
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
          {selectedRow && (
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
                <div className={styles.metaValue}>{Number(selectedRow[3] ?? 0).toLocaleString()}</div>
              </div>
              <div>
                <Text variant="bodySmall" color="secondary">
                  First seen
                </Text>
                <div className={styles.metaValue} title={formatEventTimestamp(selectedRow[1]).title}>
                  {formatEventTimestamp(selectedRow[1]).label}
                </div>
              </div>
              <div>
                <Text variant="bodySmall" color="secondary">
                  Last seen
                </Text>
                <div className={styles.metaValue} title={formatEventTimestamp(selectedRow[2]).title}>
                  {formatEventTimestamp(selectedRow[2]).label}
                </div>
              </div>
            </div>
          )}
          {detailLoading && <PanelSkeleton height={200} />}
          {!detailLoading && detailError && <AnalyticsEmptyState analyticsCap={analyticsCap} message={detailError} />}
          {!detailLoading && !detailError && (!detailData || detailData.rows.length === 0) && (
            <AnalyticsEmptyState analyticsCap={analyticsCap} />
          )}
          {detailData && detailData.rows.length > 0 && (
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
  metaGrid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: ${theme.spacing(1.5)};
    padding: ${theme.spacing(1.5)};
    margin-bottom: ${theme.spacing(2)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
  `,
  metaValue: css`
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
  `,
});

export default PersonsPage;
