# Stable URL contract

These URL patterns and query parameters are a **stable API**. Alert
annotations, Slack notifications, runbooks, and shared links depend on them —
treat renames as breaking changes: keep the old parameter resolving as an
alias for at least two minor releases and note the change in the CHANGELOG.

### Breaking: plugin ID path prefix (0.32+)

The app plugin ID changed from `clickhouse-apm-app` to `omnivya-apm-app`.
Grafana mounts app routes under `/a/<plugin-id>/…`, so **`/a/clickhouse-apm-app/…`
no longer resolves** to this plugin. A plugin cannot register routes under
another plugin ID. Operators who need the old prefix must add a reverse-proxy
or Grafana ingress rewrite for at least two minor releases; otherwise update
bookmarks, alert `dashboard_url` annotations, and shared links to
`/a/omnivya-apm-app/…`.

## Service pages

```
/a/omnivya-apm-app/services                                  service inventory
/a/omnivya-apm-app/services/{namespace}/{service}            service detail
/a/omnivya-apm-app/namespaces/{namespace}                    namespace overview
/a/omnivya-apm-app/dependencies/{name}                       dependency detail
```

## Fleet pages

```
/a/omnivya-apm-app/service-map                               global service map (#22)
/a/omnivya-apm-app/jobs                                      cron / Naisjob inventory (#74)
/a/omnivya-apm-app/capacity                                  resource efficiency & right-sizing
```

Fleet pages read the global `from`/`to` and `environment` params (below) and
carry their own view/filter params (see "Page-scoped query parameters").

## Shared query parameters

