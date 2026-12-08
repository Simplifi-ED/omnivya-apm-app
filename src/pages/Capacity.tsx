import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PluginPage } from '@grafana/runtime';
import {
  Alert,
  Badge,
  Box,
  Button,
  Combobox,
  Drawer,
  InlineField,
  InteractiveTable,
  RadioButtonGroup,
  Stack,
  Tab,
  TabsBar,
  Text,
  TextArea,
  Tooltip,
  useStyles2,
  type Column,
} from '@grafana/ui';
import { GrafanaTheme2 } from '@grafana/data';
import { css } from '@emotion/css';
import {
  getCapacity,
  getCapacityForecast,
  getCapacityHistory,
  getCapacityRecommendations,
  CapacityOverview,
  CapacityNamespaceRollup,
  CapacityNodeRollup,
  CapacityContainerRow,
  WorkloadRecommendation,
  CapacityHistoryResponse,
  CapacityForecastResponse,
} from '../api/capacity';
import { DataState } from '../components/DataState';
import { MonitoringTabs } from '../components/HubTabsBar';
import { TableSkeleton } from '../components/Skeleton';
import { useTimeRange } from '../utils/timeRange';
import { useAppNavigate, sanitizeParam } from '../utils/navigation';
import { useUrlParams } from '../utils/useUrlState';
import { useFetch } from '../utils/useFetch';
import { HeaderTimeControls } from '../components/HeaderTimeControls';
import { EfficiencyCards } from './capacity/EfficiencyCards';
import { PredictChartPanel } from './capacity/PredictChartPanel';
import { useMonitoringPageTransition } from '../utils/useMonitoringPageTransition';

type CapTab = 'overview' | 'namespaces' | 'nodes' | 'rightsizing';

type GapFilter =
  | 'missingRequest'
  | 'missingLimit'
  | 'overRequestedCpu'
  | 'overRequestedMem'
  | 'underProvisioned'
  | 'throttled'
  | 'reservedWithoutUsage';

const GAP_FILTER_LABELS: Record<GapFilter, string> = {
  missingRequest: 'No requests',
  missingLimit: 'No limits',
  overRequestedCpu: 'Over-requested CPU',
  overRequestedMem: 'Over-requested mem',
  underProvisioned: 'Under-provisioned',
  throttled: 'Throttled',
  reservedWithoutUsage: 'Reserved w/o usage',
};

function matchesGapFilter(r: WorkloadRecommendation, filter: GapFilter): boolean {
  switch (filter) {
    case 'missingRequest':
      return r.current.cpuReq <= 0 || r.current.memReq <= 0;
    case 'missingLimit':
      return (r.current.cpuLim ?? 0) <= 0 || r.current.memLim <= 0;
    case 'overRequestedCpu':
      return r.current.cpuReq > 0 && r.burstable.cpuReq < r.current.cpuReq;
    case 'overRequestedMem':
      return r.current.memReq > 0 && r.burstable.memReq < r.current.memReq;
    case 'underProvisioned':
      return (
        r.deficitMonthlyUsd > 0 ||
        (r.current.cpuReq > 0 && r.observed.cpuP95 > r.current.cpuReq) ||
        (r.current.memReq > 0 && r.observed.memP95 > r.current.memReq)
      );
    case 'throttled':
      return r.observed.throttledRate > 0;
    case 'reservedWithoutUsage':
      return (r.current.cpuReq > 0 && r.observed.cpuP95 <= 0) || (r.current.memReq > 0 && r.observed.memP95 <= 0);
  }
}

type PredictTarget = {
  namespace: string;
  resource: 'cpu' | 'memory';
  workload?: string;
  container?: string;
  environment?: string;
};

const FORECAST_RESOURCE_OPTIONS = [
  { label: 'CPU', value: 'cpu' as const },
  { label: 'Memory', value: 'memory' as const },
];

function recIdentity(r: WorkloadRecommendation): string {
  return `${r.namespace}\0${r.workloadKind}\0${r.workloadName}\0${r.container}\0${r.environment ?? ''}`;
}

function pct(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return '—';
  }
  return `${(ratio * 100).toFixed(0)}%`;
}

function formatCores(v: number): string {
  if (!v) {
    return '—';
  }
  if (v < 1) {
    return `${Math.round(v * 1000)}m`;
  }
  return `${v.toFixed(2)}`;
}

function formatBytes(v: number): string {
  if (!v) {
    return '—';
  }
  const mi = v / (1024 * 1024);
  if (mi >= 1024) {
    return `${(mi / 1024).toFixed(1)} GiB`;
  }
  return `${Math.round(mi)} MiB`;
}

function formatUsd(v: number): string {
  if (!Number.isFinite(v) || v === 0) {
    return '$0';
  }
  return `$${v.toFixed(0)}`;
}

function UsageBarCell({ ratio }: { ratio?: number }) {
  const styles = useStyles2(getStyles);
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) {
    return (
      <Text variant="bodySmall" color="disabled">
        —
      </Text>
    );
  }
  const width = `${Math.min(ratio, 1) * 100}%`;
  const colorClass = ratio > 0.8 ? styles.barOver : ratio < 0.4 ? styles.barUnder : styles.barOk;
  return (
    <Tooltip content={`${(ratio * 100).toFixed(1)}% of capacity/request`}>
      <div className={styles.usageCell}>
        <div className={styles.usageTrack}>
          <div className={`${styles.usageFill} ${colorClass}`} style={{ width }} />
        </div>
        <Text variant="bodySmall" tabular>
          {pct(ratio)}
        </Text>
      </div>
    </Tooltip>
  );
}

