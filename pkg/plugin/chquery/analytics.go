package chquery

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/nais/grafana-otel-plugin/pkg/plugin/queries"
)

var (
	analyticsIdentRe = regexp.MustCompile(`^[a-z][a-z0-9_.]{0,63}$`)

	// ErrInvalidAnalyticsParam indicates a malformed query parameter (maps to HTTP 400).
	ErrInvalidAnalyticsParam = errors.New("invalid analytics parameter")
	// ErrUnknownEvent indicates an unregistered event name (maps to HTTP 422).
	ErrUnknownEvent = errors.New("unknown event name")
)

// AnalyticsTableCfg identifies the ClickHouse events table and guardrails.
type AnalyticsTableCfg struct {
	Database      string
	Table         string
	MaxWindowDays int
	PIIMode       string // "hash" or "drop"
}

func (c AnalyticsTableCfg) qualifiedEventsTable() (string, error) {
	db := c.Database
	if db == "" {
		db = queries.CHDatabaseDefault
	}
	tbl := c.Table
	if tbl == "" {
		tbl = "events"
	}
	return queries.QualifiedTable(db, tbl)
}

func (c AnalyticsTableCfg) qualifiedPersonMapTable() (string, error) {
	db := c.Database
	if db == "" {
		db = queries.CHDatabaseDefault
	}
	return queries.QualifiedTable(db, "person_map")
}

// PropFilter constrains an event property value in WHERE clauses.
type PropFilter struct {
	Key   string `json:"key"`
	Op    string `json:"op"` // "=", "!=", "contains", "not_contains"
	Value string `json:"value"`
}

// ValidateAnalyticsIdent validates an event name or property key against ^[a-z][a-z0-9_.]{0,63}$.
func ValidateAnalyticsIdent(name string) error {
	if !analyticsIdentRe.MatchString(name) {
		return fmt.Errorf("%w: invalid identifier %q", ErrInvalidAnalyticsParam, name)
	}
	return nil
}

// ValidateRegisteredEvent checks syntax and membership in RegisteredEvents.
func ValidateRegisteredEvent(name string) error {
	if err := ValidateAnalyticsIdent(name); err != nil {
		return err
	}
	if !RegisteredEvents[name] {
		return fmt.Errorf("%w: %q", ErrUnknownEvent, name)
	}
	return nil
}

func validatePlatform(platform string) error {
	switch platform {
	case "", "web", "server":
		return nil
	default:
		return fmt.Errorf("%w: unsupported platform %q", ErrInvalidAnalyticsParam, platform)
	}
}

func validateWindow(from, to time.Time, maxDays int) error {
	if maxDays <= 0 {
		maxDays = 90
	}
	if !from.Before(to) {
		return fmt.Errorf("%w: from must be before to", ErrInvalidAnalyticsParam)
	}
	if to.Sub(from) > time.Duration(maxDays)*24*time.Hour {
		return fmt.Errorf("%w: time range exceeds maxWindowDays (%d)", ErrInvalidAnalyticsParam, maxDays)
	}
	return nil
}

func eventsBaseWhere(from, to time.Time, env, platform string, filters []PropFilter, piiMode string) ([]string, error) {
	if err := validatePlatform(platform); err != nil {
		return nil, err
	}
	fromMs, toMs := TimeBounds(from, to)
	conds := []string{
		fmt.Sprintf("ts >= fromUnixTimestamp64Milli(%d) AND ts <= fromUnixTimestamp64Milli(%d)", fromMs, toMs),
	}
	if env != "" {
		conds = append(conds, fmt.Sprintf("env = %s", queries.QuoteClickHouseString(env)))
	}
	if platform != "" {
		conds = append(conds, fmt.Sprintf("platform = %s", queries.QuoteClickHouseString(platform)))
	}
	for _, f := range filters {
		if err := ValidateAnalyticsIdent(f.Key); err != nil {
			return nil, err
		}
		if PIIDenylistProps[f.Key] && piiMode == "drop" {
			return nil, fmt.Errorf("%w: property %q is blocked by PII policy", ErrInvalidAnalyticsParam, f.Key)
		}
		propExpr := fmt.Sprintf("props[%s]", queries.QuoteClickHouseString(f.Key))
		val := queries.QuoteClickHouseString(f.Value)
		switch f.Op {
		case "=", "":
			conds = append(conds, fmt.Sprintf("%s = %s", propExpr, val))
		case "!=":
			conds = append(conds, fmt.Sprintf("%s != %s", propExpr, val))
		case "contains":
			conds = append(conds, fmt.Sprintf("positionCaseInsensitive(%s, %s) > 0", propExpr, val))
		case "not_contains":
			conds = append(conds, fmt.Sprintf("positionCaseInsensitive(%s, %s) = 0", propExpr, val))
		default:
			return nil, fmt.Errorf("%w: unsupported filter operator %q", ErrInvalidAnalyticsParam, f.Op)
		}
	}
	return conds, nil
}

