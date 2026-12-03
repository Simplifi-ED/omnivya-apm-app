// Package queries contains Prometheus query helpers and response models.
package queries

// DataSourceRef identifies a Grafana datasource.
type DataSourceRef struct {
	UID  string `json:"uid"`
	Type string `json:"type"`
}

// EnvAwareDataSource holds a default datasource UID plus optional per-environment overrides.
type EnvAwareDataSource struct {
	UID           string                   `json:"uid"`
	Type          string                   `json:"type"`
	ByEnvironment map[string]DataSourceRef `json:"byEnvironment,omitempty"`
}

// Resolve returns the datasource ref for a given environment.
// Falls back to the default UID/Type when the environment has no override.
func (e EnvAwareDataSource) Resolve(env string) DataSourceRef {
	if env != "" {
		if ds, ok := e.ByEnvironment[env]; ok && ds.UID != "" {
			return ds
		}
	}
	return DataSourceRef{UID: e.UID, Type: e.Type}
}

// Allows reports whether uid is one of this datasource's configured UIDs
// (the default or any per-environment override). Endpoints that accept a
// client-supplied datasource UID use this to reject arbitrary UIDs before
// proxying with the service-account token (defence against a confused-deputy
// proxy to an unrelated datasource).
func (e EnvAwareDataSource) Allows(uid string) bool {
	if uid == "" {
		return false
	}
	if uid == e.UID {
		return true
	}
	for _, ds := range e.ByEnvironment {
		if uid == ds.UID {
			return true
		}
	}
	return false
}

// HasEnvironment returns true if an override exists for the given environment.
func (e EnvAwareDataSource) HasEnvironment(env string) bool {
	if env == "" {
		return true // default always "exists"
	}
	_, ok := e.ByEnvironment[env]
	return ok
}

// LabelOverrides allows overriding the default Prometheus label names emitted by
// different OTel pipelines. All fields are optional; empty string means "use default".
// Useful when using Tempo's metrics generator, which emits "service" instead of
// "service_name", or custom label names for namespace/environment.
type LabelOverrides struct {
	// ServiceName overrides the label used to identify the service (default: "service_name").
	// Tempo metrics generator emits "service" instead.
	ServiceName string `json:"serviceNameLabel,omitempty"`

	// ServiceNamespace overrides the label used for the service namespace (default: "service_namespace").
	// When using Tempo with k8s.namespace.name dimension this becomes "k8s_namespace_name".
	ServiceNamespace string `json:"serviceNamespaceLabel,omitempty"`

	// DeploymentEnv overrides the label used for the deployment environment (default: "k8s_cluster_name").
	DeploymentEnv string `json:"deploymentEnvLabel,omitempty"`
}

