import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Badge, Drawer, Input, RadioButtonGroup, Stack, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { getAnalyticsEventProps, getAnalyticsEventSample, listAnalyticsEvents } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { AnalyticsPanelCard } from '../../components/analytics/AnalyticsWorkbench';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import {
  formatEventTimestamp,
  parsePropsEntries,
  parseStringArray,
  truncateId,
} from '../../components/analytics/analyticsFormatters';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { REGISTERED_EVENT_SET } from '../../utils/eventsRegistry';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';

const REGISTRY_FILTERS = [
  { label: 'All', value: 'all' },
  { label: 'Registered', value: 'registered' },
  { label: 'Unregistered', value: 'unregistered' },
] as const;

type RegistryFilter = 'all' | 'registered' | 'unregistered';

function EventsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform } = useAnalyticsGlobalFilters();
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [registryFilter, setRegistryFilter] = useState<RegistryFilter>('all');

  const canQuery = !capsLoading && analyticsCap?.available !== false;

  const { data, loading, error, refetch } = useFetch(
    () => listAnalyticsEvents(environment || undefined, platform || undefined),
    [environment, platform],
    { skip: !canQuery }
  );

  const {
    data: sampleData,
    loading: sampleLoading,
    error: sampleError,
  } = useFetch(
    () => getAnalyticsEventSample(selectedEvent ?? '', fromMs, toMs, environment || undefined, platform || undefined),
    [selectedEvent, fromMs, toMs, environment, platform],
    { skip: !selectedEvent }
  );

  const {
    data: propsData,
    loading: propsLoading,
    error: propsError,
  } = useFetch(() => getAnalyticsEventProps(selectedEvent ?? '', fromMs, toMs), [selectedEvent, fromMs, toMs], {
    skip: !selectedEvent,
  });

  const filteredRows = useMemo(() => {
    if (!data?.rows) {
      return [];
    }
    const q = search.trim().toLowerCase();
    return data.rows.filter((row) => {
      const name = String(row[0] ?? '');
      if (q && !name.toLowerCase().includes(q)) {
        return false;
      }
      if (registryFilter === 'registered') {
        return REGISTERED_EVENT_SET.has(name);
      }
      if (registryFilter === 'unregistered') {
        return !REGISTERED_EVENT_SET.has(name);
      }
      return true;
    });
  }, [data, search, registryFilter]);

  const body = (
    <>
      {!embedded && (
        <>
          <div className={styles.header}>
            <h2>Events Explorer</h2>
            <AnalyticsFilterBar onRefresh={refetch} isLoading={loading} />
          </div>
        </>
      )}

      <div className={styles.toolbar}>
        <Stack direction="row" gap={1} alignItems="center" justifyContent="space-between" wrap="wrap">
          <Input
            width={32}
            value={search}
            placeholder="Search events..."
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          <RadioButtonGroup
            size="sm"
            options={[...REGISTRY_FILTERS]}
            value={registryFilter}
            onChange={(v) => setRegistryFilter(v ?? 'all')}
          />
        </Stack>
      </div>

      {loading && <PanelSkeleton height={280} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <AnalyticsPanelCard title="Event definitions" actions={<SqlPreviewButton sql={data?.meta?.sql} />}>
          <AnalyticsTable
            rows={filteredRows}
            columns={[
              {
                id: 'event',
                label: 'Event',
                render: (row: unknown[]) => {
                  const name = String(row[0] ?? '');
                  return (
                    <button type="button" className={styles.linkBtn} onClick={() => setSelectedEvent(name)}>
                      {name}
                    </button>
                  );
                },
              },
              {
                id: 'status',
                label: 'Registry',
                render: (row: unknown[]) => {
                  const name = String(row[0] ?? '');
                  return REGISTERED_EVENT_SET.has(name) ? (
                    <Badge text="Registered" color="green" />
                  ) : (
                    <Badge text="Unregistered" color="orange" />
                  );
                },
              },
              {
                id: 'count_24h',
                label: '24h',
                render: (row: unknown[]) => <span className={styles.num}>{Number(row[1] ?? 0).toLocaleString()}</span>,
              },
              {
                id: 'count_7d',
                label: '7d',
                render: (row: unknown[]) => <span className={styles.num}>{Number(row[2] ?? 0).toLocaleString()}</span>,
              },
              {
                id: 'users',
                label: 'Unique users',
                render: (row: unknown[]) => <span className={styles.num}>{Number(row[3] ?? 0).toLocaleString()}</span>,
              },
              {
                id: 'last_seen',
                label: 'Last seen',
                render: (row: unknown[]) => {
                  const ts = formatEventTimestamp(row[4]);
                  return (
                    <span className={styles.nowrap} title={ts.title}>
                      {ts.label}
                    </span>
                  );
                },
              },
            ]}
            keyField={(row: unknown[]) => String(row[0] ?? '')}
          />
        </AnalyticsPanelCard>
      )}

      {selectedEvent && (
        <Drawer title={`Event: ${selectedEvent}`} size="lg" onClose={() => setSelectedEvent(null)}>
          {(sampleLoading || propsLoading) && <PanelSkeleton height={200} />}
          {!(sampleLoading || propsLoading) && (sampleError || propsError) && (
            <AnalyticsEmptyState analyticsCap={analyticsCap} message={sampleError || propsError || undefined} />
          )}
          {!(sampleLoading || propsLoading) &&
            !sampleError &&
            !propsError &&
            (!propsData || propsData.rows.length === 0) &&
            (!sampleData || sampleData.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}
          {propsData && propsData.rows.length > 0 && (
            <div className={styles.drawerSection}>
              <h4 className={styles.sectionTitle}>Top Properties</h4>
              <AnalyticsTable
                rows={propsData.rows}
                columns={[
                  {
                    id: 'key',
                    label: 'Property',
                    render: (r: unknown[]) => <code className={styles.propKey}>{String(r[0] ?? '')}</code>,
                  },
                  {
                    id: 'count',
                    label: 'Count',
                    render: (r: unknown[]) => <span className={styles.num}>{Number(r[1] ?? 0).toLocaleString()}</span>,
                  },
                  {
                    id: 'values',
                    label: 'Sample values',
                    render: (r: unknown[]) => {
                      const vals = parseStringArray(r[2]);
                      if (vals.length === 0) {
                        return <span className={styles.muted}>—</span>;
                      }
                      return (
                        <div className={styles.chipList}>
                          {vals.map((val, idx) => (
                            <span key={`${val}-${idx}`} className={styles.valueChip} title={val}>
                              {val}
                            </span>
                          ))}
                        </div>
                      );
                    },
                  },
                ]}
                keyField={(r: unknown[]) => String(r[0] ?? '')}
              />
            </div>
          )}
          {sampleData && sampleData.rows.length > 0 && (
            <div className={styles.drawerSection}>
              <h4 className={styles.sectionTitle}>Recent Sample Rows (Last 50)</h4>
              <AnalyticsTable
                rows={sampleData.rows}
                columns={sampleData.columns
                  .map((col, idx) => ({ col, idx }))
                  .filter(({ col }) => col !== 'event')
                  .map(({ col, idx }) => ({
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
                      if (col === 'distinct_id' || col === 'anon_id' || col === 'session_id') {
                        const id = truncateId(val);
                        return (
                          <code className={styles.idCell} title={id.full}>
                            {id.short}
                          </code>
                        );
                      }
                      if (col === 'platform' || col === 'env') {
                        const str = String(val ?? '');
                        return str ? <Badge text={str} color="blue" /> : <span className={styles.muted}>—</span>;
                      }
                      if (col === 'props') {
                        const entries = parsePropsEntries(val);
                        if (entries.length === 0) {
                          return <span className={styles.muted}>—</span>;
                        }
                        return (
                          <div className={styles.chipList}>
                            {entries.map(([k, v]) => (
                              <span key={k} className={styles.propChip} title={`${k}: ${v}`}>
                                <span className={styles.propChipKey}>{k}:</span> {v}
                              </span>
                            ))}
                          </div>
                        );
                      }
                      return typeof val === 'object' && val !== null ? JSON.stringify(val) : String(val ?? '');
                    },
                  }))}
                keyField={(r: unknown[], idx: number) => `${String(r[0])}-${idx}`}
              />
            </div>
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
  muted: css`
    color: ${theme.colors.text.disabled};
  `,
  sectionTitle: css`
    margin-bottom: ${theme.spacing(1.5)};
    font-size: ${theme.typography.h5.fontSize};
    font-weight: ${theme.typography.h5.fontWeight};
  `,
  propKey: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    white-space: nowrap;
  `,
  idCell: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    white-space: nowrap;
  `,
  chipList: css`
    display: flex;
    flex-wrap: wrap;
    gap: ${theme.spacing(0.5)};
    max-width: 440px;
  `,
  valueChip: css`
    display: inline-block;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 2px ${theme.spacing(0.75)};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    font-family: ${theme.typography.fontFamilyMonospace};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  propChip: css`
    display: inline-block;
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 2px ${theme.spacing(0.75)};
    border-radius: ${theme.shape.radius.default};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    font-size: ${theme.typography.bodySmall.fontSize};
  `,
  propChipKey: css`
    color: ${theme.colors.text.secondary};
    font-weight: ${theme.typography.fontWeightMedium};
  `,
  drawerSection: css`
    margin-bottom: ${theme.spacing(3)};
  `,
});

export default EventsPage;