func propSelectExpr(key, piiMode string) string {
	raw := fmt.Sprintf("props[%s]", queries.QuoteClickHouseString(key))
	if PIIDenylistProps[key] && piiMode != "drop" {
		return fmt.Sprintf("substring(hex(SHA256(%s)), 1, 16)", raw)
	}
	return raw
}

// TrendSeriesSpec defines one event series in a Trends query.
type TrendSeriesSpec struct {
	Event string `json:"event"`
	Math  string `json:"math"` // "total", "unique_users", "per_user"
}

// TrendsRequest describes a Trends query.
type TrendsRequest struct {
	Series          []TrendSeriesSpec `json:"series"`
	Interval        string            `json:"interval"` // "hour", "day", "week", "month"
	Breakdown       string            `json:"breakdown,omitempty"`
	Environment     string            `json:"environment,omitempty"`
	Platform        string            `json:"platform,omitempty"`
	Filters         []PropFilter      `json:"filters,omitempty"`
	ComparePrevious bool              `json:"comparePrevious,omitempty"`
	From            time.Time         `json:"-"`
	To              time.Time         `json:"-"`
}

func intervalExpr(interval string) (string, error) {
	switch interval {
	case "", "day":
		return "toStartOfDay(ts)", nil
	case "hour":
		return "toStartOfHour(ts)", nil
	case "week":
		return "toStartOfWeek(ts)", nil
	case "month":
		return "toStartOfMonth(ts)", nil
	default:
		return "", fmt.Errorf("%w: unsupported interval %q", ErrInvalidAnalyticsParam, interval)
	}
}

func mathAggExpr(mathMode string) (string, error) {
	switch mathMode {
	case "", "total":
		return "count()", nil
	case "unique_users":
		return "uniqExact(distinct_id)", nil
	case "per_user":
		return "count() / greatest(uniqExact(distinct_id), 1)", nil
	default:
		return "", fmt.Errorf("%w: unsupported math mode %q", ErrInvalidAnalyticsParam, mathMode)
	}
}

// TrendsSQL builds ClickHouse SQL for one or more trend series.
func TrendsSQL(cfg AnalyticsTableCfg, req TrendsRequest) (string, error) {
	if err := validateWindow(req.From, req.To, cfg.MaxWindowDays); err != nil {
		return "", err
	}
	if len(req.Series) == 0 || len(req.Series) > 8 {
		return "", fmt.Errorf("%w: series must contain 1 to 8 items", ErrInvalidAnalyticsParam)
	}
	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	bucket, err := intervalExpr(req.Interval)
	if err != nil {
		return "", err
	}
	if req.Breakdown != "" {
		if err := ValidateAnalyticsIdent(req.Breakdown); err != nil {
			return "", err
		}
		if PIIDenylistProps[req.Breakdown] && cfg.PIIMode == "drop" {
			return "", fmt.Errorf("%w: breakdown property %q is blocked by PII policy", ErrInvalidAnalyticsParam, req.Breakdown)
		}
	}

	baseConds, err := eventsBaseWhere(req.From, req.To, req.Environment, req.Platform, req.Filters, cfg.PIIMode)
	if err != nil {
		return "", err
	}

	parts := make([]string, 0, len(req.Series))
	for _, s := range req.Series {
		if err := ValidateRegisteredEvent(s.Event); err != nil {
			return "", err
		}
		agg, err := mathAggExpr(s.Math)
		if err != nil {
			return "", err
		}
		conds := append([]string{}, baseConds...)
		conds = append(conds, fmt.Sprintf("event = %s", queries.QuoteClickHouseString(s.Event)))
		where := strings.Join(conds, " AND ")

		if req.Breakdown != "" {
			bdExpr := propSelectExpr(req.Breakdown, cfg.PIIMode)
			parts = append(parts, fmt.Sprintf(
				"SELECT %s AS series, %s AS t, %s AS breakdown, %s AS v FROM %s WHERE %s GROUP BY t, breakdown",
				queries.QuoteClickHouseString(s.Event), bucket, bdExpr, agg, tbl, where,
			))
		} else {
			parts = append(parts, fmt.Sprintf(
				"SELECT %s AS series, %s AS t, '' AS breakdown, %s AS v FROM %s WHERE %s GROUP BY t",
				queries.QuoteClickHouseString(s.Event), bucket, agg, tbl, where,
			))
		}
	}

	sql := strings.Join(parts, " UNION ALL ") + " ORDER BY t ASC, v DESC LIMIT 5000"
	return sql, nil
}

