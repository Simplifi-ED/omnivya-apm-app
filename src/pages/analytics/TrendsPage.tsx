import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Button, Combobox, InlineField, Stack, Switch, useStyles2 } from '@grafana/ui';
import { FieldType, GrafanaTheme2, LoadingState, PageLayoutType, toDataFrame } from '@grafana/data';
import { EmbeddedScene, PanelBuilders, SceneDataNode, SceneFlexItem, SceneFlexLayout } from '@grafana/scenes';
import { css } from '@emotion/css';
import { queryTrends, TrendSeriesSpec } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { EventPicker } from '../../components/analytics/EventPicker';
import { PropPicker } from '../../components/analytics/PropPicker';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';

const INTERVAL_OPTIONS = [
  { label: 'Hour', value: 'hour' },
  { label: 'Day', value: 'day' },
  { label: 'Week', value: 'week' },
  { label: 'Month', value: 'month' },
] as const;

const MATH_OPTIONS = [
  { label: 'Total events', value: 'total' },
  { label: 'Unique users', value: 'unique_users' },
  { label: 'Per user', value: 'per_user' },
] as const;

function TrendsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform } = useAnalyticsGlobalFilters();

  const [event, setEvent] = useState('page_viewed');
  const [math, setMath] = useState<TrendSeriesSpec['math']>('total');
  const [interval, setInterval] = useState<'hour' | 'day' | 'week' | 'month'>('day');
  const [breakdown, setBreakdown] = useState('');
  const [comparePrevious, setComparePrevious] = useState(false);
  const [tableView, setTableView] = useState(false);

  const canQuery = !capsLoading && analyticsCap?.available !== false && Boolean(event);

  const { data, loading, error, refetch } = useFetch(
    () =>
      queryTrends(fromMs, toMs, {
        series: [{ event, math }],
        interval,
        breakdown: breakdown || undefined,
        environment: environment || undefined,
        platform: platform || undefined,
        comparePrevious,
      }),
    [fromMs, toMs, event, math, interval, breakdown, environment, platform, comparePrevious],
    { skip: !canQuery }
  );

  const scene = useMemo(() => {
    if (!data || data.rows.length === 0) {
      return null;
    }
    const grouped = new Map<string, { t: number[]; v: number[] }>();
    for (const row of data.rows) {
      const seriesName = String(row[0] ?? event);
      const ts = new Date(String(row[1])).getTime();
      const bd = String(row[2] ?? '');
      const val = Number(row[3] ?? 0);
      const label = bd ? `${seriesName} (${bd})` : seriesName;
      const bucket = grouped.get(label) ?? { t: [], v: [] };
      bucket.t.push(ts);
      bucket.v.push(val);
      grouped.set(label, bucket);
    }
    const series = [...grouped.entries()].map(([name, pts]) =>
      toDataFrame({
        name,
        fields: [
          { name: 'Time', type: FieldType.time, values: pts.t },
          { name: name, type: FieldType.number, values: pts.v },
        ],
      })
    );
    const dataNode = new SceneDataNode({
      data: {
        state: LoadingState.Done,
        series,
        timeRange: undefined as any,
      },
    });
    return new EmbeddedScene({
      body: new SceneFlexLayout({
        direction: 'column',
        children: [
          new SceneFlexItem({
            height: 320,
            body: PanelBuilders.timeseries().setTitle(`${event} (${math})`).setData(dataNode).build(),
          }),
        ],
      }),
    });
  }, [data, event, math]);

  const controls = (
    <Stack direction="row" gap={1} alignItems="center" wrap="wrap" justifyContent="space-between">
      <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
        <InlineField label="Event" transparent>
          <EventPicker value={event} onChange={setEvent} />
        </InlineField>
        <InlineField label="Math" transparent>
          <Combobox
            options={[...MATH_OPTIONS]}
            value={math}
            onChange={(v) => setMath((v?.value as TrendSeriesSpec['math']) ?? 'total')}
            width={18}
          />
        </InlineField>
        <InlineField label="Interval" transparent>
          <Combobox
            options={[...INTERVAL_OPTIONS]}
            value={interval}
            onChange={(v) => setInterval((v?.value as typeof interval) ?? 'day')}
            width={14}
          />
        </InlineField>
        <InlineField label="Breakdown" transparent>
          <PropPicker eventName={event} value={breakdown} onChange={setBreakdown} />
        </InlineField>
        <Switch
          label="Compare previous"
          value={comparePrevious}
          onChange={(e) => setComparePrevious(e.currentTarget.checked)}
        />
        <Button size="sm" variant="secondary" onClick={refetch}>
          Run
        </Button>
      </Stack>
      <Stack direction="row" gap={1.5} alignItems="center">
        <Switch label="Table view" value={tableView} onChange={(e) => setTableView(e.currentTarget.checked)} />
        <SqlPreviewButton sql={data?.meta?.sql} />
      </Stack>
    </Stack>
  );

  const body = (
    <>
      {embedded ? (
        <div className={styles.controlsBox}>{controls}</div>
      ) : (
        <>
          <div className={styles.header}>
            <h2>Trends</h2>
            <div className={styles.actions}>
              <Switch label="Table view" value={tableView} onChange={(e) => setTableView(e.currentTarget.checked)} />
              <SqlPreviewButton sql={data?.meta?.sql} />
            </div>
          </div>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading}>
            {controls}
          </AnalyticsFilterBar>
        </>
      )}

      {loading && <PanelSkeleton height={320} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <>
          {!tableView && scene && (
            <div className={styles.panelBox}>
              <scene.Component model={scene} />
            </div>
          )}
          <div className={styles.tableBox}>
            <AnalyticsTable
              rows={data.rows}
              columns={data.columns.map((col, idx) => ({
                id: col,
                label: col,
                render: (row: unknown[]) => String(row[idx] ?? ''),
              }))}
              keyField={(row: unknown[]) => `${row[0]}-${row[1]}-${row[2]}`}
            />
          </div>
        </>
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
  actions: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1.5)};
  `,
  controlsBox: css`
    margin-bottom: ${theme.spacing(2)};
  `,
  panelBox: css`
    margin-bottom: ${theme.spacing(2)};
  `,
  tableBox: css`
    margin-top: ${theme.spacing(2)};
  `,
});

export default TrendsPage;
