import React, { useMemo, useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Combobox, Field, IconButton, Input, RadioButtonGroup, Stack, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { queryPaths } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { AnalyticsPanelCard, AnalyticsWorkbench } from '../../components/analytics/AnalyticsWorkbench';
import { EventPicker } from '../../components/analytics/EventPicker';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';

const DEPTH_OPTIONS = [3, 4, 5, 6].map((d) => ({ label: `${d} steps`, value: d }));

const PATH_VIEW_MODES = [
  { label: 'Flow', value: 'flow' },
  { label: 'Table', value: 'table' },
] as const;

type PathViewMode = 'flow' | 'table';

function PathsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform, filters } = useAnalyticsGlobalFilters();

  const [startEvent, setStartEvent] = useState('');
  const [depth, setDepth] = useState(4);
  const [minUsers, setMinUsers] = useState(10);
  const [excludedEvents, setExcludedEvents] = useState<string[]>([]);
  const [excludeDraft, setExcludeDraft] = useState('');
  const [viewMode, setViewMode] = useState<PathViewMode>('flow');

  const canQuery = !capsLoading && analyticsCap?.available !== false;

  const { data, loading, error, refetch } = useFetch(
    () =>
      queryPaths(fromMs, toMs, {
        startEvent: startEvent || undefined,
        depth,
        minUsers,
        excludedEvents: excludedEvents.length > 0 ? excludedEvents : undefined,
        environment: environment || undefined,
        platform: platform || undefined,
        filters: filters.length > 0 ? filters : undefined,
      }),
    [fromMs, toMs, startEvent, depth, minUsers, excludedEvents, environment, platform, filters],
    { skip: !canQuery }
  );

  const flowColumns = useMemo(() => {
    if (!data || data.rows.length === 0) {
      return [];
    }
    const cols: Array<Map<string, number>> = [];
    for (const row of data.rows) {
      const steps = String(row[0] ?? '')
        .split(' -> ')
        .map((s) => s.trim())
        .filter(Boolean);
      const users = Number(row[1] ?? 0);
      steps.forEach((step, idx) => {
        if (!cols[idx]) {
          cols[idx] = new Map<string, number>();
        }
        cols[idx].set(step, (cols[idx].get(step) ?? 0) + users);
      });
    }
    return cols.map((map) =>
      [...map.entries()]
        .map(([event, users]) => ({ event, users }))
        .sort((a, b) => b.users - a.users)
        .slice(0, 8)
    );
  }, [data]);

  const addExclusion = (ev: string) => {
    if (!ev || excludedEvents.includes(ev)) {
      return;
    }
    setExcludedEvents((prev) => [...prev, ev]);
    setExcludeDraft('');
  };

  const removeExclusion = (ev: string) => {
    setExcludedEvents((prev) => prev.filter((item) => item !== ev));
  };

  const builder = (
    <Stack direction="column" gap={1.5}>
      <Field label="Start event" className={styles.compactField}>
        <EventPicker value={startEvent} onChange={setStartEvent} placeholder="Any event..." allowClear width={28} />
      </Field>
      <Field label="Depth" className={styles.compactField}>
        <Combobox options={DEPTH_OPTIONS} value={depth} onChange={(v) => setDepth(Number(v?.value ?? 4))} width={28} />
      </Field>
      <Field label="Min users" className={styles.compactField}>
        <Input
          type="number"
          width={28}
          min={1}
          value={minUsers}
          onChange={(e) => setMinUsers(Math.max(1, Number(e.currentTarget.value) || 10))}
        />
      </Field>
      <Field label="Exclude events" className={styles.compactField}>
        <Stack direction="column" gap={1}>
          <EventPicker
            value={excludeDraft}
            onChange={addExclusion}
            placeholder="Exclude event..."
            allowClear
            width={28}
          />
          {excludedEvents.length > 0 && (
            <Stack direction="row" gap={0.5} wrap="wrap">
              {excludedEvents.map((ev) => (
                <span key={ev} className={styles.exclPill}>
                  <span>{ev}</span>
                  <IconButton name="times" size="sm" tooltip="Remove exclusion" onClick={() => removeExclusion(ev)} />
                </span>
              ))}
            </Stack>
          )}
        </Stack>
      </Field>
    </Stack>
  );

  const vizActions = (
    <>
      <RadioButtonGroup
        size="sm"
        options={[...PATH_VIEW_MODES]}
        value={viewMode}
        onChange={(v) => setViewMode(v ?? 'flow')}
      />
      <SqlPreviewButton sql={data?.meta?.sql} />
    </>
  );

  const panelTitle = startEvent ? `User paths from ${startEvent}` : 'User paths';

  const vizContent = (
    <>
      {loading && <PanelSkeleton height={260} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <AnalyticsPanelCard title={panelTitle} actions={vizActions}>
          {viewMode === 'flow' && (
            <div className={styles.flowGrid}>
              {flowColumns.map((nodes, stepIdx) => (
                <div key={stepIdx} className={styles.flowCol}>
                  <div className={styles.flowHeader}>Step {stepIdx + 1}</div>
                  {nodes.map((node) => (
                    <button
                      key={node.event}
                      type="button"
                      className={styles.flowNode}
                      onClick={() => setStartEvent(node.event)}
                    >
                      <span className={styles.nodeTitle}>{node.event}</span>
                      <span className={styles.nodeCount}>{node.users.toLocaleString()} users</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
          {viewMode === 'table' && (
            <AnalyticsTable
              rows={data.rows}
              columns={[
                { id: 'path', label: 'Path', render: (row: unknown[]) => String(row[0] ?? '') },
                { id: 'users', label: 'Users', render: (row: unknown[]) => String(row[1] ?? 0) },
              ]}
              keyField={(row: unknown[]) => String(row[0] ?? '')}
            />
          )}
        </AnalyticsPanelCard>
      )}
    </>
  );

  const body = (
    <>
      {!embedded && (
        <div className={styles.header}>
          <h2>Paths</h2>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading} />
        </div>
      )}
      <AnalyticsWorkbench builderTitle="Path configuration" builder={builder}>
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
  exclPill: css`
    display: inline-flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
    padding: ${theme.spacing(0.25, 0.75)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    font-size: ${theme.typography.bodySmall.fontSize};
    font-family: ${theme.typography.fontFamilyMonospace};
  `,
  flowGrid: css`
    display: flex;
    gap: ${theme.spacing(1.5)};
    overflow-x: auto;
    padding-bottom: ${theme.spacing(0.5)};
  `,
  flowCol: css`
    min-width: 170px;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
  `,
  flowHeader: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.secondary};
    padding-bottom: ${theme.spacing(0.5)};
    border-bottom: 1px solid ${theme.colors.border.weak};
  `,
  flowNode: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(0.25)};
    text-align: left;
    padding: ${theme.spacing(1)};
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    cursor: pointer;
    &:hover {
      border-color: ${theme.colors.primary.border};
    }
  `,
  nodeTitle: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.primary};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
  nodeCount: css`
    font-size: ${theme.typography.bodySmall.fontSize};
    font-variant-numeric: tabular-nums;
    color: ${theme.colors.text.secondary};
  `,
});

export default PathsPage;
