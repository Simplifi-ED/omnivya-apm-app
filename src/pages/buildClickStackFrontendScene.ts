import {
  EmbeddedScene,
  PanelBuilders,
  SceneFlexItem,
  SceneFlexLayout,
  SceneQueryRunner,
  SceneTimeRange,
  behaviors,
} from '@grafana/scenes';
import { DashboardCursorSync, GraphDrawStyle, GraphThresholdsStyleMode, ThresholdsMode } from '@grafana/schema';
import React from 'react';
import { LinkButton } from '@grafana/ui';
import { buildExploreUrl } from '../utils/explore';
import { VITAL_THRESHOLDS } from './tabs/frontend/constants';
import {
  browserBreakdownSql,
  browserEventsTopSql,
  browserEventsVolumeSql,
  interactivitySql,
  jsExceptionsSql,
  layoutStabilitySql,
  longtaskP75Sql,
  measurementsVolumeSql,
  pageLoadVitalsSql,
  ratingDistributionSql,
} from './tabs/frontend/queries/clickstack-builders';

const CH_DS_TYPE = 'grafana-clickhouse-datasource';

/** format: 0/2 timeseries frames; 1 = table (docs/clickstack-migration/audit.md). */
function chQuery(uid: string, rawSql: string, format: 0 | 1 | 2 = 0) {
  return new SceneQueryRunner({
    datasource: { uid, type: CH_DS_TYPE },
    queries: [
      {
        refId: 'A',
        rawSql,
        format,
        queryType: 'sql',
      } as never,
    ],
  });
}

export interface BuildClickStackFrontendSceneParams {
  service: string;
  environment?: string;
  from: string;
  to: string;
  clickHouseUid: string;
}

/**
 * HyperDX / ClickStack Frontend Overview scene — Page Loads & Errors bar chart,
 * 3-up Web Vitals p75 trends, and Browser Breakdown.
 */