// FunnelStep describes one step in a Funnel query.
type FunnelStep struct {
	Event   string       `json:"event"`
	Filters []PropFilter `json:"filters,omitempty"`
}

// FunnelRequest describes a Funnel query.
type FunnelRequest struct {
	Steps               []FunnelStep `json:"steps"`
	WindowSeconds       int64        `json:"windowSeconds"` // default 14d
	Breakdown           string       `json:"breakdown,omitempty"`
	FirstOccurrenceOnly bool         `json:"firstOccurrenceOnly"`
	Environment         string       `json:"environment,omitempty"`
	Platform            string       `json:"platform,omitempty"`
	Filters             []PropFilter `json:"filters,omitempty"`
	From                time.Time    `json:"-"`
	To                  time.Time    `json:"-"`
}

// FunnelSQL builds ClickHouse windowFunnel SQL for 2 to 6 ordered steps.
func FunnelSQL(cfg AnalyticsTableCfg, req FunnelRequest) (string, error) {
	if err := validateWindow(req.From, req.To, cfg.MaxWindowDays); err != nil {
		return "", err
	}
	if len(req.Steps) < 2 || len(req.Steps) > 6 {
		return "", fmt.Errorf("%w: funnel requires 2 to 6 steps", ErrInvalidAnalyticsParam)
	}
	winSec := req.WindowSeconds
	if winSec <= 0 {
		winSec = 14 * 24 * 3600
	}
	if maxSec := int64(max(cfg.MaxWindowDays, 90)) * 24 * 3600; winSec > maxSec {
		return "", fmt.Errorf("%w: conversion window exceeds maxWindowDays", ErrInvalidAnalyticsParam)
	}
	if req.Breakdown != "" {
		if err := ValidateAnalyticsIdent(req.Breakdown); err != nil {
			return "", err
		}
		if PIIDenylistProps[req.Breakdown] && cfg.PIIMode == "drop" {
			return "", fmt.Errorf("%w: breakdown property %q is blocked by PII policy", ErrInvalidAnalyticsParam, req.Breakdown)
		}
	}

	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	baseConds, err := eventsBaseWhere(req.From, req.To, req.Environment, req.Platform, req.Filters, cfg.PIIMode)
	if err != nil {
		return "", err
	}

	stepConds := make([]string, 0, len(req.Steps))
	stepEvents := make([]string, 0, len(req.Steps))
	for _, st := range req.Steps {
		if err := ValidateRegisteredEvent(st.Event); err != nil {
			return "", err
		}
		stepEvents = append(stepEvents, queries.QuoteClickHouseString(st.Event))
		parts := []string{fmt.Sprintf("event = %s", queries.QuoteClickHouseString(st.Event))}
		for _, f := range st.Filters {
			if err := ValidateAnalyticsIdent(f.Key); err != nil {
				return "", err
			}
			parts = append(parts, fmt.Sprintf("props[%s] = %s", queries.QuoteClickHouseString(f.Key), queries.QuoteClickHouseString(f.Value)))
		}
		stepConds = append(stepConds, strings.Join(parts, " AND "))
	}

	mode := "'strict_order'"
	if req.FirstOccurrenceOnly {
		mode = "'strict_order', 'strict_once'"
	}
	baseConds = append(baseConds, fmt.Sprintf("event IN (%s)", strings.Join(stepEvents, ", ")))
	where := strings.Join(baseConds, " AND ")

	if req.Breakdown != "" {
		bdExpr := propSelectExpr(req.Breakdown, cfg.PIIMode)
		return fmt.Sprintf(
			"SELECT level, count() AS users, breakdown FROM (SELECT distinct_id, any(%s) AS breakdown, windowFunnel(%d, %s)(toDateTime(ts), %s) AS level FROM %s WHERE %s GROUP BY distinct_id) GROUP BY level, breakdown ORDER BY level ASC, users DESC LIMIT 500",
			bdExpr, winSec, mode, strings.Join(stepConds, ", "), tbl, where,
		), nil
	}

	return fmt.Sprintf(
		"SELECT level, count() AS users FROM (SELECT distinct_id, windowFunnel(%d, %s)(toDateTime(ts), %s) AS level FROM %s WHERE %s GROUP BY distinct_id) GROUP BY level ORDER BY level ASC LIMIT 100",
		winSec, mode, strings.Join(stepConds, ", "), tbl, where,
	), nil
}

