import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getAppEvents, locationService, PluginPage } from '@grafana/runtime';
import {
  Alert,
  Badge,
  Button,
  Combobox,
  Dropdown,
  Icon,
  IconButton,
  Input,
  Menu,
  RadioButtonGroup,
  Stack,
  Text,
  useStyles2,
  useTheme2,
} from '@grafana/ui';
import { AppEvents, GrafanaTheme2, PageLayoutType } from '@grafana/data';
import {
  EmbeddedScene,
  PanelBuilders,
  SceneFlexItem,
  SceneFlexLayout,
  SceneQueryRunner,
  SceneTimeRange,
} from '@grafana/scenes';
import { css } from '@emotion/css';
import { buildAlertRuleUrl, getServices, ServiceSummary } from '../api/client';
import { getFleetOwnership, FleetOwnershipResponse } from '../api/ownership';
import { MonitoringTabs } from '../components/HubTabsBar';
import { HeaderTimeControls } from '../components/HeaderTimeControls';
import { Sparkline } from '../components/Sparkline';
import { TableSkeleton } from '../components/Skeleton';
import { useFetch } from '../utils/useFetch';
import { useTimeRange } from '../utils/timeRange';
import { useCapabilities, getMetricNames } from '../utils/capabilities';
import { usePluginDatasources } from '../utils/datasources';
import { useAppNavigate, sanitizeParam } from '../utils/navigation';
import { hasAlertRoutingContext } from '../utils/alertRouting';
import { extractEnvironmentOptions } from '../utils/options';
import { useUrlParams } from '../utils/useUrlState';
import { useMonitoringPageTransition } from '../utils/useMonitoringPageTransition';
import {
  BurnWindow,
  computeSlo,
  DEFAULT_SLO_TARGET,
  fetchFleetSloClickHouse,
  fetchFleetSloMetrics,
  fetchSloBurnTemplateUrl,
  FleetSloRow,
  formatSloTarget,
  SLO_TARGETS,
  sliSeriesClickHouseSql,
  sliSeriesPromExpr,
  SloComputed,
} from './tabs/overview/sloData';

const TARGET_OPTIONS = SLO_TARGETS.map((t) => ({ label: formatSloTarget(t), value: t }));

function parseTargetParam(raw: string | null): number {
  const n = raw === null ? NaN : Number(raw);
  return (SLO_TARGETS as readonly number[]).includes(n) ? n : DEFAULT_SLO_TARGET;
}