export function buildClickStackFrontendScene({
  service,
  environment = '',
  from,
  to,
  clickHouseUid,
}: BuildClickStackFrontendSceneParams): EmbeddedScene | null {
  if (!service || !clickHouseUid) {
    return null;
  }
  const env = environment || '';

  const pageLoadsSql = measurementsVolumeSql(service, env);
  const errorsSql = jsExceptionsSql(service, env);
  const pageLoadsErrorsQ = new SceneQueryRunner({
    datasource: { uid: clickHouseUid, type: CH_DS_TYPE },
    queries: [
      { refId: 'A', rawSql: pageLoadsSql, format: 0, queryType: 'sql' } as never,
      { refId: 'B', rawSql: errorsSql, format: 0, queryType: 'sql' } as never,
    ],
  });
  const pageLoadsErrorsExplore = buildExploreUrl({
    datasourceUid: clickHouseUid,
    queries: [
      { refId: 'A', rawSql: pageLoadsSql, format: 0, queryType: 'sql' },
      { refId: 'B', rawSql: errorsSql, format: 0, queryType: 'sql' },
    ],
  });

  const pageLoadsErrorsRow = new SceneFlexLayout({
    direction: 'row',
    children: [
      new SceneFlexItem({
        minHeight: 220,
        body: PanelBuilders.timeseries()
          .setTitle('Page Loads & Errors')
          .setDescription('Page load measurements and JavaScript exceptions over time')
          .setData(pageLoadsErrorsQ)
          .setUnit('short')
          .setCustomFieldConfig('drawStyle', GraphDrawStyle.Bars)
          .setCustomFieldConfig('fillOpacity', 85)
          .setOverrides((b) => {
            b.matchFieldsWithName('measurements')
              .overrideDisplayName('Page Loads')
              .overrideColor({ mode: 'fixed', fixedColor: 'blue' });
            b.matchFieldsWithName('exceptions')
              .overrideDisplayName('JS Errors')
              .overrideColor({ mode: 'fixed', fixedColor: 'red' });
          })
          .setHeaderActions(
            React.createElement(
              LinkButton,
              {
                href: pageLoadsErrorsExplore,
                size: 'sm',
                variant: 'secondary',
                icon: 'compass',
                'aria-label': 'Explore Page Loads & Errors',
              },
              'Explore'
            )
          )
          .build(),
      }),
    ],
  });

  const pageLoadVitalsSqlStr = pageLoadVitalsSql(service, env);
  const inpSqlStr = interactivitySql(service, env);
  const clsSqlStr = layoutStabilitySql(service, env);

  const trendsRow = new SceneFlexLayout({
    direction: 'row',
    children: [
      new SceneFlexItem({
        minHeight: 240,
        body: PanelBuilders.timeseries()
          .setTitle('Page Load (TTFB, FCP, LCP) - p75')
          .setDescription('P75 LCP, FCP, and TTFB from HyperDX webvitals spans')
          .setData(chQuery(clickHouseUid, pageLoadVitalsSqlStr))
          .setUnit('ms')
          .setCustomFieldConfig('fillOpacity', 0)
          .setCustomFieldConfig('lineWidth', 1.5)
          .setOverrides((b) => {
            b.matchFieldsWithName('ttfb')
              .overrideDisplayName('TTFB')
              .overrideColor({ mode: 'fixed', fixedColor: 'purple' });
            b.matchFieldsWithName('fcp')
              .overrideDisplayName('FCP')
              .overrideColor({ mode: 'fixed', fixedColor: 'blue' });
            b.matchFieldsWithName('lcp')
              .overrideDisplayName('LCP')
              .overrideColor({ mode: 'fixed', fixedColor: 'light-blue' });
          })
          .setHeaderActions(
            React.createElement(
              LinkButton,
              {
                href: buildExploreUrl({
                  datasourceUid: clickHouseUid,
                  queries: [{ refId: 'A', rawSql: pageLoadVitalsSqlStr, format: 0, queryType: 'sql' }],
                }),
                size: 'sm',
                variant: 'secondary',
                icon: 'compass',
                'aria-label': 'Explore Page Load Vitals',
              },
              'Explore'
            )
          )
          .build(),
      }),
      new SceneFlexItem({
        minHeight: 240,
        body: PanelBuilders.timeseries()
          .setTitle('Cumulative Layout Shift (CLS) - p75')
          .setDescription('P75 Cumulative Layout Shift')
          .setData(chQuery(clickHouseUid, clsSqlStr))
          .setUnit('none')
          .setDecimals(3)
          .setCustomFieldConfig('fillOpacity', 0)
          .setCustomFieldConfig('lineWidth', 1.5)
          .setColor({ mode: 'fixed', fixedColor: 'purple' })
          .setCustomFieldConfig('thresholdsStyle', { mode: GraphThresholdsStyleMode.Dashed })
          .setThresholds({ mode: ThresholdsMode.Absolute, steps: VITAL_THRESHOLDS.cls })
          .setHeaderActions(
            React.createElement(
              LinkButton,
              {
                href: buildExploreUrl({
                  datasourceUid: clickHouseUid,
                  queries: [{ refId: 'A', rawSql: clsSqlStr, format: 0, queryType: 'sql' }],
                }),
                size: 'sm',
                variant: 'secondary',
                icon: 'compass',
                'aria-label': 'Explore CLS',
              },
              'Explore'
            )
          )
          .build(),
      }),
      new SceneFlexItem({
        minHeight: 240,
        body: PanelBuilders.timeseries()
          .setTitle('Input Response time (INP) - p75')
          .setDescription('P75 Interaction to Next Paint')
          .setData(chQuery(clickHouseUid, inpSqlStr))
          .setUnit('ms')
          .setCustomFieldConfig('fillOpacity', 0)
          .setCustomFieldConfig('lineWidth', 1.5)
          .setColor({ mode: 'fixed', fixedColor: 'purple' })
          .setCustomFieldConfig('thresholdsStyle', { mode: GraphThresholdsStyleMode.Dashed })
          .setThresholds({ mode: ThresholdsMode.Absolute, steps: VITAL_THRESHOLDS.inp })
          .setHeaderActions(
            React.createElement(
              LinkButton,
              {
                href: buildExploreUrl({
                  datasourceUid: clickHouseUid,
                  queries: [{ refId: 'A', rawSql: inpSqlStr, format: 0, queryType: 'sql' }],
                }),
                size: 'sm',
                variant: 'secondary',
                icon: 'compass',
                'aria-label': 'Explore INP',
              },
              'Explore'
            )
          )
          .build(),
      }),
    ],
  });

  const browserRow = new SceneFlexLayout({
    direction: 'row',
    children: [
      new SceneFlexItem({
        minHeight: 260,
        body: PanelBuilders.table()
          .setTitle('Browser Breakdown')
          .setDescription('Avg vitals by browser (UA joined via rum.sessionId)')
          .setData(chQuery(clickHouseUid, browserBreakdownSql(service, env), 1))
          .build(),
      }),
      new SceneFlexItem({
        minHeight: 260,
        width: '30%',
        body: PanelBuilders.piechart()
          .setTitle('Web Vitals Rating Distribution')
          .setDescription('good / needs-improvement / poor from CWV thresholds')
          .setData(chQuery(clickHouseUid, ratingDistributionSql(service, env), 1))
          .build(),
      }),
    ],
  });

  return new EmbeddedScene({
    $timeRange: new SceneTimeRange({ from, to }),
    $behaviors: [new behaviors.CursorSync({ sync: DashboardCursorSync.Crosshair })],
    controls: [],
    body: new SceneFlexLayout({
      direction: 'column',
      children: [
        new SceneFlexItem({ body: pageLoadsErrorsRow }),
        new SceneFlexItem({ body: trendsRow }),
        new SceneFlexItem({ body: browserRow }),
      ],
    }),
  });
}

