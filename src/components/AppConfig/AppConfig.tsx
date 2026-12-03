import React, { useEffect, useState } from 'react';
import { lastValueFrom } from 'rxjs';
import { css } from '@emotion/css';
import { AppPluginMeta, GrafanaTheme2, PluginConfigPageProps, PluginMeta } from '@grafana/data';
import { getBackendSrv } from '@grafana/runtime';
import {
  Alert,
  Button,
  Field,
  FieldSet,
  IconButton,
  Input,
  SecretInput,
  Combobox,
  TextArea,
  useStyles2,
} from '@grafana/ui';
import { testIds } from '../testIds';
import { Capabilities, getCapabilities, OpsWatchlistEntry } from '../../api/client';
import { AppPluginSettings, DsRef, EnvAwareDs, LabelOverrides } from '../../types/plugin';
import { typographyFontSize } from '../../utils/themeTypography';

interface GrafanaDataSource {
  uid: string;
  name: string;
  type: string;
  isDefault: boolean;
}

interface EnvOverride {
  env: string;
  prometheusUid: string;
  tempoUid: string;
  lokiUid: string;
  alertRoutingEnv: string;
}

type IngressAlias = {
  hostname: string;
  service: string;
};

type ServiceAlias = {
  inventory: string;
  scrape: string;
};

type State = {
  metricsUid: string;
  tracesUid: string;
  logsUid: string;
  clickHouseUid: string;
  pyroscopeUid: string;
  metricNamespace: string;
  durationUnit: string;
  labelOverrides: LabelOverrides;
  envOverrides: EnvOverride[];
  ingressAliases: IngressAlias[];
  serviceAliases: ServiceAlias[];
  opsWatchlist: OpsWatchlistEntry[];
  /** Comma-separated known owner.team values (optional allow-list). */
  knownTeams: string;
  internalGrafanaUrl: string;
  serviceAccountToken: string;
  tokenConfigured: boolean;
  tokenReset: boolean;
  eventsDatabase: string;
  eventsTable: string;
  registryTable: string;
  maxWindowDays: string;
  piiMode: 'hash' | 'drop';
};

function parseEnvOverrides(
  metricsDs: EnvAwareDs | undefined,
  tracesDs: EnvAwareDs | undefined,
  logsDs: EnvAwareDs | undefined,
  alertRoutingEnvironments: Record<string, string> | undefined
): EnvOverride[] {
  const envs = new Set<string>([
    ...Object.keys(metricsDs?.byEnvironment ?? {}),
    ...Object.keys(tracesDs?.byEnvironment ?? {}),
    ...Object.keys(logsDs?.byEnvironment ?? {}),
    ...Object.keys(alertRoutingEnvironments ?? {}),
  ]);
  return [...envs].sort().map((env) => ({
    env,
    prometheusUid: metricsDs?.byEnvironment?.[env]?.uid || '',
    tempoUid: tracesDs?.byEnvironment?.[env]?.uid || '',
    lokiUid: logsDs?.byEnvironment?.[env]?.uid || '',
    alertRoutingEnv: alertRoutingEnvironments?.[env] || '',
  }));
}

export interface AppConfigProps extends PluginConfigPageProps<AppPluginMeta<AppPluginSettings>> {}