// PluginSettings holds parsed jsonData from the app plugin configuration.
type PluginSettings struct {
	MetricsDataSource EnvAwareDataSource `json:"metricsDataSource"`
	TracesDataSource  EnvAwareDataSource `json:"tracesDataSource"`
	LogsDataSource    EnvAwareDataSource `json:"logsDataSource"`

	// ClickHouseDataSource is the Grafana ClickHouse datasource used for
	// ClickStack-backed queries (grafana-clickhouse-datasource). Optional while
	// the plugin still supports the LGTM path; required for ClickStack mode.
	ClickHouseDataSource DataSourceRef `json:"clickHouseDataSource"`

	// PyroscopeDataSource is an optional preferred Grafana Pyroscope (or legacy
	// Phlare) datasource UID for the Profiling tab. When empty, /capabilities
	// auto-detects the first matching DS type. When set, that UID is preferred
	// if it exists and is a profiling type.
	PyroscopeDataSource DataSourceRef `json:"pyroscopeDataSource"`

	// InternalGrafanaURL is an optional override for backend → Grafana API
	// calls (e.g. http://localhost:3000 or http://127.0.0.1:3000/grafana).
	// Use when the SDK AppURL is an external ingress/OAuth2 URL that rejects
	// service-account bearer tokens from inside the Grafana process.
	InternalGrafanaURL string `json:"internalGrafanaUrl,omitempty"`

	// Optional overrides (auto-detected if empty)
	MetricNamespace string `json:"metricNamespace,omitempty"`
	DurationUnit    string `json:"durationUnit,omitempty"`

	// LabelOverrides allows customising Prometheus label names for non-standard OTel pipelines.
	LabelOverrides LabelOverrides `json:"labelOverrides"`

	// AlertRoutingEnvironments maps data environment names to Grafana notification
	// policy env labels. Unmapped environments use their data environment name.
	AlertRoutingEnvironments map[string]string `json:"alertRoutingEnvironments,omitempty"`

	// IngressAliases maps ingress hostnames to the service_name they route to.
	// This allows the plugin to discover callers that reach a service via its
	// ingress hostname (e.g., on-prem callers using a public ingress).
	// Key: hostname, Value: service_name.
	IngressAliases map[string]string `json:"ingressAliases,omitempty"`

	// ServiceAliases maps inventory / spanmetrics service names to the
	// scrape or browser ServiceName used by non-spanmetrics signals
	// (Runtime go_*/process_*, custom metrics, HyperDX sessions/webvitals,
	// browser Issues). Key: inventory name, Value: scrape/browser name.
	// Missing entry → empty panels + operator hint (no silent -api↔-app heuristic).
	ServiceAliases map[string]string `json:"serviceAliases,omitempty"`

	// KnownTeams is an optional allow-list for owner.team values (docs/ownership.md).
	// Empty = free text. When set, unknown teams still display but teamKnown=false.
	KnownTeams []string `json:"knownTeams,omitempty"`

	// Product analytics ClickHouse settings (all optional, default to default.events).
	EventsDatabase string `json:"eventsDatabase,omitempty"`
	EventsTable    string `json:"eventsTable,omitempty"`
	RegistryTable  string `json:"registryTable,omitempty"`
	MaxWindowDays  int    `json:"maxWindowDays,omitempty"`
	PIIMode        string `json:"piiMode,omitempty"`

	// CapacityCostRates overrides the on-demand unit rates used for Capacity
	// reclaimable/deficit USD estimates. Zero values keep the built-in defaults
	// ($0.0316/vCPU-hr, $0.0042/GiB-hr).
	CapacityCostRates CapacityCostRates `json:"capacityCostRates"`
}

// CapacityCostRates are hourly on-demand unit prices for Capacity savings estimates.
type CapacityCostRates struct {
	CPUHourUSD    float64 `json:"cpuHourUsd,omitempty"`
	MemoryGiBHour float64 `json:"memoryGibHourUsd,omitempty"`
}

// AnalyticsSettings returns normalized product analytics settings with defaults applied.
func (s PluginSettings) AnalyticsSettings() (database, table, registry string, maxWindowDays int, piiMode string) {
	database = s.EventsDatabase
	if database == "" {
		database = CHDatabaseDefault
	}
	table = s.EventsTable
	if table == "" {
		table = "events"
	}
	registry = s.RegistryTable
	if registry == "" {
		registry = "events_registry"
	}
	maxWindowDays = s.MaxWindowDays
	if maxWindowDays <= 0 {
		maxWindowDays = 90
	}
	piiMode = s.PIIMode
	if piiMode != "drop" {
		piiMode = "hash"
	}
	return database, table, registry, maxWindowDays, piiMode
}

