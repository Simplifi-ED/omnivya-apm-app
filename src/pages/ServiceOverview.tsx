import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { PluginPage, getAppEvents, locationService } from '@grafana/runtime';
import { useStyles2, Tab, TabsBar, Combobox, Alert, Dropdown, Menu, IconButton, LinkButton } from '@grafana/ui';
import { AppEvents, GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { useUrlString } from '../utils/useUrlState';
import { css } from '@emotion/css';
import { HeaderTimeControls } from '../components/HeaderTimeControls';
import { useSceneTimeSync } from '../utils/useSceneTimeSync';
import { buildTempoExploreUrl, buildLokiExploreUrl } from '../utils/explore';
import { FrameworkBadge } from '../components/FrameworkBadge';
import { ScorecardBadge } from '../components/ScorecardBadge';
import { OwnershipCard } from '../components/OwnershipCard';
import { getOwnership, Ownership } from '../api/ownership';
import { useFetch } from '../utils/useFetch';
import { PageHeader } from '../components/PageHeader';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { DataState } from '../components/DataState';
import { usePluginDatasources, useHasEnvironmentOverrides, usePluginLabelOverrides } from '../utils/datasources';
import { useTimeRange } from '../utils/timeRange';
import { useCapabilities, getMetricNames, getPyroscope } from '../utils/capabilities';
import { useAppNavigate, sanitizeParam } from '../utils/navigation';
import { hasAlertRoutingContext } from '../utils/alertRouting';
import { useServiceData } from '../utils/useServiceData';
import { getAlertTemplate, buildAlertRuleUrl, getFrontendMetrics } from '../api/client';
import { PLUGIN_BASE_URL } from '../constants';
import { buildServiceScene } from './buildServiceScene';
import { buildClickStackServiceScene } from './buildClickStackServiceScene';
import { OverviewTab } from './tabs/OverviewTab';
import { IssuesTab } from './tabs/IssuesTab';
import { TracesTab } from './tabs/TracesTab';
import { LogsTab } from './tabs/LogsTab';
import { DependenciesTab } from './tabs/DependenciesTab';
import { AlertsTab } from './tabs/AlertsTab';
import { BackendTab } from './tabs/BackendTab';
import { DatabaseTab } from './tabs/DatabaseTab';
import { ProfilingTab } from './tabs/ProfilingTab';
import { typographyFontSize } from '../utils/themeTypography';
import { useFrozenWhileHidden } from '../utils/useFrozenWhileHidden';

// 'backend' merges the former Endpoints (RED) + Runtime (USE) tabs into one
// tab (docs/ia-review-2.md). The legacy url values `tab=server` and
// `tab=runtime` remain bookmarked/linked and resolve to `backend` forever
// (see the alias mapping below and url-contract.md).
type TabId =
  'overview' | 'issues' | 'alerts' | 'backend' | 'database' | 'dependencies' | 'traces' | 'logs' | 'profiling';
const VALID_TABS: TabId[] = [
  'overview',
  'issues',
  'alerts',
  'backend',
  'database',
  'dependencies',
  'traces',
  'logs',
  'profiling',
];

const PERCENTILE_OPTIONS: Array<{ label: string; value: string }> = [
  { label: 'P50', value: '0.50' },
  { label: 'P90', value: '0.90' },
  { label: 'P95', value: '0.95' },
  { label: 'P99', value: '0.99' },
];

function ServiceOverview() {
  const { namespace: rawNamespace = '', service = '' } = useParams<{ namespace: string; service: string }>();
  // '_' is a placeholder for services with no namespace
  const namespace = rawNamespace === '_' ? '' : rawNamespace;
  // Remount the whole page when the route points at a different service:
  // fingerprints are service-agnostic, so component-local state (optimistic
  // triage overrides, probe results, filters, pagination) carried across an
  // in-place route change would apply one service's state to another.
  return <ServiceOverviewInner key={`${namespace}/${service}`} namespace={namespace} service={service} />;
}

function ServiceOverviewInner({ namespace, service }: { namespace: string; service: string }) {
  const appNavigate = useAppNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const styles = useStyles2(getStyles);
  const envFilter = sanitizeParam(searchParams.get('environment') ?? '');
  const canRouteAlert = hasAlertRoutingContext(namespace, envFilter);
  const ds = usePluginDatasources(envFilter || undefined);
  const hasEnvOverrides = useHasEnvironmentOverrides();
  const labelOverrides = usePluginLabelOverrides();
  const { from, to, fromMs, toMs } = useTimeRange();
  const { caps } = useCapabilities();
  const metrics = getMetricNames(caps);
  // Profiling tab is always visible (letter J). Real flame graphs when
  // capabilities.pyroscope.available; otherwise enablement empty-state (ticket 18).
  const pyroscope = getPyroscope(caps);
  const pyroscopeAvailable = pyroscope?.available === true;
  // Stable primitive refs for Scenes useMemo — avoids re-creating the entire
  // EmbeddedScene (and flashing panels) when object references change but
  // the underlying string values haven't.
  const metricsUid = ds.metricsUid;
  const tracesUid = ds.tracesUid;
  const logsUid = ds.logsUid;
  const clickHouseUid = ds.clickHouseUid;
  // Gate metric names on capabilities being loaded so the scene is never
  // built with wrong default metric names.  When caps is null the scene
  // will be null (loading state) until the /capabilities response arrives.
  const callsMetric = caps ? metrics.callsMetric : '';
  const durationBucket = caps ? metrics.durationBucket : '';
  const durationUnit = metrics.durationUnit;
  const rawTabParam = searchParams.get('tab') ?? '';
  // Legacy url aliases: `tab=server` (Endpoints) and `tab=runtime` were merged
  // into the Backend tab (docs/ia-review-2.md). Bookmarks/links using the old
  // values resolve to `backend` forever (url-contract.md).
  const tabParam = rawTabParam === 'server' || rawTabParam === 'runtime' ? 'backend' : rawTabParam;
  // A capability-gated tab whose datasource is known-unavailable would render
  // content while its TabsBar button is hidden — fall back to Overview then.
  // Profiling stays navigable with an empty/hint state when Pyroscope is absent.
  const clickHouseAvailable = caps?.clickHouse?.available === true;
  const tracesAvailable = clickHouseAvailable || caps?.tempo?.available !== false;
  const logsAvailable = clickHouseAvailable || caps?.loki?.available !== false;
  const tabUnavailable =
    caps != null &&
    ((['issues', 'logs'].includes(tabParam) && !logsAvailable) ||
      (tabParam === 'traces' && !tracesAvailable) ||
      (tabParam === 'dependencies' && caps.serviceGraph?.detected === false));
  const activeTab: TabId = VALID_TABS.includes(tabParam as TabId) && !tabUnavailable ? (tabParam as TabId) : 'overview';
  const setActiveTab = useCallback(
    (tab: TabId) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (tab === 'overview') {
          next.delete('tab');
        } else {
          next.set('tab', tab);
        }
        return next;
      });
    },
    [setSearchParams]
  );

  // Read trace filter params (set when navigating from endpoint → traces)
  const traceSpan = searchParams.get('traceSpan') ?? '';
  const traceStatus = searchParams.get('traceStatus') ?? '';
  const traceSpanKind = searchParams.get('traceSpanKind') ?? '';

  const onViewTraces = useCallback(
    (spanName: string, status?: string, spanKindRaw?: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', 'traces');
        if (spanName) {
          next.set('traceSpan', spanName);
        } else {
          next.delete('traceSpan');
        }
        if (status) {
          next.set('traceStatus', status);
        } else {
          next.delete('traceStatus');
        }
        if (spanKindRaw) {
          next.set('traceSpanKind', spanKindRaw);
        } else {
          next.delete('traceSpanKind');
        }
        return next;
      });
    },
    [setSearchParams]
  );
  const [percentile, setPercentile] = useUrlString('percentile', '0.95');

  // Track which tabs have been visited so we keep them mounted. Derived
  // during render (state-adjustment pattern) — an effect would mount the
  // newly-activated tab one render late and trip set-state-in-effect lint.
  const [visitedTabs, setVisitedTabs] = useState<Set<TabId>>(new Set(['overview']));
  if (!visitedTabs.has(activeTab)) {
    setVisitedTabs(new Set(visitedTabs).add(activeTab));
  }

  // Freeze time props for hidden visited tabs so their SceneQueryRunners do not
  // rebuild/re-query on every global time-range change.
  const overviewFrom = useFrozenWhileHidden(from, activeTab === 'overview');
  const overviewTo = useFrozenWhileHidden(to, activeTab === 'overview');
  const overviewFromMs = useFrozenWhileHidden(fromMs, activeTab === 'overview');
  const overviewToMs = useFrozenWhileHidden(toMs, activeTab === 'overview');
  const tracesFrom = useFrozenWhileHidden(from, activeTab === 'traces');
  const tracesTo = useFrozenWhileHidden(to, activeTab === 'traces');
  const backendFromMs = useFrozenWhileHidden(fromMs, activeTab === 'backend');
  const backendToMs = useFrozenWhileHidden(toMs, activeTab === 'backend');
  const databaseFromMs = useFrozenWhileHidden(fromMs, activeTab === 'database');
  const databaseToMs = useFrozenWhileHidden(toMs, activeTab === 'database');
  const databaseFrom = useFrozenWhileHidden(from, activeTab === 'database');
  const databaseTo = useFrozenWhileHidden(to, activeTab === 'database');
  const logsFrom = useFrozenWhileHidden(from, activeTab === 'logs');
  const logsTo = useFrozenWhileHidden(to, activeTab === 'logs');
  // Overview + Dependencies tabs share useServiceData — freeze while neither is visible.
  const serviceDataActive = activeTab === 'overview' || activeTab === 'dependencies';
  const serviceDataFromMs = useFrozenWhileHidden(fromMs, serviceDataActive);
  const serviceDataToMs = useFrozenWhileHidden(toMs, serviceDataActive);

  // All service data fetching is encapsulated in this hook
  const {
    framework,
    envOptions,
    hasServerSpans,
    operations,
    opsLoading,
    opsError,
    connected,
    connectedLoading,
    depsResp,
    depsLoading,
    depsError,
    health,
    healthLoading,
  } = useServiceData({ service, namespace, envFilter, fromMs: serviceDataFromMs, toMs: serviceDataToMs });
  const { data: ownership, loading: ownershipLoading } = useFetch<Ownership>(
    () => getOwnership(namespace, service),
    [namespace, service]
  );

  const percentileLabel = PERCENTILE_OPTIONS.find((o) => o.value === percentile)?.label ?? 'P95';

  // Scenes for RED panels — Prom when metrics DS is set; otherwise ClickHouse
  // spanmetrics/traces (ClickStack-primary). Null only when neither path works.
  const scene = useMemo(() => {
    if (metricsUid) {
      return buildServiceScene({
        service,
        namespace,
        envFilter,
        percentile,
        percentileLabel,
        from: overviewFrom,
        to: overviewTo,
        metricsUid,
        tracesUid,
        logsUid,
        callsMetric,
        durationBucket,
        durationUnit,
        hasServerSpans,
        serviceNameLabel: labelOverrides.serviceNameLabel,
        serviceNamespaceLabel: labelOverrides.serviceNamespaceLabel,
        deploymentEnvLabel: labelOverrides.deploymentEnvLabel,
      });
    }
    if (clickHouseUid) {
      return buildClickStackServiceScene({
        service,
        namespace,
        envFilter,
        percentile,
        percentileLabel,
        from: overviewFrom,
        to: overviewTo,
        clickHouseUid,
        hasServerSpans,
        durationUnit,
      });
    }
    return null;
  }, [
    service,
    namespace,
    envFilter,
    percentile,
    percentileLabel,
    overviewFrom,
    overviewTo,
    metricsUid,
    tracesUid,
    logsUid,
    clickHouseUid,
    callsMetric,
    durationBucket,
    durationUnit,
    hasServerSpans,
    labelOverrides.serviceNameLabel,
    labelOverrides.serviceNamespaceLabel,
    labelOverrides.deploymentEnvLabel,
  ]);

  // Key that changes when the scene is rebuilt — forces React to unmount/remount
  // the Scenes component so it properly re-activates with the new model.
  const sceneKey = `${metricsUid}|${clickHouseUid}|${callsMetric}|${durationBucket}|${hasServerSpans}|${envFilter}|${percentile}`;

  // Follow the global header time range: the scene rebuilds on from/to string
  // changes, this re-resolves relative ranges in place on a refresh tick.
  useSceneTimeSync(scene, overviewFromMs, overviewToMs);

  const onNavigateService = useCallback(
    (name: string) => {
      appNavigate(`services/_/${encodeURIComponent(name)}`);
    },
    [appNavigate]
  );

  // "Alert on error rate" (#65): fetch the server-rendered template (uses the
  // backend-detected spanmetrics calls metric) and open Grafana's pre-filled
  // new-alert-rule form. returnTo brings the user back here after save/cancel.
  const [creatingAlert, setCreatingAlert] = useState(false);
  const onErrorRateAlert = useCallback(async () => {
    setCreatingAlert(true);
    try {
      const template = await getAlertTemplate('error-rate', {
        namespace: namespace || undefined,
        service,
        environment: envFilter || undefined,
      });
      locationService.push(buildAlertRuleUrl(template.url));
    } catch (err) {
      setCreatingAlert(false);
      getAppEvents().publish({
        type: AppEvents.alertError.name,
        payload: ['Could not prepare alert rule', err instanceof Error ? err.message : String(err)],
      });
    }
  }, [namespace, service, envFilter]);

  const [hasFrontend, setHasFrontend] = useState(false);
  useEffect(() => {
    let cancelled = false;
    getFrontendMetrics(namespace, service, envFilter || undefined)
      .then((res) => {
        if (!cancelled) {
          setHasFrontend(Boolean(res?.available));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHasFrontend(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [namespace, service, envFilter]);

  // Legacy URL migration: ?tab=frontend now lives at /frontend/:namespace/:service.
  if (tabParam === 'frontend') {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('tab');
    if (nextParams.has('exceptionHash') || nextParams.has('issueId')) {
      nextParams.set('tab', 'errors');
    } else if (nextParams.has('sessionId')) {
      nextParams.set('tab', 'sessions');
    }
    const qs = nextParams.toString();
    const nsSeg = encodeURIComponent(namespace || '_');
    return (
      <Navigate
        to={`${PLUGIN_BASE_URL}/frontend/${nsSeg}/${encodeURIComponent(service)}${qs ? `?${qs}` : ''}`}
        replace
      />
    );
  }

  // Service detail pages always use Canvas layout (no plugin-level header)
  return (
    <PluginPage layout={PageLayoutType.Canvas}>
      <div className={styles.container}>
        <PageHeader
          title={
            <>
              {namespace ? `${namespace}/` : ''}
              {service}
            </>
          }
          backLabel="Services"
          onBack={() => appNavigate('services')}
          after={
            <>
              {framework ? <FrameworkBadge framework={framework} /> : null}
              <OwnershipCard data={ownership ?? null} loading={ownershipLoading} compact />
              <ScorecardBadge namespace={namespace} service={service} environment={envFilter || undefined} />
              {hasFrontend && (
                <LinkButton
                  href={`${PLUGIN_BASE_URL}/frontend/${encodeURIComponent(namespace || '_')}/${encodeURIComponent(service)}${envFilter ? `?environment=${encodeURIComponent(envFilter)}` : ''}`}
                  size="sm"
                  variant="secondary"
                  icon="monitor"
                >
                  Frontend Observability
                </LinkButton>
              )}
            </>
          }
          controls={
            <>
              {activeTab === 'overview' && (
                <>
                  <label className={styles.controlLabel}>Percentile:</label>
                  <Combobox
                    options={PERCENTILE_OPTIONS}
                    value={percentile}
                    onChange={(v) => setPercentile(v.value ?? '0.95')}
                    width={10}
                  />
                </>
              )}
              {envOptions.length > 1 && (
                <Combobox
                  options={[{ label: 'All environments', value: '' }, ...envOptions]}
                  value={envFilter}
                  onChange={(v) => {
                    const next = new URLSearchParams(searchParams);
                    if (v.value) {
                      next.set('environment', v.value);
                    } else {
                      next.delete('environment');
                    }
                    setSearchParams(next, { replace: true });
                  }}
                  width={20}
                  placeholder="Environment"
                />
              )}
              <HeaderTimeControls />
              {/* Secondary actions live in a kebab so the header holds one
                  line at 1280px now that the time picker owns the width. */}
              <Dropdown
                overlay={
                  <Menu>
                    {/* Explore deep links only when Tempo/Loki UIDs exist (no broken CH-only links). */}
                    {Boolean(ds.tracesUid) && caps?.tempo?.available !== false && (
                      <Menu.Item
                        label="Open traces in Explore"
                        icon="compass"
                        url={buildTempoExploreUrl(ds.tracesUid, service, { namespace })}
                      />
                    )}
                    {Boolean(ds.logsUid) && caps?.loki?.available !== false && (
                      <Menu.Item
                        label="Open logs in Explore"
                        icon="document-info"
                        url={buildLokiExploreUrl(ds.logsUid, service, {
                          namespace,
                          serviceNameLabel: labelOverrides.serviceNameLabel,
                          serviceNamespaceLabel: labelOverrides.serviceNamespaceLabel,
                        })}
                      />
                    )}
                    <Menu.Item
                      label={
                        !canRouteAlert
                          ? 'Alert on error rate — select a team and exactly one environment'
                          : creatingAlert
                            ? 'Creating alert…'
                            : 'Alert on error rate'
                      }
                      icon="bell"
                      disabled={creatingAlert || !canRouteAlert}
                      onClick={onErrorRateAlert}
                    />
                  </Menu>
                }
              >
                <IconButton name="ellipsis-v" aria-label="More actions" tooltip="More actions" />
              </Dropdown>
            </>
          }
        />

        {/* Tabs — hide when required datasource is unavailable */}
        <TabsBar>
          <Tab label="Overview" active={activeTab === 'overview'} onChangeTab={() => setActiveTab('overview')} />
          {logsAvailable && (
            <Tab label="Issues" active={activeTab === 'issues'} onChangeTab={() => setActiveTab('issues')} />
          )}
          <Tab label="Alerts" active={activeTab === 'alerts'} onChangeTab={() => setActiveTab('alerts')} />
          <Tab label="Backend" active={activeTab === 'backend'} onChangeTab={() => setActiveTab('backend')} />
          <Tab label="Database" active={activeTab === 'database'} onChangeTab={() => setActiveTab('database')} />
          {caps?.serviceGraph?.detected !== false && (
            <Tab
              label="Dependencies"
              active={activeTab === 'dependencies'}
              onChangeTab={() => setActiveTab('dependencies')}
            />
          )}
          {tracesAvailable && (
            <Tab label="Traces" active={activeTab === 'traces'} onChangeTab={() => setActiveTab('traces')} />
          )}
          {logsAvailable && <Tab label="Logs" active={activeTab === 'logs'} onChangeTab={() => setActiveTab('logs')} />}
          <Tab label="Profiling" active={activeTab === 'profiling'} onChangeTab={() => setActiveTab('profiling')} />
        </TabsBar>

        {/* Info banner when viewing without environment filter and env overrides are configured */}
        {!envFilter && hasEnvOverrides && (activeTab === 'traces' || activeTab === 'logs') && (
          <Alert severity="info" title="Default datasource" style={{ marginTop: 8, marginBottom: 0 }}>
            Traces and logs are shown from the default datasource. Select an environment to view data from the
            environment-specific datasource.
          </Alert>
        )}

        {/* Tab content — keep visited tabs mounted to avoid re-fetching */}
        <div className={styles.tabContent}>
          <div style={{ display: activeTab === 'overview' ? undefined : 'none' }}>
            <ErrorBoundary label="Overview tab" resetKeys={[namespace, service, activeTab]}>
              <OverviewTab
                scene={scene}
                namespace={namespace}
                environment={envFilter || undefined}
                sceneKey={sceneKey}
                operations={operations}
                opsLoading={opsLoading}
                opsError={opsError ?? null}
                connected={connected ?? undefined}
                dependencies={depsResp?.dependencies}
                health={health}
                healthLoading={healthLoading}
                service={service}
                onViewAllOperations={() => setActiveTab('backend')}
                onViewAllDependencies={() => setActiveTab('dependencies')}
                onViewTraces={caps?.tempo?.available !== false ? onViewTraces : undefined}
                onNavigateDependency={(depName: string, depType: string) => {
                  if (depType === 'service') {
                    appNavigate(`services/_/${encodeURIComponent(depName)}`);
                  } else {
                    appNavigate(`dependencies/${encodeURIComponent(depName)}`);
                  }
                }}
              />
            </ErrorBoundary>
          </div>

          {visitedTabs.has('issues') && (
            <div style={{ display: activeTab === 'issues' ? undefined : 'none' }}>
              <ErrorBoundary label="Issues tab" resetKeys={[namespace, service, activeTab]}>
                <IssuesTab
                  service={service}
                  namespace={namespace}
                  clickHouseUid={clickHouseUid}
                  environment={envFilter}
                />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('alerts') && (
            <div style={{ display: activeTab === 'alerts' ? undefined : 'none' }}>
              <ErrorBoundary label="Alerts tab" resetKeys={[namespace, service, activeTab]}>
                <AlertsTab service={service} namespace={namespace} environment={envFilter} />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('traces') && (
            <div
              style={{
                display: activeTab === 'traces' ? 'flex' : 'none',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
              }}
            >
              <ErrorBoundary label="Traces tab" resetKeys={[namespace, service, activeTab]}>
                <TracesTab
                  key={`${traceSpan}|${traceStatus}|${traceSpanKind}`}
                  service={service}
                  namespace={namespace}
                  tracesUid={ds.tracesUid}
                  clickHouseUid={clickHouseUid}
                  from={tracesFrom}
                  to={tracesTo}
                  active={activeTab === 'traces'}
                  initialSpan={traceSpan}
                  initialStatus={traceStatus}
                  initialSpanKind={traceSpanKind}
                />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('backend') && (
            <div style={{ display: activeTab === 'backend' ? undefined : 'none' }}>
              <ErrorBoundary label="Backend tab" resetKeys={[namespace, service, activeTab]}>
                <BackendTab
                  service={service}
                  namespace={namespace}
                  fromMs={backendFromMs}
                  toMs={backendToMs}
                  environment={envFilter || undefined}
                  onViewTraces={onViewTraces}
                />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('database') && (
            <div style={{ display: activeTab === 'database' ? undefined : 'none' }}>
              <ErrorBoundary label="Database tab" resetKeys={[namespace, service, activeTab]}>
                <DatabaseTab
                  service={service}
                  namespace={namespace}
                  environment={envFilter || undefined}
                  fromMs={databaseFromMs}
                  toMs={databaseToMs}
                  from={databaseFrom}
                  to={databaseTo}
                  onViewTraces={tracesAvailable ? onViewTraces : undefined}
                />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('dependencies') && (
            <div style={{ display: activeTab === 'dependencies' ? undefined : 'none' }}>
              <ErrorBoundary label="Dependencies tab" resetKeys={[namespace, service, activeTab]}>
                <DependenciesTab
                  service={service}
                  callers={connected?.inbound}
                  callersLoading={connectedLoading}
                  dependencies={depsResp?.dependencies}
                  depsLoading={depsLoading}
                  depsError={depsError}
                  onNavigateService={onNavigateService}
                  onNavigateDependency={(name: string) => {
                    appNavigate(`dependencies/${encodeURIComponent(name)}`);
                  }}
                />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('logs') && (
            <div
              style={{
                display: activeTab === 'logs' ? 'flex' : 'none',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
              }}
            >
              <ErrorBoundary label="Logs tab" resetKeys={[namespace, service, activeTab]}>
                <LogsTab
                  service={service}
                  namespace={namespace}
                  logsUid={ds.logsUid}
                  clickHouseUid={clickHouseUid}
                  from={logsFrom}
                  to={logsTo}
                  active={activeTab === 'logs'}
                  serviceNameLabel={labelOverrides.serviceNameLabel}
                  clusterFilter={!ds.isLogsEnvSpecific ? envFilter || undefined : undefined}
                  clusterLabel={labelOverrides.deploymentEnvLabel}
                />
              </ErrorBoundary>
            </div>
          )}

          {visitedTabs.has('profiling') && (
            <div
              style={{
                display: activeTab === 'profiling' ? 'flex' : 'none',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
              }}
            >
              <ErrorBoundary label="Profiling tab" resetKeys={[namespace, service, activeTab]}>
                {pyroscopeAvailable ? (
                  <ProfilingTab service={service} namespace={namespace} pyroscopeUid={pyroscope?.uid ?? ''} />
                ) : (
                  <DataState
                    empty
                    emptyTitle="Pyroscope not configured"
                    emptyMessage={
                      <>
                        Continuous profiling needs a Grafana Pyroscope datasource (ticket 18). Install{' '}
                        <code>grafana-pyroscope-datasource</code>, provision a DS (suggested UID <code>pyroscope</code>
                        ), optionally set plugin <code>jsonData.pyroscopeDataSource.uid</code>, then confirm{' '}
                        <code>capabilities.pyroscope.available</code>. See docs/configuration.md § Profiling. No fake
                        profiles are shown.
                      </>
                    }
                  >
                    {null}
                  </DataState>
                )}
              </ErrorBoundary>
            </div>
          )}
        </div>
      </div>
    </PluginPage>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  container: css`
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    padding: 0;
  `,
  tabContent: css`
    margin-top: ${theme.spacing(2)};
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  `,
  controlLabel: css`
    color: ${theme.colors.text.secondary};
    font-size: ${typographyFontSize(theme, 'sm')};
  `,
});

export default ServiceOverview;
