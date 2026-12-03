import React, { useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Badge, Drawer, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { getAnalyticsEventProps, getAnalyticsEventSample, listAnalyticsEvents } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { REGISTERED_EVENT_SET } from '../../utils/eventsRegistry';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';

function EventsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform } = useAnalyticsGlobalFilters();
  const [selectedEvent, setSelectedEvent] = useState<string | null>(null);

  const canQuery = !capsLoading && analyticsCap?.available !== false;

  const { data, loading, error, refetch } = useFetch(
    () => listAnalyticsEvents(environment || undefined, platform || undefined),
    [environment, platform],
    { skip: !canQuery }
  );

  const { data: sampleData, loading: sampleLoading } = useFetch(
    () => getAnalyticsEventSample(selectedEvent ?? '', fromMs, toMs, environment || undefined, platform || undefined),
    [selectedEvent, fromMs, toMs, environment, platform],
    { skip: !selectedEvent }
  );

  const { data: propsData } = useFetch(
    () => getAnalyticsEventProps(selectedEvent ?? '', fromMs, toMs),
    [selectedEvent, fromMs, toMs],
    { skip: !selectedEvent }
  );

  const body = (
    <>
      {!embedded && (
        <>
          <div className={styles.header}>
            <h2>Events Explorer</h2>
            <SqlPreviewButton sql={data?.meta?.sql} />
          </div>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading} />
        </>
      )}

      {embedded && data?.meta?.sql && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
          <SqlPreviewButton sql={data?.meta?.sql} />
        </div>
      )}

      {loading && <PanelSkeleton height={280} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <AnalyticsTable
          rows={data.rows}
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
            { id: 'count_24h', label: '24h', render: (row: unknown[]) => String(row[1] ?? 0) },
            { id: 'count_7d', label: '7d', render: (row: unknown[]) => String(row[2] ?? 0) },
            { id: 'users', label: 'Unique users', render: (row: unknown[]) => String(row[3] ?? 0) },
            { id: 'last_seen', label: 'Last seen', render: (row: unknown[]) => String(row[4] ?? '') },
          ]}
          keyField={(row: unknown[]) => String(row[0] ?? '')}
        />
      )}

      {selectedEvent && (
        <Drawer title={`Event: ${selectedEvent}`} size="lg" onClose={() => setSelectedEvent(null)}>
          {sampleLoading && <PanelSkeleton height={200} />}
          {propsData && propsData.rows.length > 0 && (
            <div className={styles.drawerSection}>
              <h4>Top Properties</h4>
              <AnalyticsTable
                rows={propsData.rows}
                columns={[
                  { id: 'key', label: 'Property', render: (r: unknown[]) => String(r[0] ?? '') },
                  { id: 'count', label: 'Count', render: (r: unknown[]) => String(r[1] ?? 0) },
                  { id: 'values', label: 'Sample values', render: (r: unknown[]) => JSON.stringify(r[2] ?? []) },
                ]}
                keyField={(r: unknown[]) => String(r[0] ?? '')}
              />
            </div>
          )}
          {sampleData && sampleData.rows.length > 0 && (
            <div className={styles.drawerSection}>
              <h4>Recent Sample Rows (Last 50)</h4>
              <AnalyticsTable
                rows={sampleData.rows}
                columns={sampleData.columns.map((col, idx) => ({
                  id: col,
                  label: col,
                  render: (r: unknown[]) =>
                    typeof r[idx] === 'object' && r[idx] !== null ? JSON.stringify(r[idx]) : String(r[idx] ?? ''),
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
  drawerSection: css`
    margin-bottom: ${theme.spacing(3)};
  `,
});

export default EventsPage;