// RetentionRequest describes a cohort retention query.
type RetentionRequest struct {
	StartEvent  string       `json:"startEvent"`
	ReturnEvent string       `json:"returnEvent"`
	Period      string       `json:"period"`     // "day" or "week"
	CohortSize  int          `json:"cohortSize"` // 1..12
	Environment string       `json:"environment,omitempty"`
	Platform    string       `json:"platform,omitempty"`
	Filters     []PropFilter `json:"filters,omitempty"`
	From        time.Time    `json:"-"`
	To          time.Time    `json:"-"`
}

// RetentionSQL builds ClickHouse retention() SQL across 1 to 12 cohort periods.
func RetentionSQL(cfg AnalyticsTableCfg, req RetentionRequest) (string, error) {
	if err := validateWindow(req.From, req.To, cfg.MaxWindowDays); err != nil {
		return "", err
	}
	if err := ValidateRegisteredEvent(req.StartEvent); err != nil {
		return "", err
	}
	if err := ValidateRegisteredEvent(req.ReturnEvent); err != nil {
		return "", err
	}
	period := req.Period
	if period == "" {
		period = "week"
	}
	var truncFn, eTruncFn, diffUnit string
	switch period {
	case "day":
		truncFn, eTruncFn, diffUnit = "toStartOfDay(ts)", "toStartOfDay(e.ts)", "day"
	case "week":
		truncFn, eTruncFn, diffUnit = "toStartOfWeek(ts)", "toStartOfWeek(e.ts)", "week"
	default:
		return "", fmt.Errorf("%w: unsupported retention period %q", ErrInvalidAnalyticsParam, period)
	}
	size := req.CohortSize
	if size <= 0 {
		size = 6
	}
	if size > 12 {
		return "", fmt.Errorf("%w: cohortSize must be between 1 and 12", ErrInvalidAnalyticsParam)
	}

	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	baseConds, err := eventsBaseWhere(req.From, req.To, req.Environment, req.Platform, req.Filters, cfg.PIIMode)
	if err != nil {
		return "", err
	}
	startQ := queries.QuoteClickHouseString(req.StartEvent)
	retQ := queries.QuoteClickHouseString(req.ReturnEvent)

	cohortConds := append([]string{}, baseConds...)
	cohortConds = append(cohortConds, fmt.Sprintf("event = %s", startQ))
	cohortWhere := strings.Join(cohortConds, " AND ")

	eventConds := append([]string{}, baseConds...)
	eventConds = append(eventConds, fmt.Sprintf("e.event IN (%s, %s)", startQ, retQ))
	eventWhere := strings.Join(eventConds, " AND ")

	// Compute each user's cohort in a subquery before retention() so ClickHouse does not
	// see an aggregate alias (minIf(...) AS cohort) nested inside retention(...).
	retConds := []string{fmt.Sprintf("e.event = %s AND %s = c.cohort", startQ, eTruncFn)}
	countCols := make([]string, 0, size+1)
	countCols = append(countCols, "countIf(r[1] = 1) AS p0")
	for i := 1; i <= size; i++ {
		retConds = append(retConds, fmt.Sprintf("e.event = %s AND dateDiff(%s, c.cohort, %s) = %d", retQ, queries.QuoteClickHouseString(diffUnit), eTruncFn, i))
		countCols = append(countCols, fmt.Sprintf("countIf(r[%d] = 1) AS p%d", i+1, i))
	}

	return fmt.Sprintf(
		"SELECT cohort, count() AS cohort_size, %s FROM (SELECT e.distinct_id, c.cohort AS cohort, retention(%s) AS r FROM %s AS e INNER JOIN (SELECT distinct_id, min(%s) AS cohort FROM %s WHERE %s GROUP BY distinct_id) AS c ON e.distinct_id = c.distinct_id WHERE %s GROUP BY e.distinct_id, c.cohort) GROUP BY cohort ORDER BY cohort DESC LIMIT 100",
		strings.Join(countCols, ", "),
		strings.Join(retConds, ", "),
		tbl, truncFn, tbl, cohortWhere, eventWhere,
	), nil
}