// Capabilities represents the detected OTel data capabilities.
type Capabilities struct {
	SpanMetrics  SpanMetricsCapability  `json:"spanMetrics"`
	ServiceGraph ServiceGraphCapability `json:"serviceGraph"`
	Tempo        DataSourceStatus       `json:"tempo"`
	Loki         DataSourceStatus       `json:"loki"`
	Services     []string               `json:"services"`
	Environments []string               `json:"environments,omitempty"`

	// ClickHouse is set when a ClickHouse datasource is configured (ClickStack
	// mode). Available=false means the tunnel/DS is unreachable — not "no data".
	ClickHouse *DataSourceStatus `json:"clickHouse,omitempty"`

	// Pyroscope profiling datasource availability (M7 / letter J). When
	// available=false the Profiling tab stays visible with an enablement hint
	// (ticket 18) — no fake profiles.
	Pyroscope PyroscopeCapability `json:"pyroscope"`

	// Analytics indicates whether the configured product analytics events table
	// is present in ClickHouse.
	Analytics AnalyticsCapability `json:"analytics"`

	// Per-environment datasource availability
	TempoByEnv map[string]DataSourceStatus `json:"tempoByEnv,omitempty"`
	LokiByEnv  map[string]DataSourceStatus `json:"lokiByEnv,omitempty"`

	// GrafanaURL is the base URL the backend uses for Grafana API calls.
	GrafanaURL string `json:"grafanaUrl,omitempty"`
}

// AnalyticsCapability describes whether the product analytics events table is available.
type AnalyticsCapability struct {
	Available bool   `json:"available"`
	Table     string `json:"table,omitempty"`
	Error     string `json:"error,omitempty"`
}

// PyroscopeCapability describes a detected Pyroscope (or legacy Phlare)
// profiling datasource. UID is the datasource UID used by the frontend
// Profiling tab's flame-graph queries.
type PyroscopeCapability struct {
	Available bool   `json:"available"`
	UID       string `json:"uid,omitempty"`
}

// SpanMetricsCapability describes detected span metrics configuration.
type SpanMetricsCapability struct {
	Detected       bool   `json:"detected"`
	Namespace      string `json:"namespace,omitempty"`
	CallsMetric    string `json:"callsMetric,omitempty"`
	DurationMetric string `json:"durationMetric,omitempty"`
	DurationUnit   string `json:"durationUnit,omitempty"`
}

// ServiceGraphCapability describes detected service graph metrics.
type ServiceGraphCapability struct {
	Detected bool   `json:"detected"`
	Prefix   string `json:"prefix,omitempty"` // e.g. "traces_service_graph" or "service_graph"
}

// DataSourceStatus describes whether a datasource is reachable.
type DataSourceStatus struct {
	Available bool   `json:"available"`
	Error     string `json:"error,omitempty"`
}

// ServiceSummary is a single service entry for the inventory page.
type ServiceSummary struct {
	Name           string      `json:"name"`
	Namespace      string      `json:"namespace"`
	Environment    string      `json:"environment,omitempty"`
	SDKLanguage    string      `json:"sdkLanguage,omitempty"`
	Framework      string      `json:"framework,omitempty"`
	HasFrontend    bool        `json:"hasFrontend,omitempty"`
	IsSidecar      bool        `json:"isSidecar,omitempty"`
	HasServerSpans bool        `json:"hasServerSpans,omitempty"`
	Rate           float64     `json:"rate"`
	ErrorRate      float64     `json:"errorRate"`
	P95Duration    float64     `json:"p95Duration"`
	DurationUnit   string      `json:"durationUnit"`
	RateSeries     []DataPoint `json:"rateSeries,omitempty"`
	ErrorSeries    []DataPoint `json:"errorSeries,omitempty"`
	DurationSeries []DataPoint `json:"durationSeries,omitempty"`
}

// DataPoint is a timestamp-value pair for sparkline charts.
type DataPoint struct {
	Timestamp int64   `json:"t"`
	Value     float64 `json:"v"`
}