| Param         | Values                                                                                                                             | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tab`         | `overview` \| `issues` \| `alerts` \| `backend` \| `frontend` \| `database` \| `dependencies` \| `traces` \| `logs` \| `profiling` | Active tab on the service detail page. `overview` is the default and is stored by **omitting** the param. `backend` is the merged Endpoints (RED) + Runtime (USE) tab (docs/ia-review-2.md). **Legacy aliases** `tab=server` and `tab=runtime` (the former Endpoints and Runtime tabs) resolve to `tab=backend` **forever** — old bookmarks, links, and annotations keep working. `overview`, `alerts`, `backend`, `frontend`, `database`, and `profiling` are **always shown** (`profiling` renders an enablement empty-state when Pyroscope is absent — letter J / ticket 18). The remaining values are **capability-gated** and silently fall back to `overview` when their datasource is absent: `issues`/`logs` need Loki, `traces` needs Tempo, `dependencies` needs service-graph metrics. |
| `environment` | cluster name (e.g. `prod-gcp`), comma-separated for multi-select                                                                   | Environment filter, matches the `k8s_cluster_name` label (or the configured override)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `from`, `to`  | Grafana time expressions (`now-1h`, `now`, ISO-8601, unix ms)                                                                      | Global shared time range, owned by the page-header time picker (`HeaderTimeControls`) and read by every tab and fleet page via `src/utils/timeRange.ts`. Relative expressions are stored verbatim; absolute picks/zoom store ISO-8601. Defaults `now-1h`/`now`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Page-scoped query parameters

These params belong to a single page or tab. They are shareable deep-link state
and follow the same stability promise as the shared params above.

### Service Map (`/service-map`)

| Param         | Values                     | Meaning                                                                                                                                |
| ------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `view`        | `namespaces` \| `services` | Cluster granularity of the map. When absent/invalid it defaults by fleet size (`namespaces` above ~50 services, otherwise `services`). |
| `environment` | cluster name               | Same semantics as the shared `environment` param.                                                                                      |

### Jobs (`/jobs`)

| Param       | Values                                                                                 | Meaning                                                        |
| ----------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `namespace` | comma-separated namespace list                                                         | Namespace filter (multi-select).                               |
| `q`         | free text                                                                              | Name search filter.                                            |
| `status`    | `failing`                                                                              | When set, shows only failing jobs (the only recognized value). |
| `sort`      | `name` \| `namespace` \| `cluster` \| `schedule` \| `lastRun` \| `nextRun` \| `streak` | Sort column (default `name`).                                  |
| `dir`       | `asc` \| `desc`                                                                        | Sort direction (default `asc`).                                |

### Capacity (`/capacity`)

| Param         | Values                                                 | Meaning                                                                        |
| ------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `namespace`   | namespace name                                         | Optional fleet filter (Combobox).                                              |
| `environment` | cluster name                                           | Same as shared `environment` (Combobox).                                       |
| `workload`    | workload / service name                                | Optional right-sizing filter; auto-opens drawer if one recommendation matches. |
| `capTab`      | `overview` \| `namespaces` \| `nodes` \| `rightsizing` | Active Capacity tab (`overview` when omitted).                                 |

Predict opens as a drawer from a namespace/node row (Combobox scope). History/Forecast tabs and `histNs` are removed.

### Issues tab facets (`tab=issues`)

Faceted narrowing of the unified issues list. Setting any facet scopes the list
to browser telemetry (facet fields are Faro logfmt fields). Values are the
free-form facet strings discovered from the backend `facets` response; an empty
or absent value means no filter.

| Param          | Meaning                            |
| -------------- | ---------------------------------- |
| `issueVersion` | Filter to a single `app_version`.  |
| `issueBrowser` | Filter to a single `browser_name`. |
| `issuePage`    | Filter to a single `page_url`.     |

### Overview tab SLO (`tab=overview`)

| Param | Values                                   | Meaning                                                                                          |
| ----- | ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `slo` | `0.99` \| `0.995` \| `0.999` \| `0.9999` | Selected SLO target for the error-budget panel. Any other value falls back to `0.999` (default). |

## Firing-alert drawer (Alerts tab)

The #32 firing-alert detail drawer opens purely from URL state, so a firing
alert is shareable as a deep link without a new route:

```
/a/omnivya-apm-app/services/{namespace}/{service}?tab=alerts&environment={env}&firingAlert={ruleName}
```

| Param         | Meaning                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `firingAlert` | Alert **rule name** (not a UID — the ruler→Grafana rule-UID join is out of scope, #33 Phase 2). Opens the read-only detail drawer for that rule, resolved against the Alerts tab's already-loaded rule set (`getServiceAlerts`) — no extra fetch. When the name resolves to no firing rule (state cleared, rule gone), the drawer degrades to "state unavailable". |

The drawer's own outbound links reuse existing contracts: the RED-panel link
targets `tab=backend&from={activeAt-15m}&to=now`, and the best-effort
related-Issue link uses `issueId`/`exceptionHash` (above) — emitted **only**
when an instance label confidently resolves to an issue identity.

## Exception drawer (Issues tab + Frontend tab)

The ExceptionDrawer opens purely from URL state — this is the deep-link target
for alert notifications (#65) and shared investigations. `issueId` (and the
legacy `exceptionHash`) resolve identically on **both** `tab=issues` (#69 P1,
the unified triage surface) and `tab=frontend` (the compact browser-scoped
row) via the shared `useExceptionDrawerState` hook
(`src/pages/tabs/frontend/useExceptionDrawer.ts`) — a link built for one tab
still opens the drawer if shared or bookmarked with the other:

```
/a/omnivya-apm-app/services/{namespace}/{service}?tab=issues&environment={env}&issueId={fingerprint}[&exceptionSessionId={id}]
/a/omnivya-apm-app/services/{namespace}/{service}?tab=frontend&environment={env}&exceptionHash={hash}[&exceptionSessionId={id}]
```

| Param                | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `issueId`            | Fingerprint-based issue identity (#62), e.g. `v1:9f2ab31c04d7e655`. The primary drawer key, and it opens the drawer for **both** sources (#84): the hook resolves it against the unified issues list (`/issues`) for the issue's `source` + member hashes. Browser issues query Loki by hash; server issues have no Alloy hash and instead load occurrences from `/issues/occurrences` (re-scanned by recomputed fingerprint). A server `issueId` no longer redirects to the Logs tab — it opens the same drawer. |
| `exceptionHash`      | Legacy identity: a single Faro/Alloy `hash`. Still resolves (opens the drawer scoped to that one hash) — keep supporting it forever; old alert annotations and shared links use it. Browser-only.                                                                                                                                                                                                                                                                                                                 |
| `exceptionSessionId` | Selected session inside the drawer (optional, browser issues only). Never meaningful without `issueId`/`exceptionHash`.                                                                                                                                                                                                                                                                                                                                                                                           |

Rules for maintainers:

- Update both params in **one** `setSearchParams` transaction via
  `useUrlParams()` — see AGENTS.md ("URL search params").
- `tab=frontend&issueId=…` and legacy `exceptionHash` links keep resolving
  forever — they predate the Issues tab and ship in alert annotations.
- Alert-template deep links (`pkg/plugin/alerttemplates.go`) point
  issue-related annotations (`exception-spike`, `new-exceptions`) at
  `tab=issues`; the `web-vitals` template still points at `tab=frontend`
  (a UX-health alert, not an issue).
