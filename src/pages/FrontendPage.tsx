import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getBackendSrv, PluginPage } from '@grafana/runtime';
import { lastValueFrom } from 'rxjs';
import { Alert, Combobox, Stack, Tab, TabContent, TabsBar, Text, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2, PageLayoutType } from '@grafana/data';
import { css } from '@emotion/css';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneTimeRange, behaviors } from '@grafana/scenes';
import { DashboardCursorSync } from '@grafana/schema';
import { getFrontendMetrics, getFrontendSessions, getIssues, getServices, ServiceSummary } from '../api/client';
import { PLUGIN_BASE_URL } from '../constants';
import { HeaderTimeControls } from '../components/HeaderTimeControls';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { PanelSkeleton } from '../components/Skeleton';
import { useFetch } from '../utils/useFetch';
import { useTimeRange } from '../utils/timeRange';
import { sanitizeParam } from '../utils/navigation';
import { useUrlParams } from '../utils/useUrlState';
import { usePluginDatasources, usePluginLabelOverrides, useServiceAlias } from '../utils/datasources';
import { useSceneTimeSync } from '../utils/useSceneTimeSync';
import { sanitizeLabelValue } from '../utils/sanitize';
import { otel } from '../otelconfig';
import { buildDeployAnnotationsLayer } from './buildServiceScene';
import { clickStackFrontendWhere } from './tabs/frontend/queries/clickstack-builders';
import { buildClickStackFrontendScene } from './buildClickStackFrontendScene';
import {
  histogramFilter,
  buildPageLoadsAndErrorsSection,
  buildTrendsSection,
  buildBrowserBreakdownSection,
  type FrontendSceneContext,
} from './tabs/frontend';
import { FrontendFilterBar } from './tabs/frontend/components/FrontendFilterBar';
import { FrontendKpiStrip } from './tabs/frontend/components/FrontendKpiStrip';
import { PagePerformanceTable, type PagePerfRow } from './tabs/frontend/components/PagePerformanceTable';
import { RouteDetailDrawer } from './tabs/frontend/components/RouteDetailDrawer';
import { IssuesTable } from './tabs/frontend/components/IssuesTable';
import { VersionsPanel } from './tabs/frontend/components/VersionsPanel';
import { SessionsPanel } from './tabs/frontend/components/SessionsPanel';
import { SessionDetailView } from './tabs/frontend/components/SessionDetailView';
import { FeedbackPanel } from './tabs/frontend/components/FeedbackPanel';
import { UserActionsPanel } from './tabs/frontend/components/UserActionsPanel';
import { FrontendSettingsPanel } from './tabs/frontend/components/FrontendSettingsPanel';
import { ExceptionDrawer } from './tabs/frontend/components/ExceptionDrawer';
import { useExceptionDrawerState } from './tabs/frontend/useExceptionDrawer';

export type FrontendTabId = 'overview' | 'errors' | 'sessions' | 'actions' | 'settings';

const FRONTEND_TABS: Array<{
  id: FrontendTabId;
  label: string;
}> = [
  { id: 'overview', label: 'Overview' },
  { id: 'errors', label: 'Errors' },
  { id: 'sessions', label: 'Sessions' },
  { id: 'actions', label: 'User actions' },
  { id: 'settings', label: 'Settings' },
];

const VALID_TABS = new Set<FrontendTabId>(FRONTEND_TABS.map((t) => t.id));