// OperationSummary is a single operation entry for the operations table.
type OperationSummary struct {
	SpanName        string  `json:"spanName"`
	SpanKind        string  `json:"spanKind"`
	SpanKindRaw     string  `json:"spanKindRaw"`
	HTTPMethod      string  `json:"httpMethod,omitempty"`
	HTTPRoute       string  `json:"httpRoute,omitempty"`
	RPCService      string  `json:"rpcService,omitempty"`
	RPCMethod       string  `json:"rpcMethod,omitempty"`
	DBSystem        string  `json:"dbSystem,omitempty"`
	MessagingSystem string  `json:"messagingSystem,omitempty"`
	Rate            float64 `json:"rate"`
	ErrorRate       float64 `json:"errorRate"`
	P50Duration     float64 `json:"p50Duration"`
	P95Duration     float64 `json:"p95Duration"`
	P99Duration     float64 `json:"p99Duration"`
	DurationUnit    string  `json:"durationUnit"`
}

// DependencyOperation represents an operation calling a specific dependency,
// grouped by span name and calling service.
type DependencyOperation struct {
	SpanName             string  `json:"spanName"`
	CallingService       string  `json:"callingService"`
	DbName               string  `json:"dbName,omitempty"`
	DbOperation          string  `json:"dbOperation,omitempty"`
	MessagingDestination string  `json:"messagingDestination,omitempty"`
	Rate                 float64 `json:"rate"`
	ErrorRate            float64 `json:"errorRate"`
	P95Duration          float64 `json:"p95Duration"`
	DurationUnit         string  `json:"durationUnit"`
}

// EndpointSummary represents a single API endpoint or operation with protocol metadata.
type EndpointSummary struct {
	SpanName     string  `json:"spanName"`
	Rate         float64 `json:"rate"`
	ErrorRate    float64 `json:"errorRate"`
	P50Duration  float64 `json:"p50Duration"`
	P95Duration  float64 `json:"p95Duration"`
	P99Duration  float64 `json:"p99Duration"`
	DurationUnit string  `json:"durationUnit"`

	// HTTP-specific
	HTTPMethod string `json:"httpMethod,omitempty"`
	HTTPRoute  string `json:"httpRoute,omitempty"`

	// gRPC-specific
	RPCService string `json:"rpcService,omitempty"`
	RPCMethod  string `json:"rpcMethod,omitempty"`

	// Database-specific
	DBSystem string `json:"dbSystem,omitempty"`

	// Messaging-specific (Consumer/Producer)
	MessagingKind string `json:"messagingKind,omitempty"`
}

// EndpointGroups is the grouped endpoint response for the Operations tab.
type EndpointGroups struct {
	HTTP         []EndpointSummary `json:"http"`
	GRPC         []EndpointSummary `json:"grpc"`
	Database     []EndpointSummary `json:"database"`
	Messaging    []EndpointSummary `json:"messaging"`
	Internal     []EndpointSummary `json:"internal"`
	Client       []EndpointSummary `json:"client"`
	DurationUnit string            `json:"durationUnit"`
}

// ---------------------------------------------------------------------------
// Runtime metrics — JVM, Node.js, DB pools, Kafka
// ---------------------------------------------------------------------------

// RuntimeResponse is the top-level response for the Runtime tab.
type RuntimeResponse struct {
	Container *ContainerRuntime `json:"container,omitempty"`
	JVM       *JVMRuntime       `json:"jvm,omitempty"`
	NodeJS    *NodeJSRuntime    `json:"nodejs,omitempty"`
	Go        *GoRuntime        `json:"go,omitempty"`
	DBPool    *DBPoolRuntime    `json:"dbPool,omitempty"`
	Kafka     *KafkaRuntime     `json:"kafka,omitempty"`
	// Hint is set when ClickStack mode cannot resolve jsonData.serviceAliases
	// for this inventory service (empty panels; operator must configure).
	Hint string `json:"hint,omitempty"`
}

