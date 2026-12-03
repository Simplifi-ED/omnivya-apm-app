/** Shared type definitions for plugin configuration (jsonData schema). */

/** Reference to a Grafana datasource by UID. */
export interface DsRef {
  uid?: string;
  type?: string;
}

/** Datasource reference with optional per-environment overrides. */
export interface EnvAwareDs {
  uid?: string;
  type?: string;
  byEnvironment?: Record<string, DsRef>;
}

/** Label name overrides for non-standard OTel pipelines (e.g. Tempo metrics generator). */
export interface LabelOverrides {
  /** Default: "service_name". Tempo metrics generator emits "service". */
  serviceNameLabel?: string;
  /** Default: "service_namespace". Use "k8s_namespace_name" for Tempo with k8s.namespace.name dimension. */
  serviceNamespaceLabel?: string;
  /** Default: "k8s_cluster_name". */
  deploymentEnvLabel?: string;
}

/** An entry in the ops watchlist: a specific service in a namespace to monitor. */
export interface OpsWatchlistEntry {
  namespace: string;
  service: string;
}

/** The plugin's jsonData schema — persisted in Grafana's plugin settings. */
export interface AppPluginSettings {
  metricsDataSource?: EnvAwareDs;
  tracesDataSource?: EnvAwareDs;
  logsDataSource?: EnvAwareDs;
  /**
   * Grafana ClickHouse datasource (grafana-clickhouse-datasource) for ClickStack.
   * Optional while the LGTM path remains; required for ClickHouse-backed queries.
   */
  clickHouseDataSource?: DsRef;
  /**
   * Optional preferred Grafana Pyroscope (or legacy Phlare) datasource UID for
   * the Profiling tab. When omitted, /capabilities auto-detects the first
   * matching DS type.
   */
  pyroscopeDataSource?: DsRef;
  /**
   * Optional base URL for backend → Grafana API calls (e.g. http://localhost:3000).
   * Use when the external App URL sits behind an OAuth2 proxy/ingress that rejects
   * service-account bearer tokens from the plugin process.
   */
  internalGrafanaUrl?: string;
  metricNamespace?: string;
  durationUnit?: string;
  labelOverrides?: LabelOverrides;
  /** Data environment name → Grafana notification policy env label. Unmapped names are used as-is. */
  alertRoutingEnvironments?: Record<string, string>;
  /** Ingress hostname → service name mapping for discovering on-prem callers via nais ingress. */
  ingressAliases?: Record<string, string>;
  /**
   * Inventory (spanmetrics) name → scrape/browser ServiceName for non-spanmetrics
   * signals (Runtime, Custom, HyperDX sessions/webvitals, browser Issues).
   * Canonical UI/URL stays the inventory name. Missing entry → empty panels + hint.
   */
  serviceAliases?: Record<string, string>;
  /** Global ops watchlist — services monitored on the Ops Status Board. Editable by any user via the backend API. */
  opsWatchlist?: OpsWatchlistEntry[];
  /**
   * Optional allow-list for owner.team (docs/ownership.md). Empty = free text.
   * Unknown teams still display with teamKnown=false.
   */
  knownTeams?: string[];
  /** Product analytics ClickHouse database (default: "default"). */
  eventsDatabase?: string;
  /** Product analytics events table (default: "events"). */
  eventsTable?: string;
  /** Optional event registry table (default: "events_registry"). */
  registryTable?: string;
  /** Max lookback window in days for funnel and retention queries (default: 90). */
  maxWindowDays?: number;
  /** PII handling mode for props matching denylist: "hash" (default) or "drop". */
  piiMode?: 'hash' | 'drop';
  /**
   * Optional hourly on-demand unit rates for Capacity USD estimates.
   * Defaults: cpuHourUsd 0.0316, memoryGibHourUsd 0.0042.
   */
  capacityCostRates?: { cpuHourUsd?: number; memoryGibHourUsd?: number };
}