function FrontendPage() {
  const { namespace: rawNamespace = '', service: rawService = '' } = useParams<{
    namespace?: string;
    service?: string;
  }>();
  const namespace = rawNamespace === '_' ? '' : decodeURIComponent(rawNamespace);
  const service = decodeURIComponent(rawService);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const updateParams = useUrlParams();
  const styles = useStyles2(getStyles);
  const { from, to, fromMs, toMs } = useTimeRange();

  const { data: services, loading: servicesLoading } = useFetch<ServiceSummary[]>(
    () => getServices(fromMs, toMs, 60, false),
    [fromMs, toMs]
  );

  const frontendApps = useMemo(() => {
    const list = (services ?? []).filter((s) => s.hasFrontend);
    if (service && !list.some((s) => s.name === service && (s.namespace ?? '') === namespace)) {
      return [
        {
          name: service,
          namespace,
          environment: '',
          rate: 0,
          errorRate: 0,
          p95Duration: 0,
          hasFrontend: true,
        } as ServiceSummary,
        ...list,
      ];
    }
    return list;
  }, [services, service, namespace]);

  useEffect(() => {
    if (!service && !servicesLoading && frontendApps.length > 0) {
      const first = frontendApps[0];
      const nsSeg = encodeURIComponent(first.namespace || '_');
      const svcSeg = encodeURIComponent(first.name);
      const qs = searchParams.toString();
      navigate(`${PLUGIN_BASE_URL}/frontend/${nsSeg}/${svcSeg}${qs ? `?${qs}` : ''}`, { replace: true });
    }
  }, [service, servicesLoading, frontendApps, navigate, searchParams]);

  const rawTab = searchParams.get('tab') as FrontendTabId | null;
  const activeTab: FrontendTabId = rawTab && VALID_TABS.has(rawTab) ? rawTab : 'overview';
  const envFilter = sanitizeParam(searchParams.get('environment') ?? '');

  const environments = useMemo(() => {
    const set = new Set<string>();
    (services ?? []).filter((s) => s.name === service && s.environment).forEach((s) => set.add(s.environment!));
    return Array.from(set).sort();
  }, [services, service]);

  const appOptions = useMemo(
    () =>
      frontendApps.map((app) => {
        const ns = app.namespace || '_';
        return {
          label: app.namespace ? `${app.namespace}/${app.name}` : app.name,
          value: `${ns}/${app.name}`,
        };
      }),
    [frontendApps]
  );

  const selectedAppValue = service ? `${namespace || '_'}/${service}` : '';

  const onSelectApp = (val: string | undefined) => {
    if (!val) {
      return;
    }
    const slashIdx = val.indexOf('/');
    const nextNs = slashIdx >= 0 ? val.slice(0, slashIdx) : '_';
    const nextSvc = slashIdx >= 0 ? val.slice(slashIdx + 1) : val;
    const qs = searchParams.toString();
    navigate(
      `${PLUGIN_BASE_URL}/frontend/${encodeURIComponent(nextNs)}/${encodeURIComponent(nextSvc)}${qs ? `?${qs}` : ''}`
    );
  };

  return (
    <PluginPage layout={PageLayoutType.Canvas}>
      <Stack direction="column" gap={2}>
        <div className={styles.header}>
          <div className={styles.titleRow}>
            <Text element="h2" variant="h2">
              Frontend
            </Text>
            {appOptions.length > 0 && (
              <Combobox
                options={appOptions}
                value={selectedAppValue}
                onChange={(opt) => onSelectApp(opt?.value)}
                width={32}
                placeholder="Select frontend app"
                aria-label="Frontend application"
              />
            )}
          </div>
          <HeaderTimeControls />
        </div>

        {!service && servicesLoading ? (
          <PanelSkeleton height={280} />
        ) : !service && frontendApps.length === 0 ? (
          <FrontendSetupEmptyState />
        ) : (
          <FrontendAppBody
            key={`${namespace}/${service}`}
            namespace={namespace}
            service={service}
            environment={envFilter || undefined}
            activeTab={activeTab}
            environments={environments}
            from={from}
            to={to}
            fromMs={fromMs}
            toMs={toMs}
            onChangeTab={(tab) => updateParams({ tab: tab === 'overview' ? null : tab }, { replace: true })}
          />
        )}
      </Stack>
    </PluginPage>
  );
}

interface FrontendAppBodyProps {
  namespace: string;
  service: string;
  environment?: string;
  activeTab: FrontendTabId;
  environments: string[];
  from: string;
  to: string;
  fromMs: number;
  toMs: number;
  onChangeTab: (tab: FrontendTabId) => void;
}

