import React, { useMemo } from 'react';
import { Alert, useStyles2 } from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import { EmbeddedScene, SceneFlexItem, SceneFlexLayout, SceneTimeRange, behaviors } from '@grafana/scenes';
import { DashboardCursorSync } from '@grafana/schema';
import { usePluginDatasources, usePluginLabelOverrides, useServiceAlias } from '../../../../utils/datasources';
import { useTimeRange } from '../../../../utils/timeRange';
import { useSceneTimeSync } from '../../../../utils/useSceneTimeSync';
import { sanitizeLabelValue } from '../../../../utils/sanitize';
import { otel } from '../../../../otelconfig';
import { buildClickStackUserActionsScene } from '../../../buildClickStackFrontendScene';
import { buildAttributionSection } from '../attribution';
import { histogramFilter } from '../queries/histogram-builders';
import type { FrontendSceneContext } from '../scene-context';

interface UserActionsPanelProps {
  namespace: string;
  service: string;
  environment?: string;
  hasLoki: boolean;
}

/**
 * User actions & Web Vitals attribution tab:
 * - ClickStack: Browser Events volume, Long Tasks P75, Top Browser Events
 * - Mimir/Loki: Web Vitals attribution (slowest LCP elements, INP interactions, CLS shifts)
 */
export function UserActionsPanel({ namespace, service, environment, hasLoki }: UserActionsPanelProps) {
  const styles = useStyles2(getStyles);
  const ds = usePluginDatasources(environment || undefined);
  const labelOverrides = usePluginLabelOverrides();
  const browserService = useServiceAlias(service);
  const { from, to, fromMs, toMs } = useTimeRange();

  const clickStackScene = useMemo(() => {
    if (!ds.clickHouseUid || ds.metricsUid) {
      return null;
    }
    return buildClickStackUserActionsScene({
      service: browserService,
      environment,
      from,
      to,
      clickHouseUid: ds.clickHouseUid,
    });
  }, [ds.clickHouseUid, ds.metricsUid, browserService, environment, from, to]);

  const attributionScene = useMemo(() => {
    if (!ds.metricsUid || !hasLoki) {
      return null;
    }
    const ctx: FrontendSceneContext = {
      metricsDs: { uid: ds.metricsUid },
      logsDs: { uid: ds.logsUid },
      service,
      namespace,
      environment,
      svcFilter: histogramFilter(
        sanitizeLabelValue(service),
        environment ? sanitizeLabelValue(environment) : undefined
      ),
      hasLoki,
      ah: otel.alloyHistogram,
      clusterFilter: !ds.isLogsEnvSpecific && environment ? environment : undefined,
      clusterLabel: labelOverrides.deploymentEnvLabel,
    };
    const row = buildAttributionSection(ctx);
    if (!row) {
      return null;
    }
    return new EmbeddedScene({
      $timeRange: new SceneTimeRange({ from, to }),
      $behaviors: [new behaviors.CursorSync({ sync: DashboardCursorSync.Crosshair })],
      controls: [],
      body: new SceneFlexLayout({
        direction: 'column',
        children: [new SceneFlexItem({ body: row })],
      }),
    });
  }, [ds, service, namespace, environment, hasLoki, labelOverrides, from, to]);

  const activeScene = clickStackScene ?? attributionScene;
  useSceneTimeSync(activeScene, fromMs, toMs);

  if (!activeScene) {
    return (
      <Alert severity="info" title="No user action telemetry">
        Enable ClickStack browser tracing or Faro Loki attribution to inspect user interactions, long tasks, and Web
        Vitals attribution.
      </Alert>
    );
  }

  return (
    <div className={styles.container}>
      <activeScene.Component model={activeScene} />
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  container: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(2)};
  `,
});
