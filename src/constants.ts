import pluginJson from './plugin.json';

export const PLUGIN_BASE_URL = `/a/${pluginJson.id}`;

export enum ROUTES {
  Services = 'services',
  Frontend = 'frontend',
  FrontendApp = 'frontend/:namespace/:service',
  Jobs = 'jobs',
  Capacity = 'capacity',
  SLOs = 'slos',
  ServiceMap = 'service-map',
  Favorites = 'favorites',
  OpsStatus = 'ops',
  NamespaceOverview = 'namespaces/:namespace',
  StatusBoard = 'namespaces/:namespace/status',
  ServiceOverview = 'services/:namespace/:service',
  ServiceOperations = 'services/:namespace/:service/operations',
  ServiceTraces = 'services/:namespace/:service/traces',
  ServiceLogs = 'services/:namespace/:service/logs',
  ServiceServiceMap = 'services/:namespace/:service/service-map',
  Dependencies = 'dependencies',
  DependencyDetail = 'dependencies/:name',
  Analytics = 'analytics',
  AnalyticsTrends = 'analytics/trends',
  AnalyticsFunnels = 'analytics/funnels',
  AnalyticsRetention = 'analytics/retention',
  AnalyticsPaths = 'analytics/paths',
  AnalyticsEvents = 'analytics/events',
  AnalyticsPersons = 'analytics/persons',
}