function FrontendAppBody({
  namespace,
  service,
  environment,
  activeTab,
  environments,
  from,
  to,
  fromMs,
  toMs,
  onChangeTab,
}: FrontendAppBodyProps) {
  const styles = useStyles2(getStyles);
  const [searchParams] = useSearchParams();
  const updateParams = useUrlParams();
  const ds = usePluginDatasources(environment);
  const labelOverrides = usePluginLabelOverrides();
  const browserService = useServiceAlias(service);
  const clickStack = !ds.metricsUid;
  const [selectedRow, setSelectedRow] = useState<PagePerfRow | undefined>();

  const { data: metricsResp, loading: metricsLoading } = useFetch(
    () => getFrontendMetrics(namespace, service, environment),
    [namespace, service, environment]
  );
  const { data: sessionsResp } = useFetch(
    () => getFrontendSessions(namespace, service, fromMs, toMs, environment),
    [namespace, service, fromMs, toMs, environment]
  );
  const { data: issuesResp } = useFetch(
    () => getIssues(namespace, service, fromMs, toMs, environment),
    [namespace, service, fromMs, toMs, environment]
  );

  const {
    drawerHashes,
    drawerLoading,
    source: drawerSource,
    selectedGroupTitle,
    selectedIssueType,
    selectedIssueId,
    selectedHash,
    selectedSessionId,
    setSelectedSessionId,
    closeDrawer,
  } = useExceptionDrawerState(namespace, service, environment);

  const pageIdParam = searchParams.get('pageId') ?? '';
  const sessionIdParam = searchParams.get('sessionId') ?? '';

  const totalSessions = sessionsResp?.sessions?.length ?? null;
  const totalJsErrors = useMemo(() => {
    if (!issuesResp?.issues) {
      return null;
    }
    return issuesResp.issues.filter((i) => i.source === 'browser').reduce((sum, i) => sum + (i.count ?? 0), 0);
  }, [issuesResp]);

  const { data: pageLoadsCount } = useFetch<number | null>(async () => {
    if (!metricsResp?.available) {
      return null;
    }
    if (ds.metricsUid) {
      const ah = otel.alloyHistogram;
      const svcFilter = histogramFilter(
        sanitizeLabelValue(service),
        environment ? sanitizeLabelValue(environment) : undefined
      );
      const res = await lastValueFrom(
        getBackendSrv().fetch<any>({
          url: '/api/ds/query',
          method: 'POST',
          data: {
            from: String(fromMs),
            to: String(toMs),
            queries: [
              {
                refId: 'A',
                datasource: { uid: ds.metricsUid, type: 'prometheus' },
                expr: `sum(increase(${ah.fcp}_bucket{${svcFilter}, le="+Inf"}[$__range]))`,
                instant: true,
              },
            ],
          },
        })
      );
      const val = res.data?.results?.A?.frames?.[0]?.data?.values?.[1]?.[0];
      return typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : null;
    }
    if (ds.clickHouseUid) {
      const where = clickStackFrontendWhere(browserService, environment);
      const res = await lastValueFrom(
        getBackendSrv().fetch<any>({
          url: '/api/ds/query',
          method: 'POST',
          data: {
            from: String(fromMs),
            to: String(toMs),
            queries: [
              {
                refId: 'A',
                datasource: { uid: ds.clickHouseUid, type: 'grafana-clickhouse-datasource' },
                rawSql: `SELECT count() AS c FROM \`default\`.\`otel_traces\` WHERE ${where} AND SpanName = 'webvitals' AND $__timeFilter(Timestamp)`,
                format: 1,
                queryType: 'sql',
              },
            ],
          },
        })
      );
      const val = res.data?.results?.A?.frames?.[0]?.data?.values?.[0]?.[0];
      return typeof val === 'number' && Number.isFinite(val) ? val : null;
    }
    return null;
  }, [metricsResp?.available, ds.metricsUid, ds.clickHouseUid, service, browserService, environment, fromMs, toMs]);

  const hasLoki = metricsResp?.hasLoki ?? false;

  const promScene = useMemo(() => {
    if (!ds.metricsUid || !metricsResp?.available) {
      return null;
    }
    const ah = otel.alloyHistogram;
    const svcFilter = histogramFilter(
      sanitizeLabelValue(service),
      environment ? sanitizeLabelValue(environment) : undefined
    );
    const ctx: FrontendSceneContext = {
      metricsDs: { uid: ds.metricsUid },
      logsDs: { uid: ds.logsUid },
      service,
      namespace,
      environment,
      svcFilter,
      hasLoki,
      ah,
      clusterFilter: !ds.isLogsEnvSpecific && environment ? environment : undefined,
      clusterLabel: labelOverrides.deploymentEnvLabel,
    };

    const pageLoadsErrors = buildPageLoadsAndErrorsSection(ctx);
    const trends = buildTrendsSection(ctx);
    const browserRow = buildBrowserBreakdownSection(ctx);

    return new EmbeddedScene({
      $timeRange: new SceneTimeRange({ from, to }),
      $data: buildDeployAnnotationsLayer(service, environment),
      $behaviors: [new behaviors.CursorSync({ sync: DashboardCursorSync.Crosshair })],
      controls: [],
      body: new SceneFlexLayout({
        direction: 'column',
        children: [
          new SceneFlexItem({ body: pageLoadsErrors }),
          new SceneFlexItem({ body: trends }),
          ...(browserRow ? [new SceneFlexItem({ body: browserRow })] : []),
        ],
      }),
    });
  }, [ds, metricsResp?.available, service, namespace, environment, hasLoki, labelOverrides, from, to]);

  const clickStackScene = useMemo(() => {
    if (!clickStack || !ds.clickHouseUid || !metricsResp?.available) {
      return null;
    }
    return buildClickStackFrontendScene({
      service: browserService,
      environment,
      from,
      to,
      clickHouseUid: ds.clickHouseUid,
    });
  }, [clickStack, ds.clickHouseUid, metricsResp?.available, browserService, environment, from, to]);

  const overviewScene = promScene ?? clickStackScene;
  useSceneTimeSync(overviewScene, fromMs, toMs);

  return (
    <>
      <TabsBar>
        {FRONTEND_TABS.map((tab) => (
          <Tab key={tab.id} label={tab.label} active={activeTab === tab.id} onChangeTab={() => onChangeTab(tab.id)} />
        ))}
      </TabsBar>

      <div className={styles.filterStrip}>
        <FrontendFilterBar environments={environments} />
      </div>

      <TabContent className={styles.content}>
        <ErrorBoundary label={`Frontend ${activeTab}`} resetKeys={[namespace, service, activeTab]}>
          {activeTab === 'overview' && (
            <Stack direction="column" gap={2}>
              {metricsLoading ? (
                <PanelSkeleton height={220} />
              ) : !metricsResp?.available ? (
                <FrontendSetupEmptyState />
              ) : (
                <>
                  <FrontendKpiStrip
                    vitals={metricsResp.vitals}
                    pageLoads={pageLoadsCount}
                    jsErrors={totalJsErrors}
                    sessions={totalSessions}
                  />
                  {overviewScene && <overviewScene.Component model={overviewScene} />}
                  <PagePerformanceTable
                    service={browserService}
                    environment={environment}
                    logsUid={ds.logsUid}
                    clickHouseUid={ds.clickHouseUid}
                    clusterFilter={!ds.isLogsEnvSpecific && environment ? environment : undefined}
                    clusterLabel={labelOverrides.deploymentEnvLabel}
                    onSelectRoute={(row) => {
                      setSelectedRow(row);
                      updateParams({ pageId: row.pageId });
                    }}
                  />
                </>
              )}
            </Stack>
          )}

          {activeTab === 'errors' && (
            <Stack direction="column" gap={2}>
              <IssuesTable namespace={namespace} service={service} environment={environment} />
              <VersionsPanel
                namespace={namespace}
                service={service}
                environment={environment}
                hideWhenEmpty={!clickStack}
                clickStack={clickStack}
              />
            </Stack>
          )}

          {activeTab === 'sessions' && (
            <Stack direction="column" gap={2}>
              {sessionIdParam ? (
                <SessionDetailView
                  namespace={namespace}
                  service={service}
                  sessionId={sessionIdParam}
                  environment={environment}
                  session={sessionsResp?.sessions?.find((s) => s.sessionId === sessionIdParam)}
                  onBack={() => updateParams({ sessionId: null })}
                />
              ) : (
                <>
                  <SessionsPanel
                    namespace={namespace}
                    service={service}
                    environment={environment}
                    clickStack={clickStack}
                    onSelectSession={(sid) => updateParams({ sessionId: sid })}
                  />
                  <FeedbackPanel
                    namespace={namespace}
                    service={service}
                    environment={environment}
                    clickStack={clickStack}
                  />
                </>
              )}
            </Stack>
          )}

          {activeTab === 'actions' && (
            <UserActionsPanel namespace={namespace} service={service} environment={environment} hasLoki={hasLoki} />
          )}

          {activeTab === 'settings' && <FrontendSettingsPanel namespace={namespace} service={service} />}
        </ErrorBoundary>
      </TabContent>

      {pageIdParam && (
        <RouteDetailDrawer
          pageId={pageIdParam}
          row={selectedRow?.pageId === pageIdParam ? selectedRow : undefined}
          namespace={namespace}
          service={service}
          environment={environment}
          onClose={() => updateParams({ pageId: null })}
        />
      )}

      {(drawerLoading ||
        (drawerHashes && drawerHashes.length > 0) ||
        drawerSource === 'server' ||
        (drawerSource === 'browser' && !!selectedIssueId)) && (
        <ExceptionDrawer
          key={selectedIssueId || selectedHash}
          hashes={drawerHashes ?? []}
          source={drawerSource}
          resolving={drawerLoading}
          title={selectedGroupTitle}
          issueType={selectedIssueType}
          service={service}
          namespace={namespace}
          environment={environment}
          logsUid={ds.logsUid}
          selectedSessionId={selectedSessionId}
          onSessionChange={setSelectedSessionId}
          onClose={closeDrawer}
        />
      )}
    </>
  );
}

function FrontendSetupEmptyState() {
  return (
    <Alert severity="info" title="No frontend applications detected">
      <p>
        No browser telemetry was found in the selected time range. Instrument your web application with{' '}
        <a href="https://grafana.com/docs/faro-web-sdk/latest/" target="_blank" rel="noopener noreferrer">
          Grafana Faro Web SDK
        </a>
        ,{' '}
        <a
          href="https://opentelemetry.io/docs/languages/js/getting-started/browser/"
          target="_blank"
          rel="noopener noreferrer"
        >
          OpenTelemetry Browser
        </a>
        , or <code>@hyperdx/browser</code> to see Core Web Vitals, JS errors, and session replays here.
      </p>
    </Alert>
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
  `,
  filterStrip: css`
    padding: ${theme.spacing(0.5, 0)};
  `,
  content: css`
    padding-top: ${theme.spacing(0.5)};
  `,
});

export default FrontendPage;
