import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Button, Combobox, InlineField, Stack, Switch, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { useNavigate } from 'react-router-dom';
import { FunnelStep, queryFunnel } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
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
  const { environment, platform } = useAnalyticsGlobalFilters();

  const [steps, setSteps] = useState<FunnelStep[]>([
    { event: 'user_signed_up' },
    { event: 'feature_used' },
    { event: 'payment_completed' },
  ]);
  const [windowSeconds, setWindowSeconds] = useState(1209600);
  const [firstOccurrenceOnly, setFirstOccurrenceOnly] = useState(true);

  const canQuery = !capsLoading && analyticsCap?.available !== false && steps.length >= 2;

  const { data, loading, error, refetch } = useFetch(
    () =>
      queryFunnel(fromMs, toMs, {
        steps,
        windowSeconds,
        firstOccurrenceOnly,
        environment: environment || undefined,
        platform: platform || undefined,
      }),
    [fromMs, toMs, steps, windowSeconds, firstOccurrenceOnly, environment, platform],
    { skip: !canQuery }
  );

  const stepStats = useMemo(() => {
    const levelCounts = new Map<number, number>();
    for (const row of data?.rows ?? []) {
      levelCounts.set(Number(row[0]), Number(row[1]));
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

  const controls = (
    <Stack direction="row" gap={1} alignItems="center" wrap="wrap" justifyContent="space-between">
      <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
        <InlineField label="Window" transparent>
          <Combobox
            options={WINDOW_OPTIONS}
            value={windowSeconds}
            onChange={(v) => setWindowSeconds(Number(v?.value ?? 1209600))}
            width={16}
          />
        </InlineField>
        <Switch
          label="First occurrence only"
          value={firstOccurrenceOnly}
          onChange={(e) => setFirstOccurrenceOnly(e.currentTarget.checked)}
        />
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
            <h2>Funnels</h2>
            <SqlPreviewButton sql={data?.meta?.sql} />
          </div>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading}>
            {controls}
          </AnalyticsFilterBar>
        </>
      )}

      <div className={styles.builderBox}>
        <StepBuilder steps={steps} onChange={setSteps} />
      </div>

      {loading && <PanelSkeleton height={240} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <div className={styles.bars}>
          {stepStats.map((st, idx) => {
            const pctFirst = firstCount > 0 ? Math.round((st.reached / firstCount) * 1000) / 10 : 0;
            const prev = idx > 0 ? stepStats[idx - 1].reached : st.reached;
            const pctPrev = prev > 0 ? Math.round((st.reached / prev) * 1000) / 10 : 0;
            return (
              <button
                key={st.stepNum}
                type="button"
                className={styles.barRow}
                onClick={() =>
                  navigate(`${PLUGIN_BASE_URL}/${ROUTES.Analytics}?tab=persons&dropped_step=${st.stepNum}`)
                }
              >
                <div className={styles.barLabel}>
                  <span>
                    {st.stepNum}. {st.event}
                  </span>
                  <span>
                    {st.reached} users ({pctFirst}% of step 1, {pctPrev}% of prev)
                  </span>
                </div>
                <div className={styles.track}>
                  <div className={styles.fill} style={{ width: `${Math.max(pctFirst, 2)}%` }} />
                </div>
              </button>
            );
          })}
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
  builderBox: css`
    margin-bottom: ${theme.spacing(2)};
    padding: ${theme.spacing(1.5)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
  `,
  bars: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1.5)};
  `,
  barRow: css`
    text-align: left;
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(1.5)};
    cursor: pointer;
    &:hover {
      border-color: ${theme.colors.primary.border};
    }
  `,
  barLabel: css`
    display: flex;
    justify-content: space-between;
    margin-bottom: ${theme.spacing(1)};
    font-weight: ${theme.typography.fontWeightMedium};
  `,
  track: css`
    height: 16px;
    background: ${theme.colors.background.canvas};
    border-radius: ${theme.shape.radius.default};
    overflow: hidden;
  `,
  fill: css`
    height: 100%;
    background: ${theme.colors.primary.main};
  `,
});

export default FunnelsPage;