// ContainerRuntime holds Kubernetes container resource metrics.
type ContainerRuntime struct {
	Status          DetectionStatus `json:"status"`
	CPUUsage        float64         `json:"cpuUsage"`       // cores, avg rate across pods
	CPURequests     float64         `json:"cpuRequests"`    // cores, from resource requests
	CPULimits       float64         `json:"cpuLimits"`      // cores, from resource limits
	CPUThrottled    float64         `json:"cpuThrottled"`   // seconds/sec of throttling
	MemoryUsage     float64         `json:"memoryUsage"`    // bytes, avg across pods
	MemoryRequests  float64         `json:"memoryRequests"` // bytes, from resource requests
	MemoryLimits    float64         `json:"memoryLimits"`   // bytes, from resource limits
	Restarts        float64         `json:"restarts"`       // total restarts across pods (24h)
	PodCount        int             `json:"podCount"`
	DesiredReplicas int             `json:"desiredReplicas"`
}

// DetectionStatus indicates whether a metric category was found.
type DetectionStatus string

const (
	// StatusDetected means the metric category was found and has data.
	StatusDetected DetectionStatus = "detected"
	// StatusAbsent means the metric category was not found.
	StatusAbsent DetectionStatus = "absent"
	// StatusError means there was an error checking the metric category.
	StatusError DetectionStatus = "error"
)

// JVMRuntime holds JVM runtime metrics for a service.
type JVMRuntime struct {
	Status         DetectionStatus  `json:"status"`
	HeapUsed       float64          `json:"heapUsed"`               // bytes, avg across pods
	HeapMax        float64          `json:"heapMax"`                // bytes, max across pods
	HeapCommitted  float64          `json:"heapCommitted"`          // bytes, avg across pods
	NonHeapUsed    float64          `json:"nonHeapUsed"`            // bytes, avg across pods
	GCPauseRate    float64          `json:"gcPauseRate"`            // pauses/sec, sum across pods
	GCPauseAvg     float64          `json:"gcPauseAvg"`             // seconds, avg pause duration
	GCOverhead     float64          `json:"gcOverhead"`             // 0-1, ratio of time in GC
	ThreadsLive    float64          `json:"threadsLive"`            // avg across pods
	ThreadsDaemon  float64          `json:"threadsDaemon"`          // avg across pods
	ThreadsPeak    float64          `json:"threadsPeak"`            // max across pods
	ThreadStates   map[string]int   `json:"threadStates,omitempty"` // state → count
	ClassesLoaded  float64          `json:"classesLoaded"`          // avg across pods
	CPUUtilization float64          `json:"cpuUtilization"`         // 0-1, recent CPU ratio
	CPUCount       int              `json:"cpuCount"`               // number of CPUs
	Uptime         float64          `json:"uptime"`                 // seconds, min across pods
	BufferUsed     float64          `json:"bufferUsed"`             // bytes, buffer pool usage
	BufferCapacity float64          `json:"bufferCapacity"`         // bytes, buffer pool capacity
	MemoryPools    []MemoryPool     `json:"memoryPools,omitempty"`
	GCTypes        []GCType         `json:"gcTypes,omitempty"`
	Versions       []RuntimeVersion `json:"versions,omitempty"`
	PodCount       int              `json:"podCount"`
}

// MemoryPool is a single JVM memory pool (e.g. G1 Eden, G1 Old, Metaspace).
type MemoryPool struct {
	Name string  `json:"name"`
	Area string  `json:"area"` // "heap" or "nonheap"
	Used float64 `json:"used"` // bytes
	Max  float64 `json:"max"`  // bytes (0 if unbounded)
}

// GCType is GC metrics broken down by collector type (e.g. G1 Young, G1 Old).
type GCType struct {
	Name     string  `json:"name"`
	Rate     float64 `json:"rate"`     // pauses/sec
	AvgPause float64 `json:"avgPause"` // seconds
	P99Pause float64 `json:"p99Pause"` // seconds (from histogram)
}

// RuntimeVersion describes a JVM or Node.js version in use.
type RuntimeVersion struct {
	Version string `json:"version"`
	Runtime string `json:"runtime,omitempty"`
	Count   int    `json:"count"` // number of pods
}