const AppConfig = ({ plugin }: AppConfigProps) => {
  const s = useStyles2(getStyles);
  const { enabled, pinned, jsonData } = plugin.meta;
  const secureJsonFields = (plugin.meta as any).secureJsonFields as Record<string, boolean> | undefined;
  const [state, setState] = useState<State>({
    metricsUid: jsonData?.metricsDataSource?.uid || '',
    tracesUid: jsonData?.tracesDataSource?.uid || '',
    logsUid: jsonData?.logsDataSource?.uid || '',
    clickHouseUid: jsonData?.clickHouseDataSource?.uid || '',
    pyroscopeUid: jsonData?.pyroscopeDataSource?.uid || '',
    metricNamespace: jsonData?.metricNamespace || '',
    durationUnit: jsonData?.durationUnit || '',
    labelOverrides: jsonData?.labelOverrides ?? {},
    envOverrides: parseEnvOverrides(
      jsonData?.metricsDataSource,
      jsonData?.tracesDataSource,
      jsonData?.logsDataSource,
      jsonData?.alertRoutingEnvironments
    ),
    ingressAliases: Object.entries(jsonData?.ingressAliases ?? {}).map(([hostname, service]) => ({
      hostname,
      service,
    })),
    serviceAliases: Object.entries(jsonData?.serviceAliases ?? {}).map(([inventory, scrape]) => ({
      inventory,
      scrape,
    })),
    opsWatchlist: Array.isArray(jsonData?.opsWatchlist) ? jsonData.opsWatchlist : [],
    knownTeams: Array.isArray(jsonData?.knownTeams) ? jsonData.knownTeams.join('\n') : '',
    internalGrafanaUrl: jsonData?.internalGrafanaUrl || '',
    serviceAccountToken: '',
    tokenConfigured: secureJsonFields?.serviceAccountToken === true,
    tokenReset: false,
    eventsDatabase: jsonData?.eventsDatabase || '',
    eventsTable: jsonData?.eventsTable || '',
    registryTable: jsonData?.registryTable || '',
    maxWindowDays: jsonData?.maxWindowDays ? String(jsonData.maxWindowDays) : '',
    piiMode: jsonData?.piiMode === 'drop' ? 'drop' : 'hash',
  });
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [detecting, setDetecting] = useState(false);

  // Datasource options fetched from Grafana API
  const [promOptions, setPromOptions] = useState<Array<{ label: string; value: string; description?: string }>>([]);
  const [tempoOptions, setTempoOptions] = useState<Array<{ label: string; value: string; description?: string }>>([]);
  const [lokiOptions, setLokiOptions] = useState<Array<{ label: string; value: string; description?: string }>>([]);
  const [clickHouseOptions, setClickHouseOptions] = useState<
    Array<{ label: string; value: string; description?: string }>
  >([]);
  const [pyroscopeOptions, setPyroscopeOptions] = useState<
    Array<{ label: string; value: string; description?: string }>
  >([]);
  const [dsLoaded, setDsLoaded] = useState(false);
  const [envOptions, setEnvOptions] = useState<Array<{ label: string; value: string }>>([]);
  /** True when selected CH DS is missing Explore traces/logs table defaults. */
  const [chExploreConfigMissing, setChExploreConfigMissing] = useState(false);

  // Fetch environment options from capabilities on mount
  useEffect(() => {
    getCapabilities()
      .then((result) => {
        setCaps(result);
        if (result.environments?.length) {
          setEnvOptions(result.environments.sort().map((e) => ({ label: e, value: e })));
        }
      })
      .catch(() => {});
  }, []);

  // Warn when ClickHouse Explore Traces/Logs defaults are missing (empty-table SQL).
  useEffect(() => {
    const uid = state.clickHouseUid;
    if (!uid) {
      setChExploreConfigMissing(false);
      return;
    }
    let cancelled = false;
    getBackendSrv()
      .get(`/api/datasources/uid/${encodeURIComponent(uid)}`)
      .then((ds: { jsonData?: { traces?: { defaultTable?: string }; logs?: { defaultTable?: string } } }) => {
        if (cancelled) {
          return;
        }
        const tracesOk = Boolean(ds?.jsonData?.traces?.defaultTable);
        const logsOk = Boolean(ds?.jsonData?.logs?.defaultTable);
        setChExploreConfigMissing(!tracesOk || !logsOk);
      })
      .catch(() => {
        // Leave prior warning state alone — a transient GET failure must not
        // hide a real "Explore tables not configured" warning.
      });
    return () => {
      cancelled = true;
    };
  }, [state.clickHouseUid]);

  useEffect(() => {
    getBackendSrv()
      .get('/api/datasources')
      .then((datasources: GrafanaDataSource[]) => {
        const toOption = (ds: GrafanaDataSource) => ({
          label: `${ds.name}${ds.isDefault ? ' (default)' : ''}`,
          value: ds.uid,
          description: ds.uid,
        });

        const prom = datasources.filter((ds) => ds.type === 'prometheus').map(toOption);
        const tempo = datasources.filter((ds) => ds.type === 'tempo').map(toOption);
        const loki = datasources.filter((ds) => ds.type === 'loki').map(toOption);
        const clickhouse = datasources.filter((ds) => ds.type === 'grafana-clickhouse-datasource').map(toOption);
        const pyroscope = datasources
          .filter((ds) => ds.type === 'grafana-pyroscope-datasource' || ds.type === 'phlare')
          .map(toOption);

        setPromOptions(prom);
        setTempoOptions(tempo);
        setLokiOptions(loki);
        setClickHouseOptions(clickhouse);
        setPyroscopeOptions(pyroscope);
        setDsLoaded(true);

        // Auto-fill empty fields: prefer isDefault, then sole datasource
        setState((prev) => {
          const updates: Partial<State> = {};
          if (!prev.metricsUid) {
            const def = datasources.find((d) => d.type === 'prometheus' && d.isDefault);
            updates.metricsUid = def?.uid || (prom.length === 1 ? prom[0].value! : '');
          }
          if (!prev.tracesUid) {
            const def = datasources.find((d) => d.type === 'tempo' && d.isDefault);
            updates.tracesUid = def?.uid || (tempo.length === 1 ? tempo[0].value! : '');
          }
          if (!prev.logsUid) {
            const def = datasources.find((d) => d.type === 'loki' && d.isDefault);
            updates.logsUid = def?.uid || (loki.length === 1 ? loki[0].value! : '');
          }
          if (!prev.clickHouseUid) {
            const def = datasources.find((d) => d.type === 'grafana-clickhouse-datasource' && d.isDefault);
            updates.clickHouseUid = def?.uid || (clickhouse.length === 1 ? clickhouse[0].value! : '');
          }
          if (!prev.pyroscopeUid && pyroscope.length === 1) {
            updates.pyroscopeUid = pyroscope[0].value!;
          }

          // Auto-detect environment overrides from naming patterns
          if (
            !prev.envOverrides.some((row) => row.prometheusUid || row.tempoUid || row.lokiUid) &&
            (prom.length > 1 || tempo.length > 1 || loki.length > 1)
          ) {
            const envMap = new Map<string, { prometheusUid: string; tempoUid: string; lokiUid: string }>();
            const envPattern = /^(.+?)[-_](prometheus|mimir|tempo|loki)$/i;
            for (const ds of datasources) {
              if (ds.type !== 'tempo' && ds.type !== 'loki' && ds.type !== 'prometheus') {
                continue;
              }
              const match = ds.name.match(envPattern) || ds.uid.match(envPattern);
              if (match) {
                const env = match[1];
                const entry = envMap.get(env) || { prometheusUid: '', tempoUid: '', lokiUid: '' };
                if (ds.type === 'prometheus') {
                  entry.prometheusUid = ds.uid;
                } else if (ds.type === 'tempo') {
                  entry.tempoUid = ds.uid;
                } else {
                  entry.lokiUid = ds.uid;
                }
                envMap.set(env, entry);
              }
            }
            if (envMap.size > 0) {
              const overrides = new Map(prev.envOverrides.map((row) => [row.env, row]));
              for (const [env, ds] of envMap) {
                overrides.set(env, {
                  env,
                  ...ds,
                  alertRoutingEnv: overrides.get(env)?.alertRoutingEnv ?? '',
                });
              }
              updates.envOverrides = [...overrides.values()].sort((a, b) => a.env.localeCompare(b.env));
            }
          }

          return Object.keys(updates).length > 0 ? { ...prev, ...updates } : prev;
        });
      })
      .catch(() => {
        setDsLoaded(true);
      });
  }, []);

  const onAutoDetect = async () => {
    setDetecting(true);
    try {
      const result = await getCapabilities();
      setCaps(result);
      if (result.environments?.length) {
        setEnvOptions(result.environments.sort().map((e) => ({ label: e, value: e })));
      }
      if (result.spanMetrics.detected) {
        setState((prev) => ({
          ...prev,
          metricNamespace: result.spanMetrics.namespace || prev.metricNamespace,
          durationUnit: result.spanMetrics.durationUnit || prev.durationUnit,
        }));
      }
    } catch (e) {
      console.error('Auto-detect failed', e);
    } finally {
      setDetecting(false);
    }
  };

  // Read event value synchronously — never inside a setState updater.
  // e.currentTarget is null once React recycles the event; autofill extensions
  // also fire change events with a null currentTarget (crash on Config page).
  const readInputValue = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): string =>
    e.currentTarget?.value ?? e.target?.value ?? '';

  const onChange = (field: keyof Omit<State, 'envOverrides'>) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = readInputValue(e).trim();
    setState((prev) => ({ ...prev, [field]: value }));
  };

  const onLabelOverrideChange = (field: keyof LabelOverrides) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = readInputValue(e).trim() || undefined;
    setState((prev) => ({
      ...prev,
      labelOverrides: { ...prev.labelOverrides, [field]: value },
    }));
  };

  const onEnvChange = (idx: number, field: keyof EnvOverride) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = readInputValue(e).trim();
    setState((prev) => {
      const overrides = [...prev.envOverrides];
      overrides[idx] = { ...overrides[idx], [field]: value };
      return { ...prev, envOverrides: overrides };
    });
  };

  const addEnvOverride = () => {
    setState((prev) => ({
      ...prev,
      envOverrides: [
        ...prev.envOverrides,
        { env: '', prometheusUid: '', tempoUid: '', lokiUid: '', alertRoutingEnv: '' },
      ],
    }));
  };

  const removeEnvOverride = (idx: number) => {
    setState((prev) => ({
      ...prev,
      envOverrides: prev.envOverrides.filter((_, i) => i !== idx),
    }));
  };

  const onAliasChange = (idx: number, field: keyof IngressAlias) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = readInputValue(e).trim();
    setState((prev) => {
      const aliases = [...prev.ingressAliases];
      aliases[idx] = { ...aliases[idx], [field]: value };
      return { ...prev, ingressAliases: aliases };
    });
  };

  const addAlias = () => {
    setState((prev) => ({
      ...prev,
      ingressAliases: [...prev.ingressAliases, { hostname: '', service: '' }],
    }));
  };

  const removeAlias = (idx: number) => {
    setState((prev) => ({
      ...prev,
      ingressAliases: prev.ingressAliases.filter((_, i) => i !== idx),
    }));
  };

  const onServiceAliasChange = (idx: number, field: keyof ServiceAlias) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = readInputValue(e).trim();
    setState((prev) => {
      const aliases = [...prev.serviceAliases];
      aliases[idx] = { ...aliases[idx], [field]: value };
      return { ...prev, serviceAliases: aliases };
    });
  };

  const addServiceAlias = () => {
    setState((prev) => ({
      ...prev,
      serviceAliases: [...prev.serviceAliases, { inventory: '', scrape: '' }],
    }));
  };

  const removeServiceAlias = (idx: number) => {
    setState((prev) => ({
      ...prev,
      serviceAliases: prev.serviceAliases.filter((_, i) => i !== idx),
    }));
  };

  const onWatchlistChange =
    (idx: number, field: keyof OpsWatchlistEntry) => (e: React.ChangeEvent<HTMLInputElement>) => {
      const value = readInputValue(e).trim();
      setState((prev) => {
        const list = [...prev.opsWatchlist];
        list[idx] = { ...list[idx], [field]: value };
        return { ...prev, opsWatchlist: list };
      });
    };

  const addWatchlistEntry = () => {
    setState((prev) => ({
      ...prev,
      opsWatchlist: [...prev.opsWatchlist, { namespace: '', service: '' }],
    }));
  };

  const removeWatchlistEntry = (idx: number) => {
    setState((prev) => ({
      ...prev,
      opsWatchlist: prev.opsWatchlist.filter((_, i) => i !== idx),
    }));
  };

  const onSubmit = () => {
    // Build byEnvironment maps from overrides
    const metricsByEnv: Record<string, DsRef> = {};
    const tracesByEnv: Record<string, DsRef> = {};
    const logsByEnv: Record<string, DsRef> = {};
    const alertRoutingEnvironments: Record<string, string> = {};
    for (const ov of state.envOverrides) {
      if (ov.env) {
        if (ov.prometheusUid) {
          metricsByEnv[ov.env] = { uid: ov.prometheusUid, type: 'prometheus' };
        }
        if (ov.tempoUid) {
          tracesByEnv[ov.env] = { uid: ov.tempoUid, type: 'tempo' };
        }
        if (ov.lokiUid) {
          logsByEnv[ov.env] = { uid: ov.lokiUid, type: 'loki' };
        }
        if (ov.alertRoutingEnv) {
          alertRoutingEnvironments[ov.env] = ov.alertRoutingEnv;
        }
      }
    }

    // Build ingress alias map from rows, normalizing hostnames to match backend behavior.
    const ingressAliases: Record<string, string> = {};
    for (const alias of state.ingressAliases) {
      if (alias.hostname && alias.service) {
        const normalized = alias.hostname
          .toLowerCase()
          .replace(/\.$/, '')
          .replace(/:(443|80)$/, '');
        ingressAliases[normalized] = alias.service;
      }
    }

    // Inventory → scrape/browser ServiceName (ClickStack non-spanmetrics signals).
    const serviceAliases: Record<string, string> = {};
    for (const alias of state.serviceAliases) {
      if (alias.inventory && alias.scrape) {
        serviceAliases[alias.inventory] = alias.scrape;
      }
    }

    // Build ops watchlist, filtering out incomplete entries
    const opsWatchlist = state.opsWatchlist.filter((e) => e.namespace && e.service);

    // Send a secret only when the user acted on it: a newly typed value updates
    // it, an explicit Reset clears it (empty string — Grafana stores it and drops
    // the key from secureJsonFields on reload). An untouched configured secret is
    // omitted so it is never overwritten.
    const secureJsonData: Record<string, string> = {};
    if (state.serviceAccountToken) {
      secureJsonData.serviceAccountToken = state.serviceAccountToken;
    } else if (state.tokenReset) {
      secureJsonData.serviceAccountToken = '';
    }

    updatePluginAndReload(plugin.meta.id, {
      enabled,
      pinned,
      jsonData: {
        metricsDataSource: {
          uid: state.metricsUid,
          type: 'prometheus',
          ...(Object.keys(metricsByEnv).length > 0 ? { byEnvironment: metricsByEnv } : {}),
        },
        tracesDataSource: {
          uid: state.tracesUid,
          type: 'tempo',
          ...(Object.keys(tracesByEnv).length > 0 ? { byEnvironment: tracesByEnv } : {}),
        },
        logsDataSource: {
          uid: state.logsUid,
          type: 'loki',
          ...(Object.keys(logsByEnv).length > 0 ? { byEnvironment: logsByEnv } : {}),
        },
        clickHouseDataSource: state.clickHouseUid
          ? { uid: state.clickHouseUid, type: 'grafana-clickhouse-datasource' }
          : undefined,
        pyroscopeDataSource: state.pyroscopeUid
          ? { uid: state.pyroscopeUid, type: 'grafana-pyroscope-datasource' }
          : undefined,
        metricNamespace: state.metricNamespace || undefined,
        durationUnit: state.durationUnit || undefined,
        labelOverrides: Object.values(state.labelOverrides).some(Boolean) ? state.labelOverrides : undefined,
        alertRoutingEnvironments:
          Object.keys(alertRoutingEnvironments).length > 0 ? alertRoutingEnvironments : undefined,
        ingressAliases: Object.keys(ingressAliases).length > 0 ? ingressAliases : undefined,
        serviceAliases: Object.keys(serviceAliases).length > 0 ? serviceAliases : undefined,
        opsWatchlist: opsWatchlist.length > 0 ? opsWatchlist : undefined,
        knownTeams: (() => {
          // Newline-separated so team names may contain commas (e.g. "Payments, Billing").
          const teams = state.knownTeams
            .split('\n')
            .map((t) => t.trim())
            .filter(Boolean);
          return teams.length > 0 ? teams : undefined;
        })(),
        internalGrafanaUrl: state.internalGrafanaUrl.trim() || undefined,
        eventsDatabase: state.eventsDatabase.trim() || undefined,
        eventsTable: state.eventsTable.trim() || undefined,
        registryTable: state.registryTable.trim() || undefined,
        maxWindowDays: state.maxWindowDays.trim() ? Number(state.maxWindowDays.trim()) || undefined : undefined,
        piiMode: state.piiMode,
      },
      secureJsonData: Object.keys(secureJsonData).length > 0 ? secureJsonData : undefined,
    } as any);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <Alert severity="info" title="Telemetry backends">
        <strong>ClickStack mode:</strong> set ClickHouse below — existing OTel collectors writing to ClickHouse are
        enough (Mimir/Tempo/Loki not required). <strong>LGTM mode:</strong> configure Metrics (+ optional Traces/Logs).
        Feature status: docs/clickstack-migration/feature-matrix.md.
      </Alert>

      <FieldSet label="Data Sources" className={s.marginTop}>
        <p className={s.description}>
          Prefer <strong>ClickHouse (ClickStack)</strong> for this fork. LGTM datasources remain optional for dual-mode
          installs.
        </p>
        <Field
          label="ClickHouse (ClickStack)"
          description="Primary for ClickStack. grafana-clickhouse-datasource UID. Credentials stay on the Grafana datasource."
        >
          {dsLoaded && clickHouseOptions.length > 0 ? (
            <Combobox
              options={clickHouseOptions}
              value={state.clickHouseUid || null}
              onChange={(v) => setState((prev) => ({ ...prev, clickHouseUid: v?.value ?? '' }))}
              width={40}
              placeholder="Select ClickHouse datasource..."
              isClearable
            />
          ) : (
            <Input
              width={40}
              value={state.clickHouseUid}
              placeholder="e.g., clickhouse"
              onChange={onChange('clickHouseUid')}
            />
          )}
        </Field>
        {chExploreConfigMissing && (
          <Alert severity="warning" title="ClickHouse Explore Traces/Logs not configured">
            This datasource is missing <code>jsonData.traces.defaultTable</code> and/or{' '}
            <code>jsonData.logs.defaultTable</code>. Grafana Explore&apos;s Traces/Logs builders will emit empty-table
            SQL. Set OTel defaults on the datasource (see docs/configuration.md) or use APM&apos;s Open in Explore links
            (APM-owned rawSql).
          </Alert>
        )}
        <Field
          label="Metrics (Prometheus/Mimir)"
          description="LGTM path only — span metrics and service graph when ClickHouse is not used."
        >
          {dsLoaded && promOptions.length > 0 ? (
            <Combobox
              options={promOptions}
              value={state.metricsUid || null}
              onChange={(v) => setState((prev) => ({ ...prev, metricsUid: v?.value ?? '' }))}
              width={40}
              placeholder="Select Prometheus datasource..."
              isClearable
              data-testid={testIds.appConfig.apiUrl}
            />
          ) : (
            <Input
              width={40}
              data-testid={testIds.appConfig.apiUrl}
              value={state.metricsUid}
              placeholder="e.g., mimir"
              onChange={onChange('metricsUid')}
            />
          )}
        </Field>
        <Field label="Traces (Tempo)" description="Enables trace drill-down from the service overview.">
          {dsLoaded && tempoOptions.length > 0 ? (
            <Combobox
              options={tempoOptions}
              value={state.tracesUid || null}
              onChange={(v) => setState((prev) => ({ ...prev, tracesUid: v?.value ?? '' }))}
              width={40}
              placeholder="Select Tempo datasource..."
              isClearable
            />
          ) : (
            <Input width={40} value={state.tracesUid} placeholder="e.g., tempo" onChange={onChange('tracesUid')} />
          )}
        </Field>
        <Field
          label="Logs (Loki)"
          description="Enables the Logs tab (application logs by service) and Loki-based frontend metrics."
        >
          {dsLoaded && lokiOptions.length > 0 ? (
            <Combobox
              options={lokiOptions}
              value={state.logsUid || null}
              onChange={(v) => setState((prev) => ({ ...prev, logsUid: v?.value ?? '' }))}
              width={40}
              placeholder="Select Loki datasource..."
              isClearable
            />
          ) : (
            <Input width={40} value={state.logsUid} placeholder="e.g., loki" onChange={onChange('logsUid')} />
          )}
        </Field>
        <Field
          label="Profiling (Pyroscope)"
          description="Optional. Preferred UID for the Profiling tab. When empty, the plugin auto-detects the first grafana-pyroscope-datasource (or legacy phlare)."
        >
          {dsLoaded && pyroscopeOptions.length > 0 ? (
            <Combobox
              options={pyroscopeOptions}
              value={state.pyroscopeUid || null}
              onChange={(v) => setState((prev) => ({ ...prev, pyroscopeUid: v?.value ?? '' }))}
              width={40}
              placeholder="Select Pyroscope datasource..."
              isClearable
            />
          ) : (
            <Input
              width={40}
              value={state.pyroscopeUid}
              placeholder="e.g., pyroscope (optional)"
              onChange={onChange('pyroscopeUid')}
            />
          )}
        </Field>
      </FieldSet>

      <FieldSet label="Product Analytics (Events)" className={s.marginTop}>
        <p className={s.description}>
          Configure the ClickHouse table storing OTel product analytics events (Trends, Funnels, Retention, Paths,
          Events, Persons). Reuses the ClickHouse datasource above.
        </p>
        <Field label="Events database" description="Default: default">
          <Input width={40} value={state.eventsDatabase} placeholder="default" onChange={onChange('eventsDatabase')} />
        </Field>
        <Field label="Events table" description="Default: events">
          <Input width={40} value={state.eventsTable} placeholder="events" onChange={onChange('eventsTable')} />
        </Field>
        <Field label="Registry table" description="Optional event registry table (default: events_registry)">
          <Input
            width={40}
            value={state.registryTable}
            placeholder="events_registry"
            onChange={onChange('registryTable')}
          />
        </Field>
        <Field label="Max window (days)" description="Maximum lookback window for funnels and retention (default: 90)">
          <Input
            width={20}
            type="number"
            min={1}
            max={365}
            value={state.maxWindowDays}
            placeholder="90"
            onChange={onChange('maxWindowDays')}
          />
        </Field>
        <Field label="PII handling mode" description="How props keys matching the PII denylist are handled">
          <Combobox
            options={[
              { label: 'Hash (SHA-256 prefix)', value: 'hash' },
              { label: 'Drop from props', value: 'drop' },
            ]}
            value={state.piiMode}
            onChange={(v) => setState((prev) => ({ ...prev, piiMode: v?.value === 'drop' ? 'drop' : 'hash' }))}
            width={30}
          />
        </Field>
      </FieldSet>

      <FieldSet label="Per-Environment Datasources" className={s.marginTop}>
        <p className={s.description}>
          For multi-cluster setups where each environment has its own Tempo/Loki. Filtering by environment routes traces
          and logs to the matching datasource; metrics always read from the Mimir instance above. Environment names must
          match the dropdown values (the <code>deployment_environment</code> label in your OTel data). If Grafana
          notification policies use a different environment name, set its routing label below; queries still use the
          data environment name.
        </p>
        {state.envOverrides.map((ov, idx) => (
          <div key={idx} className={s.envRow}>
            <Field label="Environment">
              {envOptions.length > 0 ? (
                <Combobox
                  options={envOptions}
                  value={ov.env || null}
                  onChange={(v) =>
                    setState((prev) => {
                      const overrides = [...prev.envOverrides];
                      overrides[idx] = { ...overrides[idx], env: v?.value ?? '' };
                      return { ...prev, envOverrides: overrides };
                    })
                  }
                  width={20}
                  placeholder="Select environment..."
                />
              ) : (
                <Input width={20} value={ov.env} placeholder="e.g., prod" onChange={onEnvChange(idx, 'env')} />
              )}
            </Field>
            <Field label="Prometheus">
              {dsLoaded && promOptions.length > 0 ? (
                <Combobox
                  options={promOptions}
                  value={ov.prometheusUid || null}
                  onChange={(v) =>
                    setState((prev) => {
                      const overrides = [...prev.envOverrides];
                      overrides[idx] = { ...overrides[idx], prometheusUid: v?.value ?? '' };
                      return { ...prev, envOverrides: overrides };
                    })
                  }
                  width={25}
                  placeholder="Select Prometheus..."
                  isClearable
                />
              ) : (
                <Input
                  width={25}
                  value={ov.prometheusUid}
                  placeholder="e.g., dev-gcp-mimir"
                  onChange={onEnvChange(idx, 'prometheusUid')}
                />
              )}
            </Field>
            <Field label="Tempo">
              {dsLoaded && tempoOptions.length > 0 ? (
                <Combobox
                  options={tempoOptions}
                  value={ov.tempoUid || null}
                  onChange={(v) =>
                    setState((prev) => {
                      const overrides = [...prev.envOverrides];
                      overrides[idx] = { ...overrides[idx], tempoUid: v?.value ?? '' };
                      return { ...prev, envOverrides: overrides };
                    })
                  }
                  width={25}
                  placeholder="Select Tempo..."
                  isClearable
                />
              ) : (
                <Input
                  width={25}
                  value={ov.tempoUid}
                  placeholder="e.g., dev-gcp-tempo"
                  onChange={onEnvChange(idx, 'tempoUid')}
                />
              )}
            </Field>
            <Field label="Loki">
              {dsLoaded && lokiOptions.length > 0 ? (
                <Combobox
                  options={lokiOptions}
                  value={ov.lokiUid || null}
                  onChange={(v) =>
                    setState((prev) => {
                      const overrides = [...prev.envOverrides];
                      overrides[idx] = { ...overrides[idx], lokiUid: v?.value ?? '' };
                      return { ...prev, envOverrides: overrides };
                    })
                  }
                  width={25}
                  placeholder="Select Loki..."
                  isClearable
                />
              ) : (
                <Input
                  width={25}
                  value={ov.lokiUid}
                  placeholder="e.g., dev-gcp-loki"
                  onChange={onEnvChange(idx, 'lokiUid')}
                />
              )}
            </Field>
            <Field label="Alert routing env">
              <Input
                width={20}
                value={ov.alertRoutingEnv}
                placeholder="e.g., prod-gcp"
                onChange={onEnvChange(idx, 'alertRoutingEnv')}
              />
            </Field>
            <IconButton name="trash-alt" tooltip="Remove" onClick={() => removeEnvOverride(idx)} />
          </div>
        ))}
        <Button variant="secondary" icon="plus" onClick={addEnvOverride} size="sm">
          Add environment override
        </Button>
      </FieldSet>

      <FieldSet label="Authentication (fallback)" className={s.marginTop}>
        <p className={s.description}>
          Normally leave this blank when Grafana can authenticate the plugin backend via managed service accounts. Set a
          token when those aren&apos;t available, or when Grafana runs behind an OAuth2 proxy and the backend needs a
          service account for internal datasource calls.
        </p>
        {caps?.grafanaUrl && (
          <p className={s.description}>
            Plugin reaches Grafana at: <code>{caps.grafanaUrl}</code>
          </p>
        )}
        <Field
          label="Internal Grafana URL"
          description="Optional override. Leave empty: the backend auto-detects Grafana on 127.0.0.1:3000, then the App URL. Set it only when Grafana listens on a non-default address."
        >
          <Input
            width={40}
            value={state.internalGrafanaUrl}
            placeholder="http://localhost:3000"
            onChange={(e) => {
              const value = readInputValue(e);
              setState((prev) => ({ ...prev, internalGrafanaUrl: value }));
            }}
          />
        </Field>
        <Field
          label="Grafana Service Account Token"
          description={
            <>
              Optional fallback. Create a{' '}
              <a href="/org/serviceaccounts" target="_blank" rel="noreferrer">
                service account
              </a>{' '}
              with <strong>Viewer</strong> role; the token only needs read access to the configured datasources.
            </>
          }
        >
          <SecretInput
            width={40}
            isConfigured={state.tokenConfigured}
            value={state.serviceAccountToken}
            placeholder="glsa_..."
            onChange={(e) => {
              const value = readInputValue(e);
              setState((prev) => ({ ...prev, serviceAccountToken: value, tokenReset: false }));
            }}
            onReset={() =>
              setState((prev) => ({ ...prev, serviceAccountToken: '', tokenConfigured: false, tokenReset: true }))
            }
          />
        </Field>
      </FieldSet>

      <FieldSet label="Detection & Overrides" className={s.marginTop}>
        <p className={s.description}>
          The plugin probes Mimir to auto-detect your metric naming convention. Use the overrides below only if it picks
          the wrong namespace or duration unit.
        </p>
        <div className={s.detectRow}>
          <Button variant="secondary" onClick={onAutoDetect} disabled={detecting}>
            {detecting ? 'Detecting...' : 'Auto-detect capabilities'}
          </Button>
        </div>

        {caps?.clickHouse && !caps.clickHouse.available && (
          <Alert severity="error" title="Data source unavailable" className={s.marginTop}>
            {caps.clickHouse.error || 'Select a working data source above, save, then run Auto-detect again.'}
          </Alert>
        )}

        {caps && !caps.spanMetrics.detected && !(caps.clickHouse && !caps.clickHouse.available) && (
          <Alert severity="warning" title="No span metrics detected" className={s.marginTop}>
            {caps.clickHouse || state.clickHouseUid
              ? 'Could not find traces.spanmetrics.calls in ClickHouse. Verify the OTel Collector spanmetrics connector is writing into ClickStack.'
              : "Could not find span metrics in the configured metrics datasource. Verify the OTel Collector's spanmetrics connector is running and the service account token (if required) has read access."}
          </Alert>
        )}

        {caps?.spanMetrics.detected && (
          <Alert severity="success" title="Span metrics detected" className={s.marginTop}>
            Namespace: <strong>{caps.spanMetrics.namespace || '(none)'}</strong>, Duration unit:{' '}
            <strong>{caps.spanMetrics.durationUnit}</strong>, Services found:{' '}
            <strong>{caps.services?.length ?? 0}</strong>
            {caps.serviceGraph?.detected && (
              <div style={{ marginTop: 4 }}>
                Service graph: <strong>{caps.serviceGraph.prefix}</strong> ✓
              </div>
            )}
            {caps.tempo && (
              <div style={{ marginTop: 4 }}>
                Tempo: {caps.tempo.available ? '✓ connected' : `✗ ${caps.tempo.error}`}
              </div>
            )}
            {caps.loki && (
              <div style={{ marginTop: 4 }}>Loki: {caps.loki.available ? '✓ connected' : `✗ ${caps.loki.error}`}</div>
            )}
            {caps.tempoByEnv && Object.keys(caps.tempoByEnv).length > 0 && (
              <div style={{ marginTop: 8 }}>
                Per-environment Tempo:{' '}
                {Object.entries(caps.tempoByEnv).map(([env, st]) => (
                  <span key={env}>
                    <strong>{env}</strong>: {st.available ? '✓' : `✗ ${st.error}`}{' '}
                  </span>
                ))}
              </div>
            )}
            {caps.lokiByEnv && Object.keys(caps.lokiByEnv).length > 0 && (
              <div style={{ marginTop: 4 }}>
                Per-environment Loki:{' '}
                {Object.entries(caps.lokiByEnv).map(([env, st]) => (
                  <span key={env}>
                    <strong>{env}</strong>: {st.available ? '✓' : `✗ ${st.error}`}{' '}
                  </span>
                ))}
              </div>
            )}
          </Alert>
        )}

        <Field
          label="Metric Namespace"
          description="The prefix used by your spanmetrics connector (e.g., traces_spanmetrics, spanmetrics). Leave empty to auto-detect."
          className={s.marginTop}
        >
          <Input
            width={40}
            value={state.metricNamespace}
            placeholder="auto-detect"
            onChange={onChange('metricNamespace')}
          />
        </Field>
        <Field
          label="Duration Unit"
          description="Whether your span duration histograms use milliseconds or seconds. Leave empty to auto-detect."
        >
          <Input width={20} value={state.durationUnit} placeholder="auto-detect" onChange={onChange('durationUnit')} />
        </Field>

        <Field
          label="Service Name Label"
          description='Prometheus label for the service name. Default: "service_name". Tempo metrics generator emits "service".'
          className={s.marginTop}
        >
          <Input
            width={40}
            value={state.labelOverrides.serviceNameLabel || ''}
            placeholder="service_name"
            onChange={onLabelOverrideChange('serviceNameLabel')}
          />
        </Field>
        <Field
          label="Service Namespace Label"
          description='Prometheus label for the service namespace. Default: "service_namespace".'
        >
          <Input
            width={40}
            value={state.labelOverrides.serviceNamespaceLabel || ''}
            placeholder="service_namespace"
            onChange={onLabelOverrideChange('serviceNamespaceLabel')}
          />
        </Field>
        <Field
          label="Deployment Environment Label"
          description='Prometheus label for the deployment environment. Default: "k8s_cluster_name".'
        >
          <Input
            width={40}
            value={state.labelOverrides.deploymentEnvLabel || ''}
            placeholder="k8s_cluster_name"
            onChange={onLabelOverrideChange('deploymentEnvLabel')}
          />
        </Field>
      </FieldSet>

      <FieldSet label="Service Aliases (ClickStack)" className={s.marginTop}>
        <p className={s.description}>
          Map inventory (spanmetrics) names to scrape/browser <code>ServiceName</code> values for Runtime, Custom
          Metrics, HyperDX sessions/webvitals, and browser Issues. Canonical UI/URL stays the inventory name. Missing
          entries yield empty panels with a configure hint — no silent <code>-api</code>↔<code>-app</code> rewrite.
          Identity entries (e.g. <code>storefront</code>→<code>storefront</code>) are required when the names already
          match.
        </p>
        {state.serviceAliases.map((alias, idx) => (
          <div key={idx} className={s.envRow}>
            <Field label={idx === 0 ? 'Inventory name' : undefined}>
              <Input
                width={30}
                value={alias.inventory}
                placeholder="checkout-api"
                onChange={onServiceAliasChange(idx, 'inventory')}
              />
            </Field>
            <Field label={idx === 0 ? 'Scrape / browser name' : undefined}>
              <Input
                width={30}
                value={alias.scrape}
                placeholder="checkout"
                onChange={onServiceAliasChange(idx, 'scrape')}
              />
            </Field>
            <IconButton name="trash-alt" tooltip="Remove alias" onClick={() => removeServiceAlias(idx)} />
          </div>
        ))}
        <Button variant="secondary" icon="plus" size="sm" onClick={addServiceAlias} type="button">
          Add service alias
        </Button>
      </FieldSet>

      <FieldSet label="Ingress Aliases" className={s.marginTop}>
        <p className={s.description}>
          Map ingress hostnames to service names so callers that reach services via a public ingress become visible in
          the caller list and service map.
        </p>
        {state.ingressAliases.map((alias, idx) => (
          <div key={idx} className={s.envRow}>
            <Field label={idx === 0 ? 'Ingress Hostname' : undefined}>
              <Input
                width={40}
                value={alias.hostname}
                placeholder="auth.internal.example.com"
                onChange={onAliasChange(idx, 'hostname')}
              />
            </Field>
            <Field label={idx === 0 ? 'Service Name' : undefined}>
              <Input
                width={30}
                value={alias.service}
                placeholder="access-control"
                onChange={onAliasChange(idx, 'service')}
              />
            </Field>
            <IconButton name="trash-alt" tooltip="Remove alias" onClick={() => removeAlias(idx)} />
          </div>
        ))}
        <Button variant="secondary" icon="plus" size="sm" onClick={addAlias} type="button">
          Add alias
        </Button>
      </FieldSet>

      <FieldSet label="Ops Status Board" className={s.marginTop}>
        <p className={s.description}>
          Define which services appear on the{' '}
          <a href={`/a/${plugin.meta.id}/ops`} target="_blank" rel="noreferrer">
            Ops Status Board
          </a>
          . This is a shared watchlist visible to all users — editing via the board API requires Editor or Admin.
        </p>
        {state.opsWatchlist.map((entry, idx) => (
          <div key={idx} className={s.envRow}>
            <Field label={idx === 0 ? 'Namespace' : undefined}>
              <Input
                width={25}
                value={entry.namespace}
                placeholder="namespace"
                onChange={onWatchlistChange(idx, 'namespace')}
              />
            </Field>
            <Field label={idx === 0 ? 'Service' : undefined}>
              <Input
                width={35}
                value={entry.service}
                placeholder="service-name"
                onChange={onWatchlistChange(idx, 'service')}
              />
            </Field>
            <IconButton name="trash-alt" tooltip="Remove" onClick={() => removeWatchlistEntry(idx)} />
          </div>
        ))}
        <Button variant="secondary" icon="plus" size="sm" onClick={addWatchlistEntry} type="button">
          Add service
        </Button>
      </FieldSet>

      <FieldSet label="Service ownership" className={s.marginTop}>
        <p className={s.description}>
          Optional allow-list for <code>owner.team</code> values (see docs/ownership.md). Leave empty for free text.
          Unknown teams still show in the UI but are flagged.
        </p>
        <Field label="Known teams" description="One team per line (names may contain commas)">
          <TextArea
            rows={3}
            value={state.knownTeams}
            placeholder={'platform\nsre\nPayments, Billing'}
            onChange={(e) => {
              const value = readInputValue(e);
              setState((prev) => ({ ...prev, knownTeams: value }));
            }}
          />
        </Field>
      </FieldSet>

      <div className={s.marginTop}>
        <Button type="submit" data-testid={testIds.appConfig.submit}>
          Save settings
        </Button>
      </div>
    </form>
  );
};

export default AppConfig;

const getStyles = (theme: GrafanaTheme2) => ({
  marginTop: css`
    margin-top: ${theme.spacing(3)};
  `,
  detectRow: css`
    margin-bottom: ${theme.spacing(2)};
  `,
  description: css`
    color: ${theme.colors.text.secondary};
    margin-bottom: ${theme.spacing(2)};
    font-size: ${typographyFontSize(theme, 'sm')};
  `,
  envRow: css`
    display: flex;
    gap: ${theme.spacing(2)};
    align-items: flex-end;
    margin-bottom: ${theme.spacing(1)};
  `,
});

const updatePluginAndReload = async (pluginId: string, data: Partial<PluginMeta<AppPluginSettings>>) => {
  try {
    await updatePlugin(pluginId, data);
    window.location.reload();
  } catch (e) {
    console.error('Error while updating the plugin', e);
  }
};

const updatePlugin = async (pluginId: string, data: Partial<PluginMeta>) => {
  const response = await getBackendSrv().fetch({
    url: `/api/plugins/${pluginId}/settings`,
    method: 'POST',
    data,
  });
  return lastValueFrom(response);
};