function formatCompactCount(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) {
    return '-';
  }
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1)} M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1)} K`;
  }
  return n.toLocaleString();
}

function buildBurndownSeries(svc: ServiceSummary | undefined, computed: SloComputed): number[] {
  if (!computed.enoughData || computed.budgetRemainingPct === null) {
    return [];
  }
  const end = Math.max(0, computed.budgetRemainingPct);
  const errs = svc?.errorSeries?.map((p) => p.v) ?? [];
  if (errs.length >= 2) {
    const start = Math.min(100, end + 15);
    const totalErr = errs.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    return errs.map((e) => {
      acc += e;
      return start - ((start - end) * acc) / totalErr;
    });
  }
  return [100, end];
}

function ExpandedSliChart({
  service,
  namespace,
  environment,
  metricsUid,
  clickHouseUid,
  callsMetric,
}: {
  service: string;
  namespace: string;
  environment?: string;
  metricsUid: string;
  clickHouseUid: string;
  callsMetric: string;
}) {
  const scene = useMemo(() => {
    const queryRunner =
      metricsUid && callsMetric
        ? new SceneQueryRunner({
            datasource: { uid: metricsUid, type: 'prometheus' },
            queries: [
              {
                refId: 'A',
                expr: sliSeriesPromExpr(callsMetric, service, namespace, environment),
                legendFormat: 'SLI %',
              },
            ],
          })
        : clickHouseUid
          ? new SceneQueryRunner({
              datasource: { uid: clickHouseUid, type: 'grafana-clickhouse-datasource' },
              queries: [
                {
                  refId: 'A',
                  rawSql: sliSeriesClickHouseSql(service, namespace, environment),
                  format: 0,
                  queryType: 'sql',
                } as never,
              ],
            })
          : null;

    if (!queryRunner) {
      return null;
    }

    return new EmbeddedScene({
      $timeRange: new SceneTimeRange({ from: 'now-28d', to: 'now' }),
      controls: [],
      body: new SceneFlexLayout({
        direction: 'column',
        children: [
          new SceneFlexItem({
            minHeight: 190,
            body: PanelBuilders.timeseries()
              .setTitle('SLI OVER 28D')
              .setData(queryRunner)
              .setUnit('percent')
              .setDecimals(2)
              .setCustomFieldConfig('fillOpacity', 20)
              .setColor({ mode: 'fixed', fixedColor: 'green' })
              .build(),
          }),
        ],
      }),
    });
  }, [metricsUid, clickHouseUid, callsMetric, service, namespace, environment]);

  if (!scene) {
    return null;
  }
  return <scene.Component model={scene} />;
}

function SlosPage() {
  const styles = useStyles2(getStyles);
  const transitionRef = useMonitoringPageTransition<HTMLDivElement>();
  const theme = useTheme2();
  const appNavigate = useAppNavigate();
  const [searchParams] = useSearchParams();
  const updateParams = useUrlParams();
  const { fromMs, toMs } = useTimeRange();

  const envFilter = sanitizeParam(searchParams.get('environment') ?? '');
  const target = parseTargetParam(searchParams.get('slo'));
  const [search, setSearch] = useState('');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [creatingKey, setCreatingKey] = useState<string | null>(null);

  const { caps } = useCapabilities();
  const { callsMetric } = getMetricNames(caps);
  const ds = usePluginDatasources(envFilter || undefined);

  const { data: services = [] } = useFetch<ServiceSummary[]>(
    () => getServices(fromMs, toMs, 60, false),
    [fromMs, toMs]
  );

  const { data: ownership } = useFetch<FleetOwnershipResponse>(() => getFleetOwnership(fromMs, toMs), [fromMs, toMs]);

  const {
    data: fleetPayload,
    loading,
    error,
    refetch: refetchFleet,
  } = useFetch<{ env: string; rows: FleetSloRow[] }>(async () => {
    const env = envFilter || '';
    if (ds.metricsUid && callsMetric) {
      return { env, rows: await fetchFleetSloMetrics(ds.metricsUid, callsMetric, envFilter || undefined) };
    }
    if (ds.clickHouseUid) {
      return { env, rows: await fetchFleetSloClickHouse(ds.clickHouseUid, envFilter || undefined) };
    }
    return { env, rows: [] };
  }, [ds.metricsUid, ds.clickHouseUid, callsMetric, envFilter]);

  // Drop stale rows when the environment selection no longer matches the payload.
  const fleetRows = fleetPayload && fleetPayload.env === (envFilter || '') ? fleetPayload.rows : null;

  const envOptions = useMemo(() => extractEnvironmentOptions(services ?? []), [services]);

  const serviceByKey = useMemo(() => {
    const map = new Map<string, ServiceSummary>();
    (services ?? []).forEach((s) => map.set(`${s.namespace ?? ''}/${s.name}`, s));
    return map;
  }, [services]);

  const ownerByService = useMemo(() => {
    const map = new Map<string, string>();
    Object.entries(ownership?.services ?? {}).forEach(([svcKey, o]) => {
      if (o?.team) {
        map.set(svcKey, o.team);
      }
    });
    return map;
  }, [ownership]);

  const computedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (fleetRows ?? [])
      .map((row) => {
        const key = `${row.namespace}/${row.service}`;
        const computed = computeSlo(row.raw, target);
        const svcSummary = serviceByKey.get(key);
        const team = ownerByService.get(row.service) ?? ownerByService.get(key);
        return { ...row, key, computed, svcSummary, team };
      })
      .filter(
        (r) =>
          !q ||
          r.service.toLowerCase().includes(q) ||
          r.namespace.toLowerCase().includes(q) ||
          (r.team ?? '').toLowerCase().includes(q)
      )
      .sort((a, b) => {
        const ab = a.computed.budgetRemainingPct ?? 999;
        const bb = b.computed.budgetRemainingPct ?? 999;
        return ab - bb;
      });
  }, [fleetRows, search, target, serviceByKey, ownerByService]);

  const createBurnAlert = async (namespace: string, service: string, win: BurnWindow) => {
    const opKey = `${namespace}/${service}/${win}`;
    setCreatingKey(opKey);
    try {
      const url = await fetchSloBurnTemplateUrl({
        namespace: namespace || undefined,
        service,
        environment: envFilter || undefined,
        target,
        window: win,
      });
      locationService.push(buildAlertRuleUrl(url));
    } catch (err) {
      getAppEvents().publish({
        type: AppEvents.alertError.name,
        payload: ['Could not prepare SLO burn-rate alert', err instanceof Error ? err.message : String(err)],
      });
    } finally {
      setCreatingKey(null);
    }
  };

  const statusColor = (status: SloComputed['status']) => {
    if (status === 'critical') {
      return theme.colors.error.text;
    }
    if (status === 'warning') {
      return theme.colors.warning.text;
    }
    if (status === 'healthy') {
      return theme.colors.success.text;
    }
    return theme.colors.text.secondary;
  };

  return (
    <PluginPage layout={PageLayoutType.Canvas}>
      <Stack direction="column" gap={2} ref={transitionRef}>
        <MonitoringTabs active="slos" />

        <div className={styles.header}>
          <div className={styles.titleRow}>
            <Text element="h2" variant="h2">
              SLOs
            </Text>
            <RadioButtonGroup
              size="sm"
              options={TARGET_OPTIONS}
              value={target}
              onChange={(v) => updateParams({ slo: String(v) }, { replace: true })}
            />
          </div>
          <HeaderTimeControls onRefresh={refetchFleet} isLoading={loading} />
        </div>

        <div className={styles.filterRow}>
          <Input
            prefix={<Icon name="search" />}
            placeholder="Search by name, service, or team..."
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            width={34}
            aria-label="Search SLOs"
          />
          {envOptions.length > 0 && (
            <Combobox
              options={[{ label: 'All environments', value: '' }, ...envOptions]}
              value={envFilter}
              onChange={(opt) => updateParams({ environment: opt?.value || null }, { replace: true })}
              width={22}
              placeholder="Environment"
              aria-label="Environment filter"
            />
          )}
        </div>

        {error && (
          <Alert severity="error" title="Could not load SLO metrics">
            {error}
          </Alert>
        )}

        {loading && !fleetRows ? (
          <TableSkeleton rows={6} />
        ) : computedRows.length === 0 ? (
          <Alert severity="info" title="No SLO objectives found">
            No services with sufficient span metrics or trace volume were found in the last 28 days.
          </Alert>
        ) : (
          <div className={styles.listCard} data-testid="slos-list">
            <div className={styles.colHeader}>
              <span>NAME</span>
              <span>SLI</span>
              <span>ERROR BUDGET</span>
              <span>BURNDOWN</span>
              <span>SERVICE · TEAM</span>
              <span>ALERTS</span>
              <span>ACTIONS</span>
            </div>

            {computedRows.map((row) => {
              const isExpanded = expandedKey === row.key;
              const { computed } = row;
              const sliColor = statusColor(computed.status);
              const burndown = buildBurndownSeries(row.svcSummary, computed);
              const canRouteAlert = hasAlertRoutingContext(row.namespace, envFilter);

              return (
                <div key={row.key} className={styles.rowBlock} data-testid={`slo-row-${row.service}`}>
                  <div
                    className={styles.summaryRow}
                    onClick={() => setExpandedKey(isExpanded ? null : row.key)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setExpandedKey(isExpanded ? null : row.key);
                      }
                    }}
                  >
                    <div className={styles.nameCell}>
                      <Icon name={isExpanded ? 'angle-down' : 'angle-right'} size="md" />
                      <div>
                        <div className={styles.sloName}>{row.service} — Availability</div>
                        <div className={styles.sloMeta}>
                          {row.namespace || 'default'} {envFilter ? `· ${envFilter}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className={styles.metricCell} style={{ color: sliColor }}>
                      {computed.compliancePct !== null ? `${computed.compliancePct.toFixed(2)}%` : '-'}
                    </div>

                    <div className={styles.metricCell} style={{ color: sliColor }}>
                      {computed.budgetRemainingPct !== null ? `${computed.budgetRemainingPct.toFixed(2)}%` : '-'}
                    </div>

                    <div className={styles.sparkCell}>
                      <Sparkline data={burndown} color={sliColor} width={110} height={26} />
                    </div>

                    <div className={styles.badgesCell} onClick={(e) => e.stopPropagation()}>
                      <Button
                        size="xs"
                        variant="secondary"
                        fill="outline"
                        onClick={() =>
                          appNavigate(
                            `services/${encodeURIComponent(row.namespace || '_')}/${encodeURIComponent(row.service)}`
                          )
                        }
                      >
                        {row.service}
                      </Button>
                      {row.team && <Badge text={row.team} color="blue" />}
                    </div>

                    <div className={styles.alertsCell}>
                      {computed.burnRate1h !== null ? (
                        <span>1h burn {computed.burnRate1h.toFixed(1)}x</span>
                      ) : (
                        <span className={styles.muted}>No burn</span>
                      )}
                    </div>

                    <div className={styles.actionsCell} onClick={(e) => e.stopPropagation()}>
                      <Dropdown
                        overlay={
                          <Menu>
                            <Menu.Item
                              label="Open service"
                              icon="apps"
                              onClick={() =>
                                appNavigate(
                                  `services/${encodeURIComponent(row.namespace || '_')}/${encodeURIComponent(row.service)}`
                                )
                              }
                            />
                            <Menu.Item
                              label="Create fast burn alert (1h)"
                              icon="bell"
                              disabled={!canRouteAlert || creatingKey !== null}
                              onClick={() => createBurnAlert(row.namespace, row.service, 'fast')}
                            />
                            <Menu.Item
                              label="Create slow burn alert (6h)"
                              icon="bell"
                              disabled={!canRouteAlert || creatingKey !== null}
                              onClick={() => createBurnAlert(row.namespace, row.service, 'slow')}
                            />
                          </Menu>
                        }
                      >
                        <IconButton name="ellipsis-v" aria-label={`Actions for ${row.service}`} />
                      </Dropdown>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className={styles.expandedBody} data-testid={`slo-expanded-${row.service}`}>
                      <div className={styles.statGrid}>
                        <div className={styles.statBox}>
                          <span className={styles.statLabel}>SLI (28D WINDOW)</span>
                          <span className={styles.statVal} style={{ color: sliColor }}>
                            {computed.compliancePct !== null ? `${computed.compliancePct.toFixed(2)}%` : '-'}
                          </span>
                        </div>
                        <div className={styles.statBox}>
                          <span className={styles.statLabel}>SLO TARGET</span>
                          <span className={styles.statVal} style={{ color: theme.colors.success.text }}>
                            {formatSloTarget(target)}
                          </span>
                        </div>
                        <div className={styles.statBox}>
                          <span className={styles.statLabel}>FAILURE EVENTS</span>
                          <span
                            className={styles.statVal}
                            style={{ color: row.failureEvents ? theme.colors.error.text : theme.colors.text.primary }}
                          >
                            {formatCompactCount(row.failureEvents)}
                          </span>
                        </div>
                        <div className={styles.statBox}>
                          <span className={styles.statLabel}>TOTAL EVENTS</span>
                          <span className={styles.statVal}>{formatCompactCount(row.raw.total30d)}</span>
                        </div>
                      </div>

                      <ExpandedSliChart
                        service={row.service}
                        namespace={row.namespace}
                        environment={envFilter || undefined}
                        metricsUid={ds.metricsUid}
                        clickHouseUid={ds.clickHouseUid}
                        callsMetric={callsMetric}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Stack>
    </PluginPage>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  header: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: ${theme.spacing(1.5)};
  `,
  titleRow: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(2)};
    flex-wrap: wrap;
  `,
  filterRow: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    flex-wrap: wrap;
  `,
  listCard: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
  `,
  colHeader: css`
    display: grid;
    grid-template-columns: 2.2fr 0.8fr 1fr 1.1fr 1.5fr 1fr 0.6fr;
    gap: ${theme.spacing(1)};
    padding: ${theme.spacing(0.5, 1.5)};
    font-size: ${theme.typography.sm.fontSize};
    color: ${theme.colors.text.secondary};
    font-weight: ${theme.typography.fontWeightMedium};
    letter-spacing: 0.04em;
  `,
  rowBlock: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
  `,
  summaryRow: css`
    display: grid;
    grid-template-columns: 2.2fr 0.8fr 1fr 1.1fr 1.5fr 1fr 0.6fr;
    gap: ${theme.spacing(1)};
    align-items: center;
    padding: ${theme.spacing(1.5)};
    cursor: pointer;
    &:hover {
      background: ${theme.colors.action.hover};
    }
  `,
  nameCell: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    min-width: 0;
  `,
  sloName: css`
    font-weight: ${theme.typography.fontWeightMedium};
    color: ${theme.colors.primary.text};
  `,
  sloMeta: css`
    font-size: ${theme.typography.sm.fontSize};
    color: ${theme.colors.text.secondary};
  `,
  metricCell: css`
    font-size: ${theme.typography.base.fontSize};
    font-weight: ${theme.typography.fontWeightMedium};
    font-variant-numeric: tabular-nums;
  `,
  sparkCell: css`
    display: flex;
    align-items: center;
  `,
  badgesCell: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(0.5)};
    flex-wrap: wrap;
  `,
  alertsCell: css`
    font-size: ${theme.typography.sm.fontSize};
    color: ${theme.colors.text.primary};
  `,
  muted: css`
    color: ${theme.colors.text.secondary};
  `,
  actionsCell: css`
    display: flex;
    justify-content: flex-end;
  `,
  expandedBody: css`
    border-top: 1px solid ${theme.colors.border.weak};
    padding: ${theme.spacing(2)};
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(2)};
  `,
  statGrid: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: ${theme.spacing(2)};
  `,
  statBox: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(0.5)};
  `,
  statLabel: css`
    font-size: ${theme.typography.sm.fontSize};
    color: ${theme.colors.text.secondary};
    letter-spacing: 0.04em;
  `,
  statVal: css`
    font-size: ${theme.typography.lg.fontSize};
    font-weight: ${theme.typography.fontWeightBold};
    font-variant-numeric: tabular-nums;
  `,
});

export default SlosPage;
