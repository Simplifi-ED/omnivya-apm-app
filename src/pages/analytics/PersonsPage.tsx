import React, { useState } from 'react';
import { PluginPage } from '@grafana/runtime';
import { Button, Drawer, Input, LinkButton, Stack, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { useSearchParams } from 'react-router-dom';
import { getPersonDetail, searchPersons } from '../../api/productAnalytics';
import { AnalyticsFilterBar } from '../../components/analytics/AnalyticsFilterBar';
import { AnalyticsEmptyState } from '../../components/analytics/AnalyticsEmptyState';
import { SqlPreviewButton } from '../../components/analytics/SqlPreviewButton';
import { PanelSkeleton } from '../../components/Skeleton';
import { AnalyticsTable } from '../../components/analytics/AnalyticsTable';
import { PLUGIN_BASE_URL } from '../../constants';
import { useCapabilities, getAnalytics } from '../../utils/capabilities';
import { useFetch } from '../../utils/useFetch';
import { useTimeRange } from '../../utils/timeRange';
import { useUrlParams } from '../../utils/useUrlState';

function PersonsPage({ embedded = false }: { embedded?: boolean }) {
  const styles = useStyles2(getStyles);
  const [searchParams] = useSearchParams();
  const setUrlParams = useUrlParams();
  const { caps, loading: capsLoading } = useCapabilities();
  const analyticsCap = getAnalytics(caps);
  const { fromMs, toMs } = useTimeRange();

  const initialQ = searchParams.get('q') ?? '';
  const [queryInput, setQueryInput] = useState(initialQ);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const canQuery = !capsLoading && analyticsCap?.available !== false;

  const { data, loading, error, refetch } = useFetch(
    () => searchPersons(initialQ, fromMs, toMs),
    [initialQ, fromMs, toMs],
    { skip: !canQuery }
  );

  const { data: detailData, loading: detailLoading } = useFetch(
    () => getPersonDetail(selectedId ?? '', fromMs, toMs),
    [selectedId, fromMs, toMs],
    { skip: !selectedId }
  );

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setUrlParams({ q: queryInput.trim() || null }, { replace: true });
  };

  const defaultService = caps?.services?.[0];

  const searchControls = (
    <Stack direction="row" gap={1} alignItems="center" justifyContent="space-between" wrap="wrap">
      <form onSubmit={onSearch} className={styles.searchForm}>
        <Input
          width={32}
          value={queryInput}
          placeholder="Search distinct_id or anon_id..."
          onChange={(e) => setQueryInput(e.currentTarget.value)}
        />
        <Button type="submit" size="sm" variant="secondary">
          Search
        </Button>
      </form>
      <SqlPreviewButton sql={data?.meta?.sql} />
    </Stack>
  );

  const body = (
    <>
      {embedded ? (
        <div style={{ marginBottom: 16 }}>{searchControls}</div>
      ) : (
        <>
          <div className={styles.header}>
            <h2>Persons</h2>
            <SqlPreviewButton sql={data?.meta?.sql} />
          </div>
          <AnalyticsFilterBar onRefresh={refetch} isLoading={loading}>
            <form onSubmit={onSearch} className={styles.searchForm}>
              <Input
                width={32}
                value={queryInput}
                placeholder="Search distinct_id or anon_id..."
                onChange={(e) => setQueryInput(e.currentTarget.value)}
              />
              <Button type="submit" size="sm" variant="secondary">
                Search
              </Button>
            </form>
          </AnalyticsFilterBar>
        </>
      )}

      {loading && <PanelSkeleton height={280} />}
      {!loading && error && <AnalyticsEmptyState analyticsCap={analyticsCap} message={error} />}
      {!loading && !error && (!data || data.rows.length === 0) && <AnalyticsEmptyState analyticsCap={analyticsCap} />}

      {!loading && !error && data && data.rows.length > 0 && (
        <AnalyticsTable
          rows={data.rows}
          columns={[
            {
              id: 'distinct_id',
              label: 'Person ID',
              render: (row: unknown[]) => {
                const pid = String(row[0] ?? '');
                return (
                  <button type="button" className={styles.linkBtn} onClick={() => setSelectedId(pid)}>
                    {pid}
                  </button>
                );
              },
            },
            { id: 'first_seen', label: 'First seen', render: (row: unknown[]) => String(row[1] ?? '') },
            { id: 'last_seen', label: 'Last seen', render: (row: unknown[]) => String(row[2] ?? '') },
            { id: 'events', label: 'Events', render: (row: unknown[]) => String(row[3] ?? 0) },
            {
              id: 'session',
              label: 'Last session',
              render: (row: unknown[]) => {
                const sid = String(row[4] ?? '');
                if (!sid) {
                  return '';
                }
                if (defaultService) {
                  return (
                    <LinkButton
                      href={`${PLUGIN_BASE_URL}/services/_/${encodeURIComponent(defaultService)}?tab=frontend&sessionId=${encodeURIComponent(sid)}`}
                      size="sm"
                      variant="secondary"
                    >
                      Replay {sid.slice(0, 8)}
                    </LinkButton>
                  );
                }
                return sid;
              },
            },
          ]}
          keyField={(row: unknown[]) => String(row[0] ?? '')}
        />
      )}

      {selectedId && (
        <Drawer title={`Person: ${selectedId}`} size="lg" onClose={() => setSelectedId(null)}>
          {detailLoading && <PanelSkeleton height={200} />}
          {detailData && detailData.rows.length > 0 && (
            <AnalyticsTable
              rows={detailData.rows}
              columns={detailData.columns.map((col, idx) => ({
                id: col,
                label: col,
                render: (r: unknown[]) => String(r[idx] ?? ''),
              }))}
              keyField={(r: unknown[], idx: number) => `${String(r[0])}-${idx}`}
            />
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
  searchForm: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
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
});

export default PersonsPage;
