import { useEffect, useState } from 'react';
import { getCapabilities, Capabilities } from '../api/client';

let cachedCapabilities: Capabilities | null = null;
let fetchPromise: Promise<Capabilities> | null = null;

/**
 * Hook that fetches and caches plugin capabilities (detected metric names,
 * datasource availability, etc). The cache is module-scoped so all components
 * share the same result without redundant requests.
 */
export function useCapabilities(): { caps: Capabilities | null; loading: boolean } {
  const [caps, setCaps] = useState<Capabilities | null>(() => cachedCapabilities);
  const [loading, setLoading] = useState(() => cachedCapabilities === null);

  useEffect(() => {
    if (cachedCapabilities) {
      return;
    }

    if (!fetchPromise) {
      fetchPromise = getCapabilities().then((result) => {
        cachedCapabilities = result;
        return result;
      });
    }

    fetchPromise
      .then((result) => {
        setCaps(result);
      })
      .catch(() => {
        // Capabilities unavailable — features will degrade gracefully
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  return { caps, loading };
}

/**
 * Pyroscope profiling datasource status, emitted by the backend /capabilities
 * probe (M7). Kept here rather than in api/client.ts so the profiling feature's
 * type surface stays self-contained.
 */
export interface PyroscopeCapability {
  available: boolean;
  uid?: string;
}

export interface AnalyticsCapability {
  available: boolean;
  table?: string;
  error?: string;
}

type CapabilitiesWithProfiling = Capabilities & {
  pyroscope?: PyroscopeCapability;
  analytics?: AnalyticsCapability;
};

/**
 * Reads the Pyroscope capability off the capabilities response. Returns
 * undefined while capabilities are still loading or when the backend omits the
 * field (older backend). Callers keep the Profiling tab visible and show an
 * enablement empty-state when `available !== true` (letter J / ticket 18).
 */
export function getPyroscope(caps: Capabilities | null): PyroscopeCapability | undefined {
  return (caps as CapabilitiesWithProfiling | null)?.pyroscope;
}

/**
 * Reads the Product Analytics capability off the capabilities response.
 */
export function getAnalytics(caps: Capabilities | null): AnalyticsCapability | undefined {
  return (caps as CapabilitiesWithProfiling | null)?.analytics;
}

/**
 * Returns the calls metric name and duration bucket metric name
 * from capabilities, or sensible defaults.
 */
export function getMetricNames(caps: Capabilities | null) {
  const callsMetric = caps?.spanMetrics?.callsMetric || 'traces_span_metrics_calls_total';
  const durationUnit = caps?.spanMetrics?.durationUnit || 'ms';
  const durationBucket = caps?.spanMetrics?.durationMetric || 'traces_span_metrics_duration_milliseconds_bucket';

  return { callsMetric, durationBucket, durationUnit };
}
