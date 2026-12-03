import React, { useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Button, Combobox, InlineField, Stack, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { queryRetention } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { EventPicker } from '../../components/analytics/EventPicker';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';

const PERIOD_OPTIONS = [
  { label: 'Day', value: 'day' },
  { label: 'Week', value: 'week' },
];

const COHORT_SIZES = [4, 6, 8, 12].map((n) => ({ label: `${n} periods`, value: n }));

function RetentionPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform } = useAnalyticsGlobalFilters();

  const [startEvent, setStartEvent] = useState('user_signed_up');
  const [returnEvent, setReturnEvent] = useState('page_viewed');
  const [period, setPeriod] = useState<'day' | 'week'>('week');
  const [cohortSize, setCohortSize] = useState(6);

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
      }),
    [fromMs, toMs, startEvent, returnEvent, period, cohortSize, environment, platform],
    { skip: !canQuery }
  );

  const controls = (
    <Stack direction="row" gap={1} alignItems="center" wrap="wrap" justifyContent="space-between">
      <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
        <InlineField label="Start" transparent>
          <EventPicker value={startEvent} onChange={setStartEvent} width={22} />
        </InlineField>
        <InlineField label="Return" transparent>
          <EventPicker value={returnEvent} onChange={setReturnEvent} width={22} />
        </InlineField>
        <InlineField label="Period" transparent>
          <Combobox
            options={PERIOD_OPTIONS}
            value={period}
            onChange={(v) => setPeriod((v?.value as 'day' | 'week') ?? 'week')}
            width={14}
          />
        </InlineField>
        <InlineField label="Cohorts" transparent>
          <Combobox
            options={COHORT_SIZES}
            value={cohortSize}
            onChange={(v) => setCohortSize(Number(v?.value ?? 6))}
            width={16}
          />
        </InlineField>
        <Button size="sm" variant="secondary" onClick={refetch}>
          Run
        </Button>
      </Stack>
      <SqlPreviewButton sql={data?.meta?.sql} />
    </Stack>
  );

  const body = (
    <>
      {embedded ? (
        <div style={{ marginBottom: 16 }}>{controls}</div>
      ) : (
        <>
          <div className={styles.header}>
            <h2>Retention</h2>
            <SqlPreviewButton sql={data?.meta?.sql} />
          </div>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading}>
            {controls}
          </AnalyticsFilterBar>
        </>
      )}

      {loading && <PanelSkeleton height={280} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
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
                    <td>{size}</td>
                    {row.slice(2).map((cell, cIdx) => {
                      const val = Number(cell ?? 0);
                      const pct = size > 0 ? Math.round((val / size) * 100) : 0;
                      const alpha = Math.min(0.85, Math.max(0.08, pct / 100));
                      return (
                        <td key={cIdx} style={{ backgroundColor: `rgba(50, 116, 217, ${alpha})` }}>
                          {pct}% ({val})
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
  tableWrap: css`
    overflow-x: auto;
  `,
  table: css`
    width: 100%;
    border-collapse: collapse;
    th,
    td {
      padding: ${theme.spacing(1)};
      border: 1px solid ${theme.colors.border.weak};
      text-align: left;
      font-size: ${theme.typography.bodySmall.fontSize};
    }
    th {
      background: ${theme.colors.background.secondary};
    }
  `,
});

export default RetentionPage;
