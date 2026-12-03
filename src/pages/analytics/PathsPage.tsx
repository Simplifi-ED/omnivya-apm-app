import React, { useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Button, Combobox, InlineField, Input, Stack, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { queryPaths } from '../../api/productAnalytics';
import { AnalyticsFilterBar, useAnalyticsGlobalFilters } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { EventPicker } from '../../components/analytics/EventPicker';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';

const DEPTH_OPTIONS = [3, 4, 5, 6].map((d) => ({ label: `${d} steps`, value: d }));

function PathsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();
  const { environment, platform } = useAnalyticsGlobalFilters();

  const [startEvent, setStartEvent] = useState('');
  const [depth, setDepth] = useState(4);
  const [minUsers, setMinUsers] = useState(10);

  const canQuery = !capsLoading && analyticsCap?.available !== false;

  const { data, loading, error, refetch } = useFetch(
    () =>
      queryPaths(fromMs, toMs, {
        startEvent: startEvent || undefined,
        depth,
        minUsers,
        environment: environment || undefined,
        platform: platform || undefined,
      }),
    [fromMs, toMs, startEvent, depth, minUsers, environment, platform],
    { skip: !canQuery }
  );

  const controls = (
    <Stack direction="row" gap={1} alignItems="center" wrap="wrap" justifyContent="space-between">
      <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
        <InlineField label="Start event" transparent>
          <EventPicker value={startEvent} onChange={setStartEvent} placeholder="Any event..." allowClear width={24} />
        </InlineField>
        <InlineField label="Depth" transparent>
          <Combobox
            options={DEPTH_OPTIONS}
            value={depth}
            onChange={(v) => setDepth(Number(v?.value ?? 4))}
            width={14}
          />
        </InlineField>
        <InlineField label="Min users" transparent>
          <Input
            type="number"
            width={10}
            min={1}
            value={minUsers}
            onChange={(e) => setMinUsers(Math.max(1, Number(e.currentTarget.value) || 10))}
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
            <h2>Paths</h2>
            <SqlPreviewButton sql={data?.meta?.sql} />
          </div>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading}>
            {controls}
          </AnalyticsFilterBar>
        </>
      )}

      {loading && <PanelSkeleton height={260} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <AnalyticsTable
          rows={data.rows}
          columns={[
            { id: 'path', label: 'Path', render: (row: unknown[]) => String(row[0] ?? '') },
            { id: 'users', label: 'Users', render: (row: unknown[]) => String(row[1] ?? 0) },
          ]}
          keyField={(row: unknown[]) => String(row[0] ?? '')}
        />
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
});

export default PathsPage;