// PathsRequest describes a user journey paths query.
type PathsRequest struct {
	StartEvent     string       `json:"startEvent,omitempty"`
	Depth          int          `json:"depth"`    // 3..6
	MinUsers       int          `json:"minUsers"` // default 10
	ExcludedEvents []string     `json:"excludedEvents,omitempty"`
	Environment    string       `json:"environment,omitempty"`
	Platform       string       `json:"platform,omitempty"`
	Filters        []PropFilter `json:"filters,omitempty"`
	From           time.Time    `json:"-"`
	To             time.Time    `json:"-"`
}

// PathsSQL builds ClickHouse SQL extracting ordered event sequences per user.
func PathsSQL(cfg AnalyticsTableCfg, req PathsRequest) (string, error) {
	if err := validateWindow(req.From, req.To, cfg.MaxWindowDays); err != nil {
		return "", err
	}
	if req.StartEvent != "" {
		if err := ValidateRegisteredEvent(req.StartEvent); err != nil {
			return "", err
		}
	}
	depth := req.Depth
	if depth == 0 {
		depth = 4
	}
	if depth < 3 || depth > 6 {
		return "", fmt.Errorf("%w: path depth must be between 3 and 6", ErrInvalidAnalyticsParam)
	}
	minUsers := req.MinUsers
	if minUsers <= 0 {
		minUsers = 10
	}

	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	baseConds, err := eventsBaseWhere(req.From, req.To, req.Environment, req.Platform, req.Filters, cfg.PIIMode)
	if err != nil {
		return "", err
	}
	if len(req.ExcludedEvents) > 0 {
		ex := make([]string, 0, len(req.ExcludedEvents))
		for _, ev := range req.ExcludedEvents {
			if err := ValidateAnalyticsIdent(ev); err != nil {
				return "", err
			}
			ex = append(ex, queries.QuoteClickHouseString(ev))
		}
		baseConds = append(baseConds, fmt.Sprintf("event NOT IN (%s)", strings.Join(ex, ", ")))
	}
	where := strings.Join(baseConds, " AND ")

	startFilter := ""
	if req.StartEvent != "" {
		startFilter = fmt.Sprintf(" HAVING path[1] = %s", queries.QuoteClickHouseString(req.StartEvent))
	}

	return fmt.Sprintf(
		"SELECT arrayStringConcat(arraySlice(path, 1, %d), ' -> ') AS path_str, count() AS users FROM (SELECT distinct_id, arrayMap(x -> x.2, arraySort(x -> x.1, groupArray((ts, event)))) AS path FROM %s WHERE %s GROUP BY distinct_id%s) GROUP BY path_str HAVING users >= %d ORDER BY users DESC LIMIT 100",
		depth, tbl, where, startFilter, minUsers,
	), nil
}

// EventsListSQL lists observed event names with 24h/7d counts, unique users, and last seen.
func EventsListSQL(cfg AnalyticsTableCfg, env, platform string) (string, error) {
	if err := validatePlatform(platform); err != nil {
		return "", err
	}
	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	conds := []string{"ts >= now() - INTERVAL 7 DAY"}
	if env != "" {
		conds = append(conds, fmt.Sprintf("env = %s", queries.QuoteClickHouseString(env)))
	}
	if platform != "" {
		conds = append(conds, fmt.Sprintf("platform = %s", queries.QuoteClickHouseString(platform)))
	}
	return fmt.Sprintf(
		"SELECT event, countIf(ts >= now() - INTERVAL 1 DAY) AS count_24h, count() AS count_7d, uniqExact(distinct_id) AS unique_users, max(ts) AS last_seen FROM %s WHERE %s GROUP BY event ORDER BY count_7d DESC LIMIT 500",
		tbl, strings.Join(conds, " AND "),
	), nil
}

// EventSampleSQL returns the latest 50 rows for an event, masking or dropping PII props.
func EventSampleSQL(cfg AnalyticsTableCfg, eventName string, from, to time.Time, env, platform string) (string, error) {
	if err := ValidateRegisteredEvent(eventName); err != nil {
		return "", err
	}
	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	conds, err := eventsBaseWhere(from, to, env, platform, nil, cfg.PIIMode)
	if err != nil {
		return "", err
	}
	conds = append(conds, fmt.Sprintf("event = %s", queries.QuoteClickHouseString(eventName)))

	piiKeys := make([]string, 0, len(PIIDenylistProps))
	for k := range PIIDenylistProps {
		piiKeys = append(piiKeys, queries.QuoteClickHouseString(k))
	}
	propsExpr := fmt.Sprintf("mapFilter((k, v) -> k NOT IN (%s), props)", strings.Join(piiKeys, ", "))

	return fmt.Sprintf(
		"SELECT ts, event, distinct_id, anon_id, session_id, platform, env, %s AS props FROM %s WHERE %s ORDER BY ts DESC LIMIT 50",
		propsExpr, tbl, strings.Join(conds, " AND "),
	), nil
}