// NodeJSRuntime holds Node.js runtime metrics for a service.
type NodeJSRuntime struct {
	Status         DetectionStatus  `json:"status"`
	EventLoopP99   float64          `json:"eventLoopP99"`   // seconds, max across pods
	EventLoopP90   float64          `json:"eventLoopP90"`   // seconds, max across pods
	EventLoopP50   float64          `json:"eventLoopP50"`   // seconds, avg across pods
	EventLoopMean  float64          `json:"eventLoopMean"`  // seconds, avg across pods
	EventLoopUtil  float64          `json:"eventLoopUtil"`  // 0-1, utilization ratio
	HeapUsed       float64          `json:"heapUsed"`       // bytes, avg across pods
	HeapTotal      float64          `json:"heapTotal"`      // bytes, avg across pods
	ExternalMem    float64          `json:"externalMem"`    // bytes, avg across pods
	RSS            float64          `json:"rss"`            // bytes, avg across pods
	GCRate         float64          `json:"gcRate"`         // GC runs/sec, sum across pods
	ActiveHandles  float64          `json:"activeHandles"`  // avg across pods
	ActiveRequests float64          `json:"activeRequests"` // avg across pods
	CPUUsage       float64          `json:"cpuUsage"`       // CPU seconds/sec (rate)
	OpenFDs        float64          `json:"openFds"`        // avg across pods
	MaxFDs         float64          `json:"maxFds"`         // max FDs allowed
	Versions       []RuntimeVersion `json:"versions,omitempty"`
	PodCount       int              `json:"podCount"`
}

// DBPoolRuntime holds database connection pool metrics.
type DBPoolRuntime struct {
	Status DetectionStatus `json:"status"`
	Pools  []DBPool        `json:"pools"`
}

// DBPool is a single database connection pool.
type DBPool struct {
	Name        string  `json:"name"`
	Type        string  `json:"type"`        // "hikaricp" or "otel"
	Active      float64 `json:"active"`      // sum across pods
	Idle        float64 `json:"idle"`        // sum across pods
	Max         float64 `json:"max"`         // max across pods (pool config is same)
	Pending     float64 `json:"pending"`     // sum across pods — threads waiting
	TimeoutRate float64 `json:"timeoutRate"` // timeouts/sec
	Utilization float64 `json:"utilization"` // active/max as percentage
}

// KafkaRuntime holds Kafka client metrics.
type KafkaRuntime struct {
	Status DetectionStatus `json:"status"`
	Topics []KafkaTopic    `json:"topics"`
}

// KafkaTopic is lag/throughput for a single Kafka topic.
type KafkaTopic struct {
	Topic       string  `json:"topic"`
	MaxLag      float64 `json:"maxLag"`      // max lag across partitions
	Partitions  int     `json:"partitions"`  // number of partitions seen
	ConsumeRate float64 `json:"consumeRate"` // records/sec consumed
	ProduceRate float64 `json:"produceRate"` // records/sec produced (0 if N/A)
}

// GoRuntime holds Go runtime metrics for a service.
type GoRuntime struct {
	Status     DetectionStatus  `json:"status"`
	Goroutines float64          `json:"goroutines"` // avg across pods
	Threads    float64          `json:"threads"`    // OS threads, avg
	MemAlloc   float64          `json:"memAlloc"`   // bytes, heap allocation
	MemSys     float64          `json:"memSys"`     // bytes, total from OS
	GCRate     float64          `json:"gcRate"`     // GC runs/sec
	GCPauseAvg float64          `json:"gcPauseAvg"` // seconds, avg GC pause
	CPUUsage   float64          `json:"cpuUsage"`   // CPU seconds/sec (rate)
	OpenFDs    float64          `json:"openFds"`    // avg across pods
	MaxFDs     float64          `json:"maxFds"`     // max allowed
	Versions   []RuntimeVersion `json:"versions,omitempty"`
	PodCount   int              `json:"podCount"`
}
