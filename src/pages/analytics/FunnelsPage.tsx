import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Checkbox, Combobox, Field, Stack, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { useNavigate } from 'react-router-dom';
import { FunnelStep, queryFunnel } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { AnalyticsPanelCard, AnalyticsWorkbench } from '../../components/analytics/AnalyticsWorkbench';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import { PropPicker } from '../../components/analytics/PropPicker';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { StepBuilder } from '../../components/analytics/StepBuilder';
import { PanelSkeleton } from '../../components/Skeleton';
import { PLUGIN_BASE_URL, ROUTES } from '../../constants';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';

const WINDOW_OPTIONS = [
  { label: '1 hour', value: 3600 },
  { label: '1 day', value: 86400 },
  { label: '7 days', value: 604800 },
  { label: '14 days', value: 1209600 },
  { label: '30 days', value: 2592000 },
  { label: '90 days', value: 7776000 },
];

function FunnelsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const navigate = useNavigate();
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform, filters } = useAnalyticsGlobalFilters();

  const [steps, setSteps] = useState<FunnelStep[]>([
    { event: 'user_signed_up' },
    { event: 'feature_used' },
    { event: 'payment_completed' },
  ]);
  const [windowSeconds, setWindowSeconds] = useState(1209600);
  const [breakdown, setBreakdown] = useState('');
  const [firstOccurrenceOnly, setFirstOccurrenceOnly] = useState(true);

  const canQuery = !capsLoading && analyticsCap?.available !== false && steps.length >= 2;

  const { data, loading, error, refetch } = useFetch(
    () =>
      queryFunnel(fromMs, toMs, {
        steps,
        windowSeconds,
        breakdown: breakdown || undefined,
        firstOccurrenceOnly,
        environment: environment || undefined,
        platform: platform || undefined,
        filters: filters.length > 0 ? filters : undefined,
      }),
    [fromMs, toMs, steps, windowSeconds, breakdown, firstOccurrenceOnly, environment, platform, filters],
    { skip: !canQuery }
  );

  const stepStats = useMemo(() => {
    const levelCounts = new Map<number, number>();
    for (const row of data?.rows ?? []) {
      const lvl = Number(row[0]);
      levelCounts.set(lvl, (levelCounts.get(lvl) ?? 0) + Number(row[1]));
    }
    return steps.map((step, idx) => {
      const stepNum = idx + 1;
      let reached = 0;
      for (const [lvl, count] of levelCounts.entries()) {
        if (lvl >= stepNum) {
          reached += count;
        }
      }
      return { stepNum, event: step.event, reached };
    });
  }, [data, steps]);

  const firstCount = stepStats[0]?.reached ?? 0;
  const lastCount = stepStats[stepStats.length - 1]?.reached ?? 0;
  const overallPct = firstCount > 0 ? Math.round((lastCount / firstCount) * 1000) / 10 : 0;

  const breakdownRows = useMemo(() => {
    if (!breakdown || !data || data.columns.length < 3) {
      return [];
    }
    const byBd = new Map<string, Map<number, number>>();
    for (const row of data.rows) {
      const lvl = Number(row[0]);
      const users = Number(row[1] ?? 0);
      const bd = String(row[2] ?? '') || '(empty)';
      const m = byBd.get(bd) ?? new Map<number, number>();
      m.set(lvl, (m.get(lvl) ?? 0) + users);
      byBd.set(bd, m);
    }
    return [...byBd.entries()]
      .map(([bd, levelMap]) => {
        const counts = steps.map((_, idx) => {
          const stepNum = idx + 1;
          let sum = 0;
          for (const [lvl, c] of levelMap.entries()) {
            if (lvl >= stepNum) {
              sum += c;
            }
          }
          return sum;
        });
        const first = counts[0] ?? 0;
        const last = counts[counts.length - 1] ?? 0;
        const conv = first > 0 ? Math.round((last / first) * 1000) / 10 : 0;
        return [bd, ...counts, `${conv}%`];
      })
      .sort((a, b) => Number(b[1] ?? 0) - Number(a[1] ?? 0));
  }, [breakdown, data, steps]);

  const builder = (
    <Stack direction="column" gap={1.5}>
      <StepBuilder steps={steps} onChange={setSteps} layout="vertical" />

      <Field label="Conversion window" className={styles.compactField}>
        <Combobox
          options={WINDOW_OPTIONS}
          value={windowSeconds}
          onChange={(v) => setWindowSeconds(Number(v?.value ?? 1209600))}
          width={28}
        />
      </Field>

      <Field label="Break down by" className={styles.compactField}>
        <PropPicker eventName={steps[0]?.event} value={breakdown} onChange={setBreakdown} width={28} />
      </Field>

      <Checkbox
        label="First occurrence only"
        value={firstOccurrenceOnly}
        onChange={(e) => setFirstOccurrenceOnly(e.currentTarget.checked)}
      />
    </Stack>
  );

  const vizContent = (
    <>
      {loading && <PanelSkeleton height={240} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <AnalyticsPanelCard title={`Conversion (${overallPct}%)`} actions={<SqlPreviewButton sql={data?.meta?.sql} />}>
          <div className={styles.bars}>
            {stepStats.map((st, idx) => {
              const pctFirst = firstCount > 0 ? Math.round((st.reached / firstCount) * 1000) / 10 : 0;
              const prev = idx > 0 ? stepStats[idx - 1].reached : st.reached;
              const pctPrev = prev > 0 ? Math.round((st.reached / prev) * 1000) / 10 : 0;
              const dropped = idx > 0 ? Math.max(0, prev - st.reached) : 0;
              return (
                <div key={st.stepNum} className={styles.barGroup}>
                  <div className={styles.barLabel}>
                    <span>
                      {st.stepNum}. {st.event}
                    </span>
                    <span className={styles.barMeta}>
                      {st.reached.toLocaleString()} users ({pctFirst}%)
                    </span>
                  </div>
                  <div className={styles.track}>
                    <button
                      type="button"
                      className={styles.fill}
                      style={{ width: `${Math.max(pctFirst, 2)}%` }}
                      onClick={() =>
                        navigate(
                          `${PLUGIN_BASE_URL}/${ROUTES.Analytics}?tab=persons&dropped_step=${st.stepNum}&event=${encodeURIComponent(st.event)}`
                        )
                      }
                    >
                      {pctPrev}%
                    </button>
                    {dropped > 0 && (
                      <button
                        type="button"
                        className={styles.dropArea}
                        onClick={() =>
                          navigate(
                            `${PLUGIN_BASE_URL}/${ROUTES.Analytics}?tab=persons&dropped_step=${st.stepNum}&event=${encodeURIComponent(st.event)}`
                          )
                        }
                      >
                        -{dropped.toLocaleString()} dropped
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {breakdownRows.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <AnalyticsTable
                rows={breakdownRows}
                columns={[
                  { id: 'breakdown', label: breakdown, render: (r) => String(r[0] ?? '') },
                  ...steps.map((s, idx) => ({
                    id: `step_${idx}`,
                    label: `${idx + 1}. ${s.event}`,
                    render: (r: unknown[]) => Number(r[idx + 1] ?? 0).toLocaleString(),
                  })),
                  { id: 'conv', label: 'Conversion', render: (r) => String(r[steps.length + 1] ?? '0%') },
                ]}
                keyField={(r) => String(r[0] ?? '')}
              />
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
          <h2>Funnels</h2>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading} />
        </div>
      )}
      <AnalyticsWorkbench builderTitle="Funnel steps" builder={builder}>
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
  bars: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1.5)};
  `,
  barGroup: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(0.5)};
  `,
  barLabel: css`
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: ${theme.typography.bodySmall.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
  `,
  barMeta: css`
    color: ${theme.colors.text.secondary};
    font-variant-numeric: tabular-nums;
  `,
  track: css`
    display: flex;
    height: 28px;
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    overflow: hidden;
  `,
  fill: css`
    height: 100%;
    border: none;
    background: ${theme.colors.primary.main};
    color: ${theme.colors.primary.contrastText};
    font-size: ${theme.typography.bodySmall.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
    text-align: left;
    padding: 0 ${theme.spacing(1)};
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    &:hover {
      opacity: 0.9;
    }
  `,
  dropArea: css`
    flex: 1;
    height: 100%;
    border: none;
    background: transparent;
    color: ${theme.colors.text.secondary};
    font-size: ${theme.typography.bodySmall.fontSize};
    font-variant-numeric: tabular-nums;
    text-align: right;
    padding: 0 ${theme.spacing(1)};
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    &:hover {
      background: ${theme.colors.action.hover};
    }
  `,
});

export default FunnelsPage;
