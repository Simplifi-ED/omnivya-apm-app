import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Button, Checkbox, Combobox, Field, IconButton, RadioButtonGroup, Stack, Text, useStyles2 } from '@grafana/ui';
import { FieldType, GrafanaTheme2, LoadingState, PageLayoutType, toDataFrame } from '@grafana/data';
import { EmbeddedScene, PanelBuilders, SceneDataNode, SceneFlexItem, SceneFlexLayout } from '@grafana/scenes';
import { css } from '@emotion/css';
import { queryTrends, TrendSeriesSpec } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { AnalyticsPanelCard, AnalyticsWorkbench } from '../../components/analytics/AnalyticsWorkbench';
import { EventPicker } from '../../components/analytics/EventPicker';
import { PropPicker } from '../../components/analytics/PropPicker';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import { formatEventTimestamp, parseTimestampMs } from '../../components/analytics/analyticsFormatters';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { toTimeRange, useTimeRange } from '../../utils/timeRange';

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

const VIEW_MODES = [
  { label: 'Line', value: 'line' },
  { label: 'Bar', value: 'bar' },
  { label: 'Table', value: 'table' },
] as const;

type TrendViewMode = 'line' | 'bar' | 'table';

function TrendsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform, filters } = useAnalyticsGlobalFilters();

  const [seriesSpecs, setSeriesSpecs] = useState<TrendSeriesSpec[]>([{ event: 'page_viewed', math: 'total' }]);
  const [interval, setInterval] = useState<'hour' | 'day' | 'week' | 'month'>('day');
  const [breakdown, setBreakdown] = useState('');
  const [comparePrevious, setComparePrevious] = useState(false);
  const [viewMode, setViewMode] = useState<TrendViewMode>('line');

  const primaryEvent = seriesSpecs[0]?.event ?? 'page_viewed';
  const canQuery = !capsLoading && analyticsCap?.available !== false && seriesSpecs.length > 0 && Boolean(primaryEvent);

  const { data, loading, error, refetch } = useFetch(
    () =>
      queryTrends(fromMs, toMs, {
        series: seriesSpecs,
        interval,
        breakdown: breakdown || undefined,
        environment: environment || undefined,
        platform: platform || undefined,
        filters: filters.length > 0 ? filters : undefined,
        comparePrevious,
      }),
    [fromMs, toMs, seriesSpecs, interval, breakdown, environment, platform, filters, comparePrevious],
    { skip: !canQuery }
  );

  const summary = useMemo(() => {
    if (!data || data.rows.length === 0) {
      return null;
    }
    const totals = new Map<string, number>();
    const timestamps = new Set<string>();
    for (const row of data.rows) {
      const name = String(row[0] ?? primaryEvent);
      timestamps.add(String(row[1] ?? ''));
      totals.set(name, (totals.get(name) ?? 0) + Number(row[3] ?? 0));
    }
    const entries = [...totals.entries()];
    const primaryTotal = entries[0]?.[1] ?? 0;
    const bucketCount = Math.max(1, timestamps.size);
    return {
      primaryLabel: entries[0]?.[0] ?? primaryEvent,
      primaryTotal,
      secondaryLabel: entries[1]?.[0] ?? 'Per bucket avg',
      secondaryValue: entries[1]?.[1] ?? Math.round(primaryTotal / bucketCount),
      bucketCount,
    };
  }, [data, primaryEvent]);

  const scene = useMemo(() => {
    if (!data || data.rows.length === 0 || viewMode === 'table') {
      return null;
    }
    const grouped = new Map<string, Array<{ t: number; v: number }>>();
    for (const row of data.rows) {
      const ts = parseTimestampMs(row[1]);
      if (ts === null) {
        continue;
      }
      const seriesName = String(row[0] ?? primaryEvent);
      const bd = String(row[2] ?? '');
      const val = Number(row[3] ?? 0);
      const label = bd ? `${seriesName} (${bd})` : seriesName;
      const bucket = grouped.get(label) ?? [];
      bucket.push({ t: ts, v: val });
      grouped.set(label, bucket);
    }
    const frames = [...grouped.entries()].map(([name, pts]) => {
      pts.sort((a, b) => a.t - b.t);
      return toDataFrame({
        name,
        fields: [
          { name: 'Time', type: FieldType.time, values: pts.map((p) => p.t) },
          { name: name, type: FieldType.number, values: pts.map((p) => p.v) },
        ],
      });
    });
    const dataNode = new SceneDataNode({
      data: {
        state: LoadingState.Done,
        series: frames,
        timeRange: toTimeRange(fromMs, toMs),
      },
    });
    const panelBuilder = viewMode === 'bar' ? PanelBuilders.barchart() : PanelBuilders.timeseries();
    return new EmbeddedScene({
      body: new SceneFlexLayout({
        direction: 'column',
        children: [
          new SceneFlexItem({
            height: 320,
            body: panelBuilder.setData(dataNode).build(),
          }),
        ],
      }),
    });
  }, [data, primaryEvent, viewMode, fromMs, toMs]);

  const updateSeries = (idx: number, patch: Partial<TrendSeriesSpec>) => {
    setSeriesSpecs((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const addSeries = () => {
    if (seriesSpecs.length >= 4) {
      return;
    }
    setSeriesSpecs((prev) => [...prev, { event: 'feature_used', math: 'total' }]);
  };

  const removeSeries = (idx: number) => {
    if (seriesSpecs.length <= 1) {
      return;
    }
    setSeriesSpecs((prev) => prev.filter((_, i) => i !== idx));
  };

  const builder = (
    <Stack direction="column" gap={1.5}>
      {seriesSpecs.map((spec, idx) => (
        <div key={idx} className={styles.seriesCard}>
          <div className={styles.seriesHeader}>
            <span className={styles.seriesLabel}>Series {idx + 1}</span>
            {seriesSpecs.length > 1 && (
              <IconButton name="times" size="sm" tooltip="Remove series" onClick={() => removeSeries(idx)} />
            )}
          </div>
          <Stack direction="column" gap={1}>
            <Field label="Event" className={styles.compactField}>
              <EventPicker value={spec.event} onChange={(ev) => updateSeries(idx, { event: ev })} width={28} />
            </Field>
            <Field label="Metric" className={styles.compactField}>
              <Combobox
                options={[...MATH_OPTIONS]}
                value={spec.math}
                onChange={(v) => updateSeries(idx, { math: (v?.value as TrendSeriesSpec['math']) ?? 'total' })}
                width={28}
              />
            </Field>
          </Stack>
        </div>
      ))}

      <Field label="Interval" className={styles.compactField}>
        <Combobox
          options={[...INTERVAL_OPTIONS]}
          value={interval}
          onChange={(v) => setInterval((v?.value as typeof interval) ?? 'day')}
          width={28}
        />
      </Field>

      <Field label="Break down by" className={styles.compactField}>
        <PropPicker eventName={primaryEvent} value={breakdown} onChange={setBreakdown} width={28} />
      </Field>

      <Checkbox
        label="Compare previous period"
        value={comparePrevious}
        onChange={(e) => setComparePrevious(e.currentTarget.checked)}
      />
    </Stack>
  );

  const builderActions =
    seriesSpecs.length < 4 ? (
      <Button variant="secondary" size="sm" icon="plus" onClick={addSeries}>
        Add series
      </Button>
    ) : null;

  const vizActions = (
    <>
      <RadioButtonGroup
        size="sm"
        options={[...VIEW_MODES]}
        value={viewMode}
        onChange={(v) => setViewMode(v ?? 'line')}
      />
      <SqlPreviewButton sql={data?.meta?.sql} />
    </>
  );

  const chartTitle = seriesSpecs.map((s) => s.event).join(' vs ');

  const vizContent = (
    <>
      {loading && <PanelSkeleton height={320} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <>
          {summary && (
            <div className={styles.statStrip}>
              <div className={styles.statCard}>
                <Text variant="bodySmall" color="secondary">
                  {summary.primaryLabel}
                </Text>
                <div className={styles.primaryStat}>{summary.primaryTotal.toLocaleString()}</div>
              </div>
              <div className={styles.statCard}>
                <Text variant="bodySmall" color="secondary">
                  {summary.secondaryLabel}
                </Text>
                <div className={styles.secondaryStat}>{summary.secondaryValue.toLocaleString()}</div>
              </div>
              <div className={styles.statCard}>
                <Text variant="bodySmall" color="secondary">
                  Intervals
                </Text>
                <div className={styles.secondaryStat}>{summary.bucketCount}</div>
              </div>
            </div>
          )}

          <AnalyticsPanelCard title={chartTitle} actions={vizActions}>
            {viewMode !== 'table' && scene && <scene.Component model={scene} />}
            {viewMode === 'table' && (
              <AnalyticsTable
                rows={data.rows}
                columns={data.columns.map((col, idx) => ({
                  id: col,
                  label: col === 't' ? 'Time' : col,
                  render: (row: unknown[]) =>
                    col === 't' ? formatEventTimestamp(row[idx]).label : String(row[idx] ?? ''),
                }))}
                keyField={(row: unknown[]) => `${row[0]}-${row[1]}-${row[2]}`}
              />
            )}
          </AnalyticsPanelCard>
        </>
      )}
    </>
  );

  const body = (
    <>
      {!embedded && (
        <div className={styles.header}>
          <h2>Trends</h2>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading} />
        </div>
      )}
      <AnalyticsWorkbench builderTitle="Query builder" builderActions={builderActions} builder={builder}>
        {vizContent}
      </AnalyticsWorkbench>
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
  seriesCard: css`
    padding: ${theme.spacing(1)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
  `,
  seriesHeader: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: ${theme.spacing(0.75)};
  `,
  seriesLabel: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.secondary};
  `,
  compactField: css`
    margin-bottom: 0;
  `,
  statStrip: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: ${theme.spacing(1.5)};
  `,
  statCard: css`
    background: ${theme.colors.background.primary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(1.5)};
  `,
  primaryStat: css`
    font-size: ${theme.typography.h2.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
    color: ${theme.colors.primary.text};
    margin-top: ${theme.spacing(0.5)};
  `,
  secondaryStat: css`
    font-size: ${theme.typography.h4.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
    color: ${theme.colors.text.primary};
    margin-top: ${theme.spacing(0.5)};
  `,
});

export default TrendsPage;
