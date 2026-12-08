import React, { useMemo, useState } from 'react';
import { getBackendSrv } from '@grafana/runtime';
import { Icon, Input, LinkButton, Tooltip, useStyles2, useTheme2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { lastValueFrom } from 'rxjs';
import { Sparkline } from '../../../../components/Sparkline';
import { useFetch } from '../../../../utils/useFetch';
import { useTimeRange } from '../../../../utils/timeRange';
import { buildExploreUrl } from '../../../../utils/explore';
import { otel } from '../../../../otelconfig';
import { VITAL_THRESHOLDS, type VitalKey } from '../constants';
import { lokiVitalByPageExpr, lokiVitalByPageSeriesExpr, type LokiClusterOpts } from '../queries/loki-builders';
import { perPageErrorsSql, perPageSeriesSql, perPageSql } from '../queries/clickstack-builders';

export interface PagePerfRow {
  pageId: string;
  ttfb?: number;
  fcp?: number;
  lcp?: number;
  cls?: number;
  inp?: number;
  errors: number;
  series: Record<VitalKey, number[]>;
}

type SortKey = 'pageId' | 'ttfb' | 'fcp' | 'lcp' | 'cls' | 'inp' | 'errors';

interface PagePerformanceTableProps {
  service: string;
  environment?: string;
  logsUid?: string;
  clickHouseUid?: string;
  clusterFilter?: string;
  clusterLabel?: string;
  onSelectRoute: (row: PagePerfRow) => void;
}

function emptySeries(): Record<VitalKey, number[]> {
  return { ttfb: [], fcp: [], lcp: [], cls: [], inp: [] };
}

function vitalColor(key: VitalKey, value: number | undefined, theme: GrafanaTheme2): string | undefined {
  if (value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  const steps = VITAL_THRESHOLDS[key];
  if (value >= steps[2].value) {
    return theme.colors.error.text;
  }
  if (value >= steps[1].value) {
    return theme.colors.warning.text;
  }
  return undefined;
}

function formatVitalCell(key: VitalKey, value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) {
    return '-';
  }
  if (key === 'cls') {
    return value.toFixed(2);
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(2)} s`;
  }
  return `${Math.round(value)} ms`;
}

function rowSeverityColor(row: PagePerfRow, theme: GrafanaTheme2): string | undefined {
  let hasWarning = false;
  for (const key of ['ttfb', 'fcp', 'lcp', 'cls', 'inp'] as VitalKey[]) {
    const val = row[key];
    if (val === undefined || !Number.isFinite(val)) {
      continue;
    }
    const steps = VITAL_THRESHOLDS[key];
    if (val >= steps[2].value) {
      return theme.colors.error.main;
    }
    if (val >= steps[1].value) {
      hasWarning = true;
    }
  }
  return hasWarning ? theme.colors.warning.main : undefined;
}

function readFrameColumns(frame: any): Record<string, unknown[]> {
  const fields: Array<{ name: string; values?: unknown[] }> = frame?.schema?.fields ?? [];
  const columns: unknown[][] = frame?.data?.values ?? [];
  const out: Record<string, unknown[]> = {};
  fields.forEach((f, idx) => {
    out[f.name] = columns[idx] ?? [];
  });
  return out;
}

function parseClickHouseFrames(results: Record<string, any>): PagePerfRow[] {
  const map = new Map<string, PagePerfRow>();
  const ensure = (pageId: string): PagePerfRow => {
    let row = map.get(pageId);
    if (!row) {
      row = { pageId, errors: 0, series: emptySeries() };
      map.set(pageId, row);
    }
    return row;
  };

  for (const frame of results?.A?.frames ?? []) {
    const cols = readFrameColumns(frame);
    const pages = cols.page ?? [];
    for (let i = 0; i < pages.length; i++) {
      const pageId = String(pages[i] ?? '').trim();
      if (!pageId) {
        continue;
      }
      const row = ensure(pageId);
      const ttfb = Number(cols.p75_ttfb?.[i]);
      const fcp = Number(cols.p75_fcp?.[i]);
      const lcp = Number(cols.p75_lcp?.[i]);
      const cls = Number(cols.p75_cls?.[i]);
      const inp = Number(cols.p75_inp?.[i]);
      if (ttfb > 0) {
        row.ttfb = ttfb;
      }
      if (fcp > 0) {
        row.fcp = fcp;
      }
      if (lcp > 0) {
        row.lcp = lcp;
      }
      if (cls > 0) {
        row.cls = cls;
      }
      if (inp > 0) {
        row.inp = inp;
      }
    }
  }

  for (const frame of results?.B?.frames ?? []) {
    const cols = readFrameColumns(frame);
    const pages = cols.page ?? [];
    for (let i = 0; i < pages.length; i++) {
      const pageId = String(pages[i] ?? '').trim();
      if (pageId && map.has(pageId)) {
        map.get(pageId)!.errors = Number(cols.errors?.[i] ?? 0);
      }
    }
  }

  for (const frame of results?.C?.frames ?? []) {
    const cols = readFrameColumns(frame);
    const pages = cols.page ?? [];
    for (let i = 0; i < pages.length; i++) {
      const pageId = String(pages[i] ?? '').trim();
      const row = map.get(pageId);
      if (!row) {
        continue;
      }
      for (const key of ['ttfb', 'fcp', 'lcp', 'cls', 'inp'] as VitalKey[]) {
        const v = Number(cols[key]?.[i]);
        if (Number.isFinite(v) && v > 0) {
          row.series[key].push(v);
        }
      }
    }
  }

  return Array.from(map.values());
}

function parseLokiFrames(results: Record<string, any>, pageField: string): PagePerfRow[] {
  const map = new Map<string, PagePerfRow>();
  const ensure = (pageId: string): PagePerfRow => {
    let row = map.get(pageId);
    if (!row) {
      row = { pageId, errors: 0, series: emptySeries() };
      map.set(pageId, row);
    }
    return row;
  };

  const vitals: VitalKey[] = ['ttfb', 'fcp', 'lcp', 'cls', 'inp'];
  vitals.forEach((key) => {
    for (const frame of results?.[key]?.frames ?? []) {
      const fields: Array<{ name: string; labels?: Record<string, string> }> = frame?.schema?.fields ?? [];
      const columns: unknown[][] = frame?.data?.values ?? [];
      const valIdx = fields.findIndex((f) => f.name === 'Value' || f.name.startsWith('Value'));
      const pageIdx = fields.findIndex((f) => f.name === pageField);
      if (pageIdx >= 0 && valIdx >= 0) {
        const pages = columns[pageIdx] ?? [];
        const vals = columns[valIdx] ?? [];
        for (let i = 0; i < pages.length; i++) {
          const pageId = String(pages[i] ?? '').trim();
          const v = Number(vals[i]);
          if (pageId && Number.isFinite(v)) {
            ensure(pageId)[key] = v;
          }
        }
      } else if (valIdx >= 0) {
        const pageId = String(fields[valIdx]?.labels?.[pageField] ?? '').trim();
        const vals = columns[valIdx] ?? [];
        const last = Number(vals[vals.length - 1]);
        if (pageId && Number.isFinite(last)) {
          ensure(pageId)[key] = last;
        }
      }
    }

    for (const frame of results?.[`${key}_series`]?.frames ?? []) {
      const fields: Array<{ name: string; labels?: Record<string, string> }> = frame?.schema?.fields ?? [];
      const columns: unknown[][] = frame?.data?.values ?? [];
      const valIdx = fields.findIndex((f) => f.name === 'Value' || f.name.startsWith('Value'));
      if (valIdx >= 0) {
        const pageId = String(fields[valIdx]?.labels?.[pageField] ?? '').trim();
        if (pageId) {
          const row = ensure(pageId);
          row.series[key] = (columns[valIdx] ?? []).map(Number).filter((n) => Number.isFinite(n));
        }
      }
    }
  });

  return Array.from(map.values());
}

/**
 * Page Performance table matching Grafana Cloud Frontend Observability:
 * Search bar, Explore link, inline sparklines per vital, Errors count,
 * and click-row to open RouteDetailDrawer.
 */
export function PagePerformanceTable({
  service,
  environment,
  logsUid,
  clickHouseUid,
  clusterFilter,
  clusterLabel,
  onSelectRoute,
}: PagePerformanceTableProps) {
  const styles = useStyles2(getStyles);
  const theme = useTheme2();
  const { fromMs, toMs, from, to } = useTimeRange();
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('lcp');
  const [sortDesc, setSortDesc] = useState(true);

  const fl = otel.faroLoki;
  const co: LokiClusterOpts | undefined = useMemo(
    () => (clusterFilter ? { cluster: clusterFilter, clusterLabel } : undefined),
    [clusterFilter, clusterLabel]
  );
  const useClickHouse = Boolean(clickHouseUid && !logsUid);

  const { data: fetchedRows, loading } = useFetch<PagePerfRow[]>(async () => {
    if (useClickHouse && clickHouseUid) {
      const dsRef = { uid: clickHouseUid, type: 'grafana-clickhouse-datasource' };
      const res = await lastValueFrom(
        getBackendSrv().fetch<any>({
          url: '/api/ds/query',
          method: 'POST',
          data: {
            from: String(fromMs),
            to: String(toMs),
            queries: [
              { refId: 'A', datasource: dsRef, rawSql: perPageSql(service, environment), format: 1, queryType: 'sql' },
              {
                refId: 'B',
                datasource: dsRef,
                rawSql: perPageErrorsSql(service, environment),
                format: 1,
                queryType: 'sql',
              },
              {
                refId: 'C',
                datasource: dsRef,
                rawSql: perPageSeriesSql(service, environment),
                format: 1,
                queryType: 'sql',
              },
            ],
          },
        })
      );
      return parseClickHouseFrames(res.data?.results ?? {});
    }

    if (logsUid) {
      const dsRef = { uid: logsUid, type: 'loki' };
      const vitals: Array<{ key: VitalKey; field: string }> = [
        { key: 'ttfb', field: fl.ttfb },
        { key: 'fcp', field: fl.fcp },
        { key: 'lcp', field: fl.lcp },
        { key: 'cls', field: fl.cls },
        { key: 'inp', field: fl.inp },
      ];
      const queries = [
        // Direct ds/query has no Scenes $browser variable; omit the filter so
        // named-browser measurements (Chrome, etc.) are included.
        ...vitals.map(({ key, field }) => ({
          refId: key,
          datasource: dsRef,
          expr: lokiVitalByPageExpr(service, field, fl.pageUrl, '[$__range]', '', co),
          queryType: 'instant',
          instant: true,
        })),
        ...vitals.map(({ key, field }) => ({
          refId: `${key}_series`,
          datasource: dsRef,
          expr: lokiVitalByPageSeriesExpr(service, field, fl.pageUrl, '[5m]', '', co),
          queryType: 'range',
        })),
      ];
      const res = await lastValueFrom(
        getBackendSrv().fetch<any>({
          url: '/api/ds/query',
          method: 'POST',
          data: { from: String(fromMs), to: String(toMs), queries },
        })
      );
      return parseLokiFrames(res.data?.results ?? {}, fl.pageUrl);
    }

    return [];
  }, [service, environment, logsUid, clickHouseUid, clusterFilter, clusterLabel, fromMs, toMs]);
  const rows = useMemo(() => fetchedRows ?? [], [fetchedRows]);

  const exploreUrl = useMemo(() => {
    if (useClickHouse && clickHouseUid) {
      return buildExploreUrl({
        datasourceUid: clickHouseUid,
        queries: [{ refId: 'A', rawSql: perPageSql(service, environment), format: 1, queryType: 'sql' }],
        range: { from, to },
      });
    }
    if (logsUid) {
      return buildExploreUrl({
        datasourceUid: logsUid,
        queries: [{ refId: 'A', expr: lokiVitalByPageExpr(service, fl.lcp, fl.pageUrl, '[$__range]', undefined, co) }],
        range: { from, to },
      });
    }
    return undefined;
  }, [useClickHouse, clickHouseUid, logsUid, service, environment, from, to, fl.lcp, fl.pageUrl, co]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? rows.filter((r) => r.pageId.toLowerCase().includes(q)) : rows;
    return [...list].sort((a, b) => {
      if (sortBy === 'pageId') {
        return sortDesc ? b.pageId.localeCompare(a.pageId) : a.pageId.localeCompare(b.pageId);
      }
      const av = a[sortBy] ?? -1;
      const bv = b[sortBy] ?? -1;
      return sortDesc ? bv - av : av - bv;
    });
  }, [rows, search, sortBy, sortDesc]);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDesc(!sortDesc);
    } else {
      setSortBy(key);
      setSortDesc(key !== 'pageId');
    }
  };

  if (!logsUid && !clickHouseUid) {
    return null;
  }

  const vitalCols: Array<{ key: VitalKey; label: string }> = [
    { key: 'ttfb', label: 'TTFB' },
    { key: 'fcp', label: 'FCP' },
    { key: 'lcp', label: 'LCP' },
    { key: 'cls', label: 'CLS' },
    { key: 'inp', label: 'INP' },
  ];

  return (
    <div className={styles.card} data-testid="page-performance-table">
      <div className={styles.header}>
        <span className={styles.title}>Page Performance</span>
        <div className={styles.actions}>
          <Input
            prefix={<Icon name="search" />}
            placeholder="Search..."
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            width={28}
            aria-label="Search routes"
          />
          {exploreUrl && (
            <LinkButton href={exploreUrl} size="sm" variant="secondary" icon="compass">
              Explore
            </LinkButton>
          )}
        </div>
      </div>

      {loading && rows.length === 0 ? (
        <div className={styles.empty}>Loading page performance...</div>
      ) : filtered.length === 0 ? (
        <div className={styles.empty}>No page performance data in this range.</div>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th onClick={() => toggleSort('pageId')} className={styles.th}>
                  Page ID
                </th>
                {vitalCols.map((col) => (
                  <th key={col.key} onClick={() => toggleSort(col.key)} className={styles.th}>
                    {col.label}
                  </th>
                ))}
                <th onClick={() => toggleSort('errors')} className={styles.th}>
                  Errors
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const borderColor = rowSeverityColor(row, theme);
                return (
                  <Tooltip key={row.pageId} content="Click row to show route details" placement="top">
                    <tr
                      className={styles.row}
                      style={borderColor ? { boxShadow: `inset 2px 0 0 ${borderColor}` } : undefined}
                      onClick={() => onSelectRoute(row)}
                      data-testid={`page-perf-row-${row.pageId}`}
                    >
                      <td className={styles.pageCell}>{row.pageId}</td>
                      {vitalCols.map((col) => {
                        const val = row[col.key];
                        const color = vitalColor(col.key, val, theme);
                        return (
                          <td key={col.key} className={styles.vitalCell}>
                            <span className={styles.vitalVal} style={color ? { color } : undefined}>
                              {formatVitalCell(col.key, val)}
                            </span>
                            <Sparkline
                              data={row.series[col.key]}
                              color={theme.colors.text.secondary}
                              width={80}
                              height={20}
                            />
                          </td>
                        );
                      })}
                      <td
                        className={styles.errorsCell}
                        style={row.errors > 0 ? { color: theme.colors.error.text } : undefined}
                      >
                        {row.errors}
                      </td>
                    </tr>
                  </Tooltip>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  card: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(1.5)};
  `,
  header: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${theme.spacing(1)};
    margin-bottom: ${theme.spacing(1.5)};
    flex-wrap: wrap;
  `,
  title: css`
    font-size: ${theme.typography.base.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.primary};
  `,
  actions: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
  `,
  tableWrap: css`
    overflow-x: auto;
  `,
  table: css`
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  `,
  th: css`
    text-align: left;
    padding: ${theme.spacing(1, 1.5)};
    font-size: ${theme.typography.sm.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.secondary};
    border-bottom: 1px solid ${theme.colors.border.weak};
    cursor: pointer;
    user-select: none;
    &:hover {
      color: ${theme.colors.text.primary};
    }
  `,
  row: css`
    cursor: pointer;
    border-bottom: 1px solid ${theme.colors.border.weak};
    transition: background-color 0.12s ease;
    &:hover {
      background: ${theme.colors.action.hover};
    }
  `,
  pageCell: css`
    padding: ${theme.spacing(1.25, 1.5)};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.primary};
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
  vitalCell: css`
    padding: ${theme.spacing(1, 1.5)};
    white-space: nowrap;
    > * {
      display: inline-flex;
      vertical-align: middle;
    }
  `,
  vitalVal: css`
    min-width: 56px;
    margin-right: ${theme.spacing(1)};
    color: ${theme.colors.text.secondary};
  `,
  errorsCell: css`
    padding: ${theme.spacing(1.25, 1.5)};
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.text.secondary};
  `,
  empty: css`
    padding: ${theme.spacing(3)};
    text-align: center;
    color: ${theme.colors.text.secondary};
  `,
});