function Capacity() {
  const styles = useStyles2(getStyles);
  const transitionRef = useMonitoringPageTransition<HTMLDivElement>();
  const appNavigate = useAppNavigate();
  const updateParams = useUrlParams();
  const { from, to, fromMs, toMs, refresh } = useTimeRange();
  const [searchParams] = useSearchParams();
  const env = sanitizeParam(searchParams.get('environment') ?? '');
  const nsFilter = sanitizeParam(searchParams.get('namespace') ?? '');
  const workloadFilter = sanitizeParam(searchParams.get('workload') ?? '');
  const tabParam = (searchParams.get('capTab') as CapTab) || 'overview';
  const tab: CapTab = ['overview', 'namespaces', 'nodes', 'rightsizing'].includes(tabParam) ? tabParam : 'overview';
  const [selectedRecKey, setSelectedRecKey] = useState<string | null>(null);
  const [recYamlProfile, setRecYamlProfile] = useState<'burstable' | 'guaranteed'>('burstable');
  const [copiedYaml, setCopiedYaml] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [gapFilter, setGapFilter] = useState<GapFilter | null>(null);
  const [predict, setPredict] = useState<PredictTarget | null>(null);
  const autoOpenedWorkloadRef = useRef<string | null>(null);
  const [knownNamespaces, setKnownNamespaces] = useState<string[]>([]);
  const [knownEnvironments, setKnownEnvironments] = useState<string[]>([]);

  // Always load overview so ns/env Combobox options work on a direct rightsizing landing.
  const {
    data: overview,
    loading: overviewLoading,
    error: overviewError,
    refetch: refetchOverview,
  } = useFetch<CapacityOverview>(
    () => getCapacity(fromMs, toMs, { namespace: nsFilter || undefined, environment: env || undefined }),
    [fromMs, toMs, nsFilter, env]
  );

  const recsScopeKey = `${fromMs}\0${toMs}\0${nsFilter}\0${env}`;
  const {
    data: recsWrap,
    loading: recsLoading,
    stale: recsStale,
    error: recsError,
    refetch: refetchRecs,
  } = useFetch(
    async () => ({
      scope: recsScopeKey,
      res: await getCapacityRecommendations(fromMs, toMs, {
        namespace: nsFilter || undefined,
        environment: env || undefined,
      }),
    }),
    [fromMs, toMs, nsFilter, env],
    { skip: tab !== 'rightsizing' }
  );
  const recsCurrent = !recsStale && !recsError && recsWrap?.scope === recsScopeKey;
  const recs = recsCurrent ? recsWrap.res : null;

  const predictNs = predict?.namespace ?? '';
  const predictWorkload = predict?.workload;
  const predictContainer = predict?.container;
  const predictEnv = predict?.environment ?? (env || undefined);
  const historyScopeKey = `${fromMs}\0${toMs}\0${predictNs}\0${predictWorkload ?? ''}\0${predictContainer ?? ''}\0${predictEnv ?? ''}`;
  const {
    data: historyWrap,
    loading: historyLoading,
    error: historyError,
    refetch: refetchHistory,
  } = useFetch<{ scope: string; res: CapacityHistoryResponse }>(
    async () => ({
      scope: historyScopeKey,
      res: await getCapacityHistory(fromMs, toMs, {
        namespace: predictNs,
        workload: predictWorkload,
        container: predictContainer,
        environment: predictEnv,
      }),
    }),
    [fromMs, toMs, predictNs, predictWorkload, predictContainer, predictEnv],
    { skip: !predict || !predictNs }
  );
  const history = historyWrap?.scope === historyScopeKey ? historyWrap.res : null;

  const forecastScopeKey = `${historyScopeKey}\0${predict?.resource ?? 'cpu'}`;
  const {
    data: forecastWrap,
    loading: forecastLoading,
    error: forecastError,
    refetch: refetchFc,
  } = useFetch<{ scope: string; res: CapacityForecastResponse }>(
    async () => ({
      scope: forecastScopeKey,
      res: await getCapacityForecast(fromMs, toMs, {
        resource: predict?.resource ?? 'cpu',
        namespace: predictNs,
        workload: predictWorkload,
        container: predictContainer,
        environment: predictEnv,
      }),
    }),
    [fromMs, toMs, predictNs, predictWorkload, predictContainer, predict?.resource, predictEnv],
    { skip: !predict || !predictNs || toMs - fromMs < 2 * 60 * 60 * 1000 }
  );
  const forecast = forecastWrap?.scope === forecastScopeKey ? forecastWrap.res : null;

  useEffect(() => {
    const rows = overview?.namespaces ?? [];
    if (rows.length === 0) {
      return;
    }
    setKnownNamespaces((prev) => {
      const set = new Set(prev);
      for (const r of rows) {
        if (r.namespace) {
          set.add(r.namespace);
        }
      }
      return Array.from(set).sort();
    });
    setKnownEnvironments((prev) => {
      const set = new Set(prev);
      for (const r of rows) {
        if (r.environment) {
          set.add(r.environment);
        }
      }
      return Array.from(set).sort();
    });
  }, [overview?.namespaces]);

  const nsOptions = useMemo(() => {
    const set = new Set(knownNamespaces);
    if (nsFilter) {
      set.add(nsFilter);
    }
    return [
      { label: 'All namespaces', value: '' },
      ...Array.from(set)
        .sort()
        .map((ns) => ({ label: ns, value: ns })),
    ];
  }, [knownNamespaces, nsFilter]);

  const envOptions = useMemo(() => {
    const set = new Set(knownEnvironments);
    if (env) {
      set.add(env);
    }
    return [
      { label: 'All environments', value: '' },
      ...Array.from(set)
        .sort()
        .map((e) => ({ label: e, value: e })),
    ];
  }, [knownEnvironments, env]);

  const gaps = overview?.gapCounts;
  const eff = overview?.efficiency;
  const gapTiles = useMemo(
    () => [
      { key: 'missingRequest' as GapFilter, label: 'No requests', value: gaps?.missingRequest ?? 0 },
      { key: 'missingLimit' as GapFilter, label: 'No limits', value: gaps?.missingLimit ?? 0 },
      { key: 'overRequestedCpu' as GapFilter, label: 'Over-requested CPU', value: gaps?.overRequestedCpu ?? 0 },
      { key: 'overRequestedMem' as GapFilter, label: 'Over-requested mem', value: gaps?.overRequestedMem ?? 0 },
      { key: 'underProvisioned' as GapFilter, label: 'Under-provisioned', value: gaps?.underProvisioned ?? 0 },
      { key: 'throttled' as GapFilter, label: 'Throttled', value: gaps?.throttled ?? 0 },
      { key: 'reservedWithoutUsage' as GapFilter, label: 'Reserved w/o usage', value: gaps?.reservedWithoutUsage ?? 0 },
    ],
    [gaps]
  );

  const handleRefresh = () => {
    refresh();
    refetchOverview();
    refetchRecs();
    refetchHistory();
    refetchFc();
  };

  const filteredNamespaces: CapacityNamespaceRollup[] = useMemo(() => {
    const rows = overview?.namespaces ?? [];
    if (!nsFilter) {
      return rows;
    }
    return rows.filter((r) => r.namespace === nsFilter);
  }, [overview?.namespaces, nsFilter]);

  const nodes: CapacityNodeRollup[] = useMemo(() => overview?.nodes ?? [], [overview?.nodes]);
  const topWasteCpu: CapacityContainerRow[] = useMemo(() => overview?.topWasteCpu ?? [], [overview?.topWasteCpu]);
  const topWasteMem: CapacityContainerRow[] = useMemo(() => overview?.topWasteMem ?? [], [overview?.topWasteMem]);
  const topRiskContainers: CapacityContainerRow[] = useMemo(
    () => overview?.topRiskContainers ?? [],
    [overview?.topRiskContainers]
  );
  const recommendations: WorkloadRecommendation[] = useMemo(() => recs?.recommendations ?? [], [recs?.recommendations]);

  const filteredRecommendations = useMemo(() => {
    return recommendations.filter((r) => {
      if (workloadFilter && !r.workloadName.toLowerCase().includes(workloadFilter.toLowerCase())) {
        return false;
      }
      if (gapFilter && !matchesGapFilter(r, gapFilter)) {
        return false;
      }
      return true;
    });
  }, [recommendations, workloadFilter, gapFilter]);

  // Clear on filter or deliberate range URL change. Refresh of relative ranges
  // keeps the same from/to params while only fromMs/toMs move, so selection stays.
  useEffect(() => {
    setSelectedRecKey(null);
    setRecYamlProfile('burstable');
    setCopiedYaml(false);
    setCopyError(null);
  }, [from, to, nsFilter, env]);

  useEffect(() => {
    if (selectedRecKey && recsCurrent && !recommendations.some((r) => recIdentity(r) === selectedRecKey)) {
      setSelectedRecKey(null);
    }
  }, [selectedRecKey, recsCurrent, recommendations]);

  useEffect(() => {
    if (!copiedYaml) {
      return;
    }
    const id = window.setTimeout(() => setCopiedYaml(false), 2000);
    return () => window.clearTimeout(id);
  }, [copiedYaml]);

  useEffect(() => {
    if (tab !== 'rightsizing' || !workloadFilter) {
      autoOpenedWorkloadRef.current = null;
      return;
    }
    if (!recsCurrent || recsLoading) {
      return;
    }
    if (
      filteredRecommendations.length === 1 &&
      autoOpenedWorkloadRef.current !== workloadFilter &&
      selectedRecKey == null
    ) {
      autoOpenedWorkloadRef.current = workloadFilter;
      setSelectedRecKey(recIdentity(filteredRecommendations[0]));
    }
  }, [tab, workloadFilter, recsCurrent, recsLoading, filteredRecommendations, selectedRecKey]);

  const selectedRec = useMemo(() => {
    if (!selectedRecKey) {
      return null;
    }
    return recommendations.find((r) => recIdentity(r) === selectedRecKey) ?? null;
  }, [recommendations, selectedRecKey]);

  const selectedYaml =
    selectedRec == null
      ? ''
      : recYamlProfile === 'guaranteed'
        ? selectedRec.yamlPatchGuaranteed
        : selectedRec.yamlPatch;

  const nsColumns = useMemo<Array<Column<CapacityNamespaceRollup>>>(
    () => [
      {
        id: 'namespace',
        header: 'Namespace',
        sortType: 'alphanumeric',
        cell: ({ row }) => {
          const ns = row.original;
          return (
            <Stack direction="column" gap={0}>
              <Button
                variant="secondary"
                fill="text"
                size="sm"
                onClick={() => {
                  const extra: Record<string, string> = {};
                  if (env) {
                    extra.environment = env;
                  }
                  appNavigate(`namespaces/${encodeURIComponent(ns.namespace)}`, extra);
                }}
              >
                {ns.namespace}
              </Button>
              {ns.environment ? (
                <Text variant="bodySmall" color="secondary">
                  {ns.environment}
                </Text>
              ) : null}
            </Stack>
          );
        },
      },
      {
        id: 'cpuUsedRatio',
        header: 'CPU usage',
        sortType: 'basic',
        cell: ({ row }) => <UsageBarCell ratio={row.original.cpuUsedRatio} />,
      },
      {
        id: 'memUsedRatio',
        header: 'Mem usage',
        sortType: 'basic',
        cell: ({ row }) => <UsageBarCell ratio={row.original.memUsedRatio} />,
      },
      {
        id: 'wasteCpu',
        header: 'Waste CPU',
        sortType: 'basic',
        cell: ({ row }) => (
          <Text variant="bodySmall" tabular>
            {formatCores(row.original.wasteCpu)}
          </Text>
        ),
      },
      {
        id: 'wasteMem',
        header: 'Waste mem',
        sortType: 'basic',
        cell: ({ row }) => (
          <Text variant="bodySmall" tabular>
            {formatBytes(row.original.wasteMem)}
          </Text>
        ),
      },
      {
        id: 'gaps',
        header: 'Gaps',
        cell: ({ row }) => {
          const n =
            row.original.missingRequest +
            row.original.missingLimit +
            row.original.underProvisioned +
            row.original.throttled;
          return (
            <Text variant="bodySmall" color="secondary" tabular>
              {n || '—'}
            </Text>
          );
        },
      },
      {
        id: 'predict',
        header: 'Predict',
        cell: ({ row }) => (
          <Stack direction="row" gap={1}>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPredict({ namespace: row.original.namespace, resource: 'cpu' })}
            >
              Predict CPU
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPredict({ namespace: row.original.namespace, resource: 'memory' })}
            >
              Predict Mem
            </Button>
          </Stack>
        ),
      },
    ],
    [appNavigate, env]
  );

  const wasteColumns = useMemo<Array<Column<CapacityContainerRow>>>(
    () => [
      { id: 'namespace', header: 'Namespace', sortType: 'alphanumeric' },
      { id: 'pod', header: 'Pod', sortType: 'alphanumeric' },
      { id: 'container', header: 'Container', sortType: 'alphanumeric' },
      {
        id: 'wasteCpu',
        header: 'Waste CPU',
        sortType: 'basic',
        cell: ({ row }) => (
          <Text variant="bodySmall" tabular>
            {formatCores(row.original.wasteCpu ?? 0)}
          </Text>
        ),
      },
    ],
    []
  );

  const wasteMemColumns = useMemo<Array<Column<CapacityContainerRow>>>(
    () => [
      { id: 'namespace', header: 'Namespace', sortType: 'alphanumeric' },
      { id: 'pod', header: 'Pod', sortType: 'alphanumeric' },
      { id: 'container', header: 'Container', sortType: 'alphanumeric' },
      {
        id: 'wasteMem',
        header: 'Waste mem',
        sortType: 'basic',
        cell: ({ row }) => (
          <Text variant="bodySmall" tabular>
            {formatBytes(row.original.wasteMem ?? 0)}
          </Text>
        ),
      },
    ],
    []
  );

  const riskColumns = useMemo<Array<Column<CapacityContainerRow>>>(
    () => [
      { id: 'namespace', header: 'Namespace', sortType: 'alphanumeric' },
      { id: 'pod', header: 'Pod', sortType: 'alphanumeric' },
      { id: 'container', header: 'Container', sortType: 'alphanumeric' },
      {
        id: 'risk',
        header: 'Risk',
        sortType: 'alphanumeric',
        cell: ({ row }) =>
          row.original.risk ? (
            <Badge text={row.original.risk} color="red" />
          ) : (
            <Text variant="bodySmall" color="disabled">
              —
            </Text>
          ),
      },
      {
        id: 'throttled',
        header: 'Throttled',
        sortType: 'basic',
        cell: ({ row }) => (
          <Text variant="bodySmall" tabular>
            {row.original.throttled != null && row.original.throttled > 0
              ? `${(row.original.throttled * 100).toFixed(1)}%`
              : '—'}
          </Text>
        ),
      },
    ],
    []
  );

  const nodeColumns = useMemo<Array<Column<CapacityNodeRollup>>>(
    () => [
      {
        id: 'node',
        header: 'Node',
        sortType: 'alphanumeric',
        cell: ({ row }) => (
          <Stack direction="column" gap={0}>
            <Text weight="medium">{row.original.node}</Text>
            {row.original.environment ? (
              <Text variant="bodySmall" color="secondary">
                {row.original.environment}
              </Text>
            ) : null}
          </Stack>
        ),
      },
      {
        id: 'cpuUsedRatio',
        header: 'CPU',
        sortType: 'basic',
        cell: ({ row }) => <UsageBarCell ratio={row.original.cpuUsedRatio} />,
      },
      {
        id: 'memUsedRatio',
        header: 'Memory',
        sortType: 'basic',
        cell: ({ row }) => <UsageBarCell ratio={row.original.memUsedRatio} />,
      },
      {
        id: 'storageRatio',
        header: 'Storage',
        cell: ({ row }) =>
          row.original.storageRatio != null ? (
            <UsageBarCell ratio={row.original.storageRatio} />
          ) : (
            <Text variant="bodySmall" color="disabled">
              No data
            </Text>
          ),
      },
      {
        id: 'conditionReady',
        header: 'Status',
        cell: ({ row }) => (
          <Badge
            text={row.original.conditionReady ? 'Ready' : 'NotReady'}
            color={row.original.conditionReady ? 'green' : 'red'}
          />
        ),
      },
    ],
    []
  );

  const recColumns = useMemo<Array<Column<WorkloadRecommendation>>>(
    () => [
      {
        id: 'workloadName',
        header: 'Workload',
        sortType: 'alphanumeric',
        cell: ({ row }) => (
          <Stack direction="column" gap={0}>
            <Button
              variant="secondary"
              fill="text"
              size="sm"
              onClick={() => setSelectedRecKey(recIdentity(row.original))}
            >
              {row.original.workloadKind}/{row.original.workloadName}
            </Button>
            <Text variant="bodySmall" color="secondary">
              {row.original.namespace}
            </Text>
          </Stack>
        ),
      },
      { id: 'container', header: 'Container', sortType: 'alphanumeric' },
      { id: 'qosClass', header: 'QoS', sortType: 'alphanumeric' },
      {
        id: 'confidence',
        header: 'Confidence',
        cell: ({ row }) => (
          <Badge text={row.original.confidence} color={row.original.confidence === 'high' ? 'green' : 'orange'} />
        ),
      },
      {
        id: 'reclaimableMonthlyUsd',
        header: 'Reclaimable / mo',
        sortType: 'basic',
        cell: ({ row }) => (
          <Text variant="bodySmall" tabular>
            {formatUsd(row.original.reclaimableMonthlyUsd)}
          </Text>
        ),
      },
      {
        id: 'deficitMonthlyUsd',
        header: 'Deficit / mo',
        sortType: 'basic',
        cell: ({ row }) => (
          <Text variant="bodySmall" tabular>
            {formatUsd(row.original.deficitMonthlyUsd)}
          </Text>
        ),
      },
      {
        id: 'throttledRate',
        header: 'Throttling',
        cell: ({ row }) =>
          row.original.observed.throttledRate > 0 ? (
            <Badge text={`Throttled ${(row.original.observed.throttledRate * 100).toFixed(0)}%`} color="red" />
          ) : (
            <Text variant="bodySmall" color="disabled">
              —
            </Text>
          ),
      },
    ],
    []
  );

  const historyForResource = useMemo(() => {
    const all = history?.series ?? [];
    const want =
      predict?.resource === 'memory' ? ['memUsage', 'memRequest', 'memLimit'] : ['cpuUsage', 'cpuRequest', 'cpuLimit'];
    return all.filter((s) => want.includes(s.name));
  }, [history?.series, predict?.resource]);

  return (
    <PluginPage>
      <Stack direction="column" gap={2} ref={transitionRef}>
        <MonitoringTabs active="capacity" />
        <Stack direction="row" justifyContent="space-between" alignItems="center" wrap="wrap" gap={2}>
          <Stack direction="row" gap={1.5} alignItems="center" wrap="wrap">
            <InlineField label="Namespace" noMargin>
              <Combobox
                options={nsOptions}
                value={nsFilter}
                onChange={(v) => updateParams({ namespace: v?.value || null })}
                placeholder="All namespaces"
                width={26}
              />
            </InlineField>
            <InlineField label="Environment" noMargin>
              <Combobox
                options={envOptions}
                value={env}
                onChange={(v) => updateParams({ environment: v?.value || null })}
                placeholder="All environments"
                width={26}
              />
            </InlineField>
          </Stack>
          <HeaderTimeControls onRefresh={handleRefresh} />
        </Stack>

        <TabsBar>
          {(
            [
              ['overview', 'Overview'],
              ['namespaces', 'Namespaces'],
              ['nodes', 'Nodes'],
              ['rightsizing', 'Right-sizing'],
            ] as const
          ).map(([id, label]) => (
            <Tab
              key={id}
              label={label}
              active={tab === id}
              onChangeTab={() => updateParams({ capTab: id === 'overview' ? null : id })}
            />
          ))}
        </TabsBar>

        <div role="tabpanel" aria-label={tab}>
          {(tab === 'overview' || tab === 'namespaces' || tab === 'nodes') && (
            <DataState
              loading={overviewLoading}
              error={overviewError}
              empty={overview != null && !overview.available}
              emptyTitle="Capacity metrics unavailable"
              emptyMessage={
                overview?.enablementNote ||
                'Deploy kube-state-metrics and cAdvisor scrapes to Prometheus (Path A) or ClickHouse otel_metrics_* (Path B).'
              }
              skeleton={<TableSkeleton rows={8} />}
            >
              {overview && overview.available && (
                <Stack direction="column" gap={3}>
                  {tab === 'overview' && (
                    <>
                      <EfficiencyCards population={overview.population} />

                      <Stack direction="column" gap={1}>
                        <div className={styles.statGrid} role="group" aria-label="Fleet ratios">
                          {[
                            { label: 'CPU used / requested', value: pct(eff?.cpuUsedRatio ?? 0) },
                            { label: 'Mem used / requested', value: pct(eff?.memUsedRatio ?? 0) },
                            {
                              label: 'CPU packing',
                              value: eff?.cpuAllocRatio != null ? pct(eff.cpuAllocRatio) : '—',
                            },
                            {
                              label: 'Reclaimable / mo',
                              value: formatUsd(eff?.reclaimableMonthlyUsd ?? 0),
                              color: 'success' as const,
                            },
                            {
                              label: 'Deficit / mo',
                              value: formatUsd(eff?.deficitMonthlyUsd ?? 0),
                              color: 'warning' as const,
                            },
                          ].map((s) => (
                            <Box
                              key={s.label}
                              padding={1.5}
                              backgroundColor="secondary"
                              borderColor="weak"
                              borderStyle="solid"
                              borderRadius="default"
                            >
                              <Stack direction="column" gap={0.5}>
                                <Text variant="bodySmall" color="secondary">
                                  {s.label}
                                </Text>
                                <Text variant="h4" color={s.color} tabular>
                                  {s.value}
                                </Text>
                              </Stack>
                            </Box>
                          ))}
                        </div>
                        {eff?.ratesAreEstimates && (
                          <Text variant="bodySmall" color="secondary">
                            Estimated at ${eff.cpuHourUsd}/vCPU-hr and ${eff.memoryGibHourUsd}/GiB-hr.
                          </Text>
                        )}
                      </Stack>

                      <div className={styles.tileGrid} role="group" aria-label="Gap counts">
                        {gapTiles.map((t) => (
                          <button
                            key={t.key}
                            type="button"
                            className={styles.gapTileButton}
                            onClick={() => {
                              setGapFilter(t.key);
                              updateParams({ capTab: 'rightsizing' });
                            }}
                          >
                            <Stack direction="column" gap={0.25} alignItems="center">
                              <Text variant="h4" tabular>
                                {t.value}
                              </Text>
                              <Text variant="bodySmall" color="secondary">
                                {t.label}
                              </Text>
                            </Stack>
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  {(tab === 'overview' || tab === 'namespaces') && (
                    <Box
                      padding={2}
                      backgroundColor="secondary"
                      borderColor="weak"
                      borderStyle="solid"
                      borderRadius="default"
                    >
                      <Stack direction="column" gap={1.5}>
                        <Text element="h3" variant="h5">
                          {tab === 'overview' ? 'Waste by namespace' : 'Namespaces'}
                        </Text>
                        <InteractiveTable
                          columns={nsColumns}
                          data={filteredNamespaces}
                          getRowId={(r) => `${r.environment ?? ''}:${r.namespace}`}
                          pageSize={tab === 'overview' ? 5 : 15}
                        />
                      </Stack>
                    </Box>
                  )}

                  {tab === 'overview' && (
                    <>
                      <div className={styles.wasteGrid}>
                        <Box
                          padding={2}
                          backgroundColor="secondary"
                          borderColor="weak"
                          borderStyle="solid"
                          borderRadius="default"
                        >
                          <Stack direction="column" gap={1.5}>
                            <Text element="h3" variant="h5">
                              Top waste CPU
                            </Text>
                            <InteractiveTable
                              columns={wasteColumns}
                              data={topWasteCpu}
                              getRowId={(r, i) => `${r.namespace}-${r.pod ?? ''}-${r.container}-${i}`}
                              pageSize={5}
                            />
                          </Stack>
                        </Box>
                        <Box
                          padding={2}
                          backgroundColor="secondary"
                          borderColor="weak"
                          borderStyle="solid"
                          borderRadius="default"
                        >
                          <Stack direction="column" gap={1.5}>
                            <Text element="h3" variant="h5">
                              Top waste memory
                            </Text>
                            <InteractiveTable
                              columns={wasteMemColumns}
                              data={topWasteMem}
                              getRowId={(r, i) => `mem-${r.namespace}-${r.pod ?? ''}-${r.container}-${i}`}
                              pageSize={5}
                            />
                          </Stack>
                        </Box>
                      </div>
                      <Box
                        padding={2}
                        backgroundColor="secondary"
                        borderColor="weak"
                        borderStyle="solid"
                        borderRadius="default"
                      >
                        <Stack direction="column" gap={1.5}>
                          <Text element="h3" variant="h5">
                            Top risk containers
                          </Text>
                          <InteractiveTable
                            columns={riskColumns}
                            data={topRiskContainers}
                            getRowId={(r, i) => `risk-${r.namespace}-${r.pod ?? ''}-${r.container}-${i}`}
                            pageSize={5}
                          />
                        </Stack>
                      </Box>
                    </>
                  )}

                  {tab === 'nodes' && (
                    <Box
                      padding={2}
                      backgroundColor="secondary"
                      borderColor="weak"
                      borderStyle="solid"
                      borderRadius="default"
                    >
                      <Stack direction="column" gap={1.5}>
                        <Text element="h3" variant="h5">
                          Nodes
                        </Text>
                        {nodes.length === 0 ? (
                          <Alert severity="info" title="No node series">
                            Node rows need cAdvisor usage joined to kube_node_status_allocatable.
                          </Alert>
                        ) : (
                          <InteractiveTable
                            columns={nodeColumns}
                            data={nodes}
                            getRowId={(r) => `${r.environment ?? ''}\0${r.node}`}
                            renderExpandedRow={(n) => (
                              <Box padding={1.5} backgroundColor="canvas" borderRadius="default">
                                <Stack
                                  direction="row"
                                  justifyContent="space-between"
                                  alignItems="center"
                                  wrap="wrap"
                                  gap={2}
                                >
                                  <Stack direction="row" gap={3} wrap="wrap">
                                    <Text variant="bodySmall" color="secondary" tabular>
                                      CPU: {formatCores(n.cpuUsage)} / {formatCores(n.cpuAlloc)}
                                    </Text>
                                    <Text variant="bodySmall" color="secondary" tabular>
                                      Memory: {formatBytes(n.memUsage)} / {formatBytes(n.memAlloc)}
                                    </Text>
                                    {n.storageUsage != null && n.storageLimit != null && (
                                      <Text variant="bodySmall" color="secondary" tabular>
                                        Storage: {formatBytes(n.storageUsage)} / {formatBytes(n.storageLimit)}
                                      </Text>
                                    )}
                                    {n.podCount != null && n.podCount > 0 && (
                                      <Text variant="bodySmall" color="secondary" tabular>
                                        Pods: {n.podCount}
                                      </Text>
                                    )}
                                  </Stack>
                                </Stack>
                              </Box>
                            )}
                          />
                        )}
                      </Stack>
                    </Box>
                  )}
                </Stack>
              )}
            </DataState>
          )}

          {tab === 'rightsizing' && (
            <DataState
              loading={recsLoading}
              error={recsError}
              empty={recs != null && !recs.available}
              emptyTitle="No recommendations"
              emptyMessage={recs?.enablementNote || 'Need container metrics for this filter.'}
              skeleton={<TableSkeleton rows={8} />}
            >
              {recs && recs.available && (
                <Box
                  padding={2}
                  backgroundColor="secondary"
                  borderColor="weak"
                  borderStyle="solid"
                  borderRadius="default"
                >
                  <Stack direction="column" gap={1.5}>
                    {(gapFilter || workloadFilter) && (
                      <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
                        {gapFilter && (
                          <Button size="sm" variant="secondary" onClick={() => setGapFilter(null)}>
                            Filter: {GAP_FILTER_LABELS[gapFilter]} ×
                          </Button>
                        )}
                        {workloadFilter && (
                          <Button size="sm" variant="secondary" onClick={() => updateParams({ workload: null })}>
                            Workload: {workloadFilter} ×
                          </Button>
                        )}
                      </Stack>
                    )}
                    <InteractiveTable
                      columns={recColumns}
                      data={filteredRecommendations}
                      getRowId={(r) => recIdentity(r)}
                      pageSize={15}
                    />
                  </Stack>
                </Box>
              )}
              {selectedRec && (
                <Drawer
                  title={`${selectedRec.workloadName} / ${selectedRec.container}`}
                  onClose={() => {
                    setSelectedRecKey(null);
                    setRecYamlProfile('burstable');
                    setCopiedYaml(false);
                  }}
                >
                  {(() => {
                    const rec = recYamlProfile === 'guaranteed' ? selectedRec.guaranteed : selectedRec.burstable;
                    return (
                      <Stack direction="column" gap={2}>
                        <RadioButtonGroup
                          options={[
                            { label: 'Burstable', value: 'burstable' as const },
                            { label: 'Guaranteed', value: 'guaranteed' as const },
                          ]}
                          value={recYamlProfile}
                          onChange={(v) => {
                            setRecYamlProfile(v);
                            setCopiedYaml(false);
                          }}
                        />
                        <Text variant="bodySmall" color="secondary">
                          {recYamlProfile === 'burstable'
                            ? 'Burstable: requests are the p50 lower bound, limits are the peak-floored upper bound, so a startup burst still fits.'
                            : 'Guaranteed sets request = limit = the p90 target. Reservations rise and the burst range collapses, so usage above the target will throttle. Memory still respects the observed peak.'}
                        </Text>
                        <Stack direction="row" gap={2} wrap="wrap">
                          <Text variant="bodySmall" color="secondary" tabular>
                            Replicas: {selectedRec.replicas}
                          </Text>
                          <Text variant="bodySmall" color="secondary" tabular>
                            Throttled Rate:{' '}
                            {selectedRec.observed.throttledRate > 0
                              ? `${(selectedRec.observed.throttledRate * 100).toFixed(1)}%`
                              : '0%'}
                          </Text>
                        </Stack>
                        <table className={styles.comparisonTable}>
                          <thead>
                            <tr>
                              <th>Resource</th>
                              <th>Current Request</th>
                              <th>Current Limit</th>
                              <th>Observed P50 / P95 / Max</th>
                              <th>Recommended Request</th>
                              <th>Recommended Limit</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              <td>CPU</td>
                              <td>{formatCores(selectedRec.current.cpuReq)}</td>
                              <td>{formatCores(selectedRec.current.cpuLim ?? 0)}</td>
                              <td>
                                {formatCores(selectedRec.observed.cpuP50)} / {formatCores(selectedRec.observed.cpuP95)}{' '}
                                / {formatCores(selectedRec.observed.cpuMax)}
                              </td>
                              <td>{formatCores(rec.cpuReq)}</td>
                              <td>{formatCores(rec.cpuLim ?? 0)}</td>
                            </tr>
                            <tr>
                              <td>Memory</td>
                              <td>{formatBytes(selectedRec.current.memReq)}</td>
                              <td>{formatBytes(selectedRec.current.memLim)}</td>
                              <td>
                                {formatBytes(selectedRec.observed.memP50)} / {formatBytes(selectedRec.observed.memP95)}{' '}
                                / {formatBytes(selectedRec.observed.memMax)}
                              </td>
                              <td>{formatBytes(rec.memReq)}</td>
                              <td>{formatBytes(rec.memLim)}</td>
                            </tr>
                          </tbody>
                        </table>
                        {selectedRec.notes && selectedRec.notes.length > 0 && (
                          <Alert severity="info" title="Recommendation notes">
                            {selectedRec.notes.join(' ')}
                          </Alert>
                        )}
                        <TextArea value={selectedYaml} readOnly rows={16} />
                        {copyError && (
                          <Alert severity="warning" title="Copy failed">
                            {copyError}
                          </Alert>
                        )}
                        <Stack direction="row" gap={1} wrap="wrap">
                          <Button
                            onClick={async () => {
                              setCopyError(null);
                              try {
                                await navigator.clipboard.writeText(selectedYaml);
                                setCopiedYaml(true);
                              } catch {
                                setCopiedYaml(false);
                                setCopyError('Select and copy the YAML from the text area above.');
                              }
                            }}
                          >
                            {copiedYaml ? 'Copied' : 'Copy YAML'}
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() =>
                              setPredict({
                                namespace: selectedRec.namespace,
                                resource: 'cpu',
                                workload: selectedRec.workloadName,
                                container: selectedRec.container,
                                environment: selectedRec.environment || env || undefined,
                              })
                            }
                          >
                            Predict CPU
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() =>
                              setPredict({
                                namespace: selectedRec.namespace,
                                resource: 'memory',
                                workload: selectedRec.workloadName,
                                container: selectedRec.container,
                                environment: selectedRec.environment || env || undefined,
                              })
                            }
                          >
                            Predict Mem
                          </Button>
                          <Button
                            variant="secondary"
                            onClick={() =>
                              appNavigate(
                                `services/${encodeURIComponent(selectedRec.namespace)}/${encodeURIComponent(selectedRec.workloadName)}`,
                                {
                                  tab: 'backend',
                                  ...(selectedRec.environment ? { environment: selectedRec.environment } : {}),
                                }
                              )
                            }
                          >
                            Open service
                          </Button>
                        </Stack>
                      </Stack>
                    );
                  })()}
                </Drawer>
              )}
            </DataState>
          )}

          {predict && (
            <Drawer
              title={`Predict ${predict.resource.toUpperCase()} · ${predict.namespace}${predict.workload ? ` / ${predict.workload}` : ''}${predict.container ? ` (${predict.container})` : ''}`}
              onClose={() => setPredict(null)}
              size="lg"
            >
              <Stack direction="column" gap={2}>
                <Stack direction="row" gap={2} alignItems="center" wrap="wrap">
                  <InlineField label="Namespace" noMargin>
                    <Combobox
                      options={nsOptions.filter((o) => o.value)}
                      value={predict.namespace}
                      onChange={(v) => {
                        if (v?.value) {
                          setPredict({ namespace: v.value, resource: predict.resource });
                        }
                      }}
                      placeholder="Namespace"
                      width={28}
                    />
                  </InlineField>
                  <RadioButtonGroup
                    options={FORECAST_RESOURCE_OPTIONS}
                    value={predict.resource}
                    onChange={(v) => setPredict({ ...predict, resource: v })}
                  />
                </Stack>

                {toMs - fromMs < 2 * 60 * 60 * 1000 ? (
                  <Alert severity="info" title="Widen the time range">
                    <Stack direction="column" gap={1}>
                      <Text variant="bodySmall">Predict needs at least 2 hours of history.</Text>
                      <Stack direction="row" gap={1}>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => updateParams({ from: 'now-24h', to: 'now' })}
                        >
                          Switch to 24h
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => updateParams({ from: 'now-7d', to: 'now' })}
                        >
                          Switch to 7d
                        </Button>
                      </Stack>
                    </Stack>
                  </Alert>
                ) : (
                  <DataState
                    loading={(historyLoading && !history) || (forecastLoading && !forecast)}
                    empty={
                      !historyLoading &&
                      !forecastLoading &&
                      !historyError &&
                      !forecastError &&
                      history != null &&
                      !history.available &&
                      forecast != null &&
                      !forecast.available
                    }
                    emptyTitle="No predict data"
                    emptyMessage={forecast?.enablementNote || history?.enablementNote}
                    skeleton={<TableSkeleton rows={4} />}
                  >
                    <Stack direction="column" gap={2}>
                      {forecastError ? (
                        <Alert severity="error" title="Forecast unavailable">
                          {forecastError}
                        </Alert>
                      ) : (
                        forecast?.available && (
                          <>
                            <Stack direction="row" gap={1} alignItems="center" wrap="wrap">
                              <Text variant="bodySmall" color="secondary">
                                Method: {forecast.methodLabel} ({forecast.method}). Not a billing forecast.
                              </Text>
                              {forecast.daysToRequest != null && (
                                <Badge text={`~${forecast.daysToRequest.toFixed(1)}d to request`} color="orange" />
                              )}
                              {forecast.daysToLimit != null && (
                                <Badge text={`~${forecast.daysToLimit.toFixed(1)}d to limit`} color="red" />
                              )}
                            </Stack>
                            <Box
                              padding={1.5}
                              backgroundColor="secondary"
                              borderColor="weak"
                              borderStyle="solid"
                              borderRadius="default"
                            >
                              <PredictChartPanel
                                title={`${predict.resource.toUpperCase()} usage & linear projection`}
                                series={forecast.series}
                                unit={predict.resource === 'memory' ? 'bytes' : 'short'}
                                fromMs={fromMs}
                                toMs={toMs}
                              />
                            </Box>
                          </>
                        )
                      )}
                      {historyError ? (
                        <Alert severity="error" title="History unavailable">
                          {historyError}
                        </Alert>
                      ) : (
                        history?.available && (
                          <Box
                            padding={1.5}
                            backgroundColor="secondary"
                            borderColor="weak"
                            borderStyle="solid"
                            borderRadius="default"
                          >
                            <Stack direction="column" gap={1}>
                              <PredictChartPanel
                                title="Historical usage vs request / limit"
                                series={historyForResource}
                                unit={predict.resource === 'memory' ? 'bytes' : 'short'}
                                fromMs={fromMs}
                                toMs={toMs}
                              />
                              {history.note && (
                                <Text variant="bodySmall" color="secondary">
                                  {history.note}
                                </Text>
                              )}
                            </Stack>
                          </Box>
                        )
                      )}
                    </Stack>
                  </DataState>
                )}
              </Stack>
            </Drawer>
          )}
        </div>
      </Stack>
    </PluginPage>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  statGrid: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: ${theme.spacing(1.5)};
  `,
  wasteGrid: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(460px, 1fr));
    gap: ${theme.spacing(2)};
  `,
  tileGrid: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
    gap: ${theme.spacing(1.5)};
  `,
  gapTileButton: css`
    background: ${theme.colors.background.secondary};
    border: 1px solid ${theme.colors.border.weak};
    border-radius: ${theme.shape.radius.default};
    padding: ${theme.spacing(1.5)};
    cursor: pointer;
    text-align: center;
    transition:
      border-color 120ms ease-out,
      background-color 120ms ease-out;
    &:hover {
      border-color: ${theme.colors.border.medium};
      background: ${theme.colors.action.hover};
    }
  `,
  comparisonTable: css`
    width: 100%;
    border-collapse: collapse;
    font-size: ${theme.typography.bodySmall.fontSize};
    font-variant-numeric: tabular-nums;
    th,
    td {
      padding: ${theme.spacing(0.75)} ${theme.spacing(1)};
      border-bottom: 1px solid ${theme.colors.border.weak};
      text-align: left;
    }
    th {
      color: ${theme.colors.text.secondary};
      font-weight: ${theme.typography.fontWeightMedium};
    }
  `,
  usageCell: css`
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    min-width: 120px;
  `,
  usageTrack: css`
    flex: 1;
    height: 8px;
    background: ${theme.colors.background.canvas};
    border-radius: ${theme.shape.radius.default};
    overflow: hidden;
  `,
  usageFill: css`
    height: 100%;
  `,
  barUnder: css`
    background: ${theme.colors.success.main};
  `,
  barOk: css`
    background: ${theme.colors.warning.main};
  `,
  barOver: css`
    background: ${theme.colors.error.main};
  `,
});

export default Capacity;