// EventPropsSQL returns top property keys and sample values for an event.
func EventPropsSQL(cfg AnalyticsTableCfg, eventName string, from, to time.Time) (string, error) {
	if err := ValidateRegisteredEvent(eventName); err != nil {
		return "", err
	}
	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	conds, err := eventsBaseWhere(from, to, "", "", nil, cfg.PIIMode)
	if err != nil {
		return "", err
	}
	conds = append(conds, fmt.Sprintf("event = %s", queries.QuoteClickHouseString(eventName)))
	piiKeys := make([]string, 0, len(PIIDenylistProps))
	for k := range PIIDenylistProps {
		piiKeys = append(piiKeys, queries.QuoteClickHouseString(k))
	}
	return fmt.Sprintf(
		"SELECT k AS prop_key, count() AS occurrences, arraySlice(groupUniqArray(10)(v), 1, 5) AS top_values FROM %s ARRAY JOIN mapKeys(props) AS k, mapValues(props) AS v WHERE %s AND k NOT IN (%s) GROUP BY prop_key ORDER BY occurrences DESC LIMIT 100",
		tbl, strings.Join(conds, " AND "), strings.Join(piiKeys, ", "),
	), nil
}

// PersonsSearchSQL searches persons by distinct_id or anon_id, optionally filtered by event.
func PersonsSearchSQL(cfg AnalyticsTableCfg, query, eventName string, from, to time.Time) (string, error) {
	if eventName != "" {
		if err := ValidateRegisteredEvent(eventName); err != nil {
			return "", err
		}
	}
	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	conds, err := eventsBaseWhere(from, to, "", "", nil, cfg.PIIMode)
	if err != nil {
		return "", err
	}
	if eventName != "" {
		conds = append(conds, fmt.Sprintf("event = %s", queries.QuoteClickHouseString(eventName)))
	}
	if qStr := strings.TrimSpace(query); qStr != "" {
		pat := queries.QuoteClickHouseString(qStr)
		conds = append(conds, fmt.Sprintf("(positionCaseInsensitive(distinct_id, %s) > 0 OR positionCaseInsensitive(anon_id, %s) > 0)", pat, pat))
	}
	return fmt.Sprintf(
		"SELECT distinct_id, min(ts) AS first_seen, max(ts) AS last_seen, count() AS event_count, any(session_id) AS last_session_id FROM %s WHERE %s GROUP BY distinct_id ORDER BY last_seen DESC LIMIT 100",
		tbl, strings.Join(conds, " AND "),
	), nil
}

// PersonDetailSQL fetches the last 200 events for a person, resolving anon_id via person_map.
func PersonDetailSQL(cfg AnalyticsTableCfg, personID string, from, to time.Time) (string, error) {
	if strings.TrimSpace(personID) == "" || len(personID) > 256 {
		return "", fmt.Errorf("%w: invalid person id", ErrInvalidAnalyticsParam)
	}
	tbl, err := cfg.qualifiedEventsTable()
	if err != nil {
		return "", err
	}
	pmTbl, err := cfg.qualifiedPersonMapTable()
	if err != nil {
		return "", err
	}
	fromMs, toMs := TimeBounds(from, to)
	pid := queries.QuoteClickHouseString(personID)
	return fmt.Sprintf(
		"SELECT e.ts, e.event, coalesce(nullIf(pm.user_id, ''), e.distinct_id) AS resolved_id, e.anon_id, e.session_id, e.platform, e.env FROM %s AS e LEFT JOIN %s AS pm ON e.anon_id = pm.anon_id WHERE e.ts >= fromUnixTimestamp64Milli(%d) AND e.ts <= fromUnixTimestamp64Milli(%d) AND (e.distinct_id = %s OR e.anon_id = %s OR pm.user_id = %s) ORDER BY e.ts DESC LIMIT 200",
		tbl, pmTbl, fromMs, toMs, pid, pid, pid,
	), nil
}
