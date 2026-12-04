import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Combobox, Field, RadioButtonGroup, Stack, useStyles2, useTheme2 } from '@grafana/ui';
import { FieldType, GrafanaTheme2, LoadingState, PageLayoutType, toDataFrame } from '@grafana/data';
import { EmbeddedScene, PanelBuilders, SceneDataNode, SceneFlexItem, SceneFlexLayout } from '@grafana/scenes';
import { css } from '@emotion/css';
import { queryRetention } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { AnalyticsPanelCard, AnalyticsWorkbench } from '../../components/analytics/AnalyticsWorkbench';
import { EventPicker } from '../../components/analytics/EventPicker';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { toTimeRange, useTimeRange } from '../../utils/timeRange';

const PERIOD_OPTIONS = [
  { label: 'Day', value: 'day' },
  { label: 'Week', value: 'week' },
];

const COHORT_SIZES = [4, 6, 8, 12].map((n) => ({ label: `${n} periods`, value: n }));

const DISPLAY_MODES = [
  { label: 'Table', value: 'table' },
  { label: 'Curve', value: 'curve' },
] as const;

type RetentionDisplayMode = 'table' | 'curve';

function RetentionPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform, filters } = useAnalyticsGlobalFilters();

  const [startEvent, setStartEvent] = useState('user_signed_up');
  const [returnEvent, setReturnEvent] = useState('page_viewed');
  const [period, setPeriod] = useState<'day' | 'week'>('week');
  const [cohortSize, setCohortSize] = useState(6);
  const [displayMode, setDisplayMode] = useState<RetentionDisplayMode>('table');

  const canQuery = !capsLoading && analyticsCap?.available !== false && Boolean(startEvent) && Boolean(returnEvent);

  const { data, loading, error, refetch } = useFetch(
    () =>
      queryRetention(fromMs, toMs, {
        startEvent,
        returnEvent,
        period,
        cohortSize,
        environment: environment || undefined,
        platform: platform || undefined,
        filters: filters.length > 0 ? filters : undefined,
      }),
    [fromMs, toMs, startEvent, returnEvent, period, cohortSize, environment, platform, filters],
    { skip: !canQuery }
  );

  const curveScene = useMemo(() => {
    if (!data || data.rows.length === 0 || displayMode !== 'curve') {
      return null;
    }
    const periodCols = data.columns.slice(2);
    const sums = periodCols.map(() => 0);
    const counts = periodCols.map(() => 0);

    for (const row of data.rows) {
      const size = Number(row[1] ?? 0);
      if (size <= 0) {
        continue;
      }
      row.slice(2).forEach((cell, idx) => {
        if (cell !== null && cell !== undefined) {
          sums[idx] += Math.round((Number(cell) / size) * 100);
          counts[idx] += 1;
        }
      });
    }

    const avgPcts = periodCols.map((_, idx) => (counts[idx] > 0 ? Math.round(sums[idx] / counts[idx]) : 0));
    const frame = toDataFrame({
      name: `${startEvent} to ${returnEvent}`,
      fields: [
        { name: 'Period', type: FieldType.string, values: periodCols },
        { name: 'Retention %', type: FieldType.number, values: avgPcts },
      ],
    });
    const dataNode = new SceneDataNode({
      data: {
        state: LoadingState.Done,
        series: [frame],
        timeRange: toTimeRange(fromMs, toMs),
      },
    });
    return new EmbeddedScene({
      body: new SceneFlexLayout({
        direction: 'column',
        children: [
          new SceneFlexItem({
            height: 280,
            body: PanelBuilders.barchart().setData(dataNode).build(),
          }),
        ],
      }),
    });
  }, [data, displayMode, startEvent, returnEvent, fromMs, toMs]);

  const builder = (
    <Stack direction="column" gap={1.5}>
      <Field label="Starting event" className={styles.compactField}>
        <EventPicker value={startEvent} onChange={setStartEvent} width={28} />
      </Field>
      <Field label="Returning event" className={styles.compactField}>
        <EventPicker value={returnEvent} onChange={setReturnEvent} width={28} />
      </Field>
      <Field label="Interval" className={styles.compactField}>
        <Combobox
          options={PERIOD_OPTIONS}
          value={period}
          onChange={(v) => setPeriod((v?.value as 'day' | 'week') ?? 'week')}
          width={28}
        />
      </Field>
      <Field label="Cohorts" className={styles.compactField}>
        <Combobox
          options={COHORT_SIZES}
          value={cohortSize}
          onChange={(v) => setCohortSize(Number(v?.value ?? 6))}
          width={28}
        />
      </Field>
    </Stack>
  );

  const vizActions = (
    <>
      <RadioButtonGroup
        size="sm"
        options={[...DISPLAY_MODES]}
        value={displayMode}
        onChange={(v) => setDisplayMode(v ?? 'table')}
      />
      <SqlPreviewButton sql={data?.meta?.sql} />
    </>
  );

  const vizContent = (
    <>
      {loading && <PanelSkeleton height={280} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <AnalyticsPanelCard title={`${startEvent} to ${returnEvent}`} actions={vizActions}>
          {displayMode === 'curve' && curveScene && <curveScene.Component model={curveScene} />}
          {displayMode === 'table' && (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    {data.columns.map((col) => (
                      <th key={col}>{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, rIdx) => {
                    const size = Number(row[1] ?? 0);
                    return (
                      <tr key={rIdx}>
                        <td>{String(row[0] ?? '')}</td>
                        <td className={styles.numCell}>{size.toLocaleString()}</td>
                        {row.slice(2).map((cell, cIdx) => {
                          const val = Number(cell ?? 0);
                          const pct = size > 0 ? Math.round((val / size) * 100) : 0;
                          const alphaPct = Math.min(72, Math.max(10, Math.round(pct * 0.72)));
                          return (
                            <td
                              key={cIdx}
                              title={`${val.toLocaleString()} users`}
                              className={styles.numCell}
                              style={{
                                background: `color-mix(in srgb, ${theme.colors.primary.main} ${alphaPct}%, transparent)`,
                              }}
                            >
                              {pct}%
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </AnalyticsPanelCard>
      )}
    </>
  );

  const body = (
    <>
      {!embedded && (
        <div className={styles.header}>
          <h2>Retention</h2>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading} />
        </div>
      )}
      <AnalyticsWorkbench builderTitle="Cohort definition" builder={builder}>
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
  compactField: css`
    margin-bottom: 0;
  `,
  tableWrap: css`
    overflow-x: auto;
  `,
  table: css`
    width: 100%;
    border-collapse: collapse;
    th,
    td {
      padding: ${theme.spacing(1)};
      border-bottom: 1px solid ${theme.colors.border.weak};
      text-align: left;
      font-size: ${theme.typography.bodySmall.fontSize};
    }
    th {
      color: ${theme.colors.text.secondary};
      font-weight: ${theme.typography.fontWeightMedium};
    }
  `,
  numCell: css`
    font-variant-numeric: tabular-nums;
  `,
});

export default RetentionPage;