/**
 * ClickStack User Actions scene — Browser Events volume, Long Tasks P75, and Top Browser Events.
 */
export function buildClickStackUserActionsScene({
  service,
  environment = '',
  from,
  to,
  clickHouseUid,
}: BuildClickStackFrontendSceneParams): EmbeddedScene | null {
  if (!service || !clickHouseUid) {
    return null;
  }
  const env = environment || '';

  const eventsRow = new SceneFlexLayout({
    direction: 'row',
    children: [
      new SceneFlexItem({
        minHeight: 220,
        body: PanelBuilders.timeseries()
          .setTitle('Browser Events')
          .setDescription('UX event volume (click, navigation, routeChange, …) excluding webvitals/HTTP/errors')
          .setData(chQuery(clickHouseUid, browserEventsVolumeSql(service, env)))
          .setUnit('short')
          .setCustomFieldConfig('fillOpacity', 15)
          .build(),
      }),
      new SceneFlexItem({
        minHeight: 220,
        body: PanelBuilders.timeseries()
          .setTitle('Long Tasks (P75)')
          .setDescription('P75 duration of longtask spans (main-thread blocks)')
          .setData(chQuery(clickHouseUid, longtaskP75Sql(service, env)))
          .setUnit('ms')
          .build(),
      }),
      new SceneFlexItem({
        minHeight: 220,
        body: PanelBuilders.table()
          .setTitle('Top Browser Events')
          .setDescription('SpanName breakdown for HyperDX UX events')
          .setData(chQuery(clickHouseUid, browserEventsTopSql(service, env), 1))
          .build(),
      }),
    ],
  });

  return new EmbeddedScene({
    $timeRange: new SceneTimeRange({ from, to }),
    $behaviors: [new behaviors.CursorSync({ sync: DashboardCursorSync.Crosshair })],
    controls: [],
    body: new SceneFlexLayout({
      direction: 'column',
      children: [new SceneFlexItem({ body: eventsRow })],
    }),
  });
}
