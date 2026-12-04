package plugin

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/nais/grafana-otel-plugin/pkg/plugin/chquery"
	"github.com/nais/grafana-otel-plugin/pkg/plugin/queries"
)

const maxAnalyticsBodyBytes = 256 << 10 // 256 KiB

// AnalyticsMeta carries query execution telemetry.
type AnalyticsMeta struct {
	QueryMs     int64  `json:"query_ms"`
	RowsScanned int    `json:"rows_scanned"`
	SQL         string `json:"sql,omitempty"`
}

// AnalyticsResponse is the uniform tabular response shape for all /analytics/* endpoints.
type AnalyticsResponse struct {
	Columns     []string      `json:"columns"`
	Rows        [][]any       `json:"rows"`
	Meta        AnalyticsMeta `json:"meta"`
	Unavailable bool          `json:"unavailable,omitempty"`
	Error       string        `json:"error,omitempty"`
}

func (a *App) analyticsTableCfg() chquery.AnalyticsTableCfg {
	db, tbl, _, maxDays, piiMode := a.settings.AnalyticsSettings()
	return chquery.AnalyticsTableCfg{
		Database:      db,
		Table:         tbl,
		MaxWindowDays: maxDays,
		PIIMode:       piiMode,
	}
}

func (a *App) executeAnalyticsSQL(w http.ResponseWriter, req *http.Request, handlerKey, cacheInput, sql string, from, to time.Time, limit int) {
	ch := a.chForRequest(req)
	if ch == nil {
		writeAnalyticsError(w, http.StatusServiceUnavailable, "clickhouse datasource is not configured")
		return
	}

	orgID := req.Header.Get("X-Grafana-Org-Id")
	ck := cacheKey("analytics:"+handlerKey, orgID, roundedUnix(from), roundedUnix(to), cacheInput)

	if cached, ok := a.respCache.get(ck); ok {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Cache", "HIT")
		_, _ = w.Write(cached)
		return
	}

	payload, err := a.respCache.getOrCompute(ck, func() (any, error) {
		ctx, cancel := context.WithTimeout(a.requestContext(req), 30*time.Second)
		defer cancel()

		start := time.Now()
		res, qErr := ch.Query(ctx, sql, queries.ClickHouseQueryOptions{
			From:  from,
			To:    to,
			Limit: limit,
		})
		if qErr != nil {
			if isUnknownTableError(qErr) {
				db, tbl, _, _, _ := a.settings.AnalyticsSettings()
				return AnalyticsResponse{
					Columns:     []string{},
					Rows:        [][]any{},
					Meta:        AnalyticsMeta{QueryMs: time.Since(start).Milliseconds()},
					Unavailable: true,
					Error:       fmt.Sprintf("events table %s.%s not found in ClickHouse", db, tbl),
				}, nil
			}
			return nil, qErr
		}
		cols := res.Columns
		if cols == nil {
			cols = []string{}
		}
		rows := res.Rows
		if rows == nil {
			rows = [][]any{}
		}
		return AnalyticsResponse{
			Columns: cols,
			Rows:    rows,
			Meta: AnalyticsMeta{
				QueryMs:     time.Since(start).Milliseconds(),
				RowsScanned: len(rows),
				SQL:         res.RawSQL,
			},
		}, nil
	})
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			writeAnalyticsError(w, http.StatusGatewayTimeout, "clickhouse analytics query timed out")
			return
		}
		writeAnalyticsError(w, http.StatusInternalServerError, err.Error())
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Cache", "MISS")
	_, _ = w.Write(payload)
}

func isUnknownTableError(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "UNKNOWN_TABLE") || strings.Contains(msg, "code: 60")
}

func writeAnalyticsError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func handleAnalyticsBuildError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, chquery.ErrUnknownEvent):
		writeAnalyticsError(w, http.StatusUnprocessableEntity, err.Error())
	case errors.Is(err, chquery.ErrInvalidAnalyticsParam):
		writeAnalyticsError(w, http.StatusBadRequest, err.Error())
	default:
		writeAnalyticsError(w, http.StatusBadRequest, err.Error())
	}
}

func decodeAnalyticsBody(w http.ResponseWriter, req *http.Request, dst any) (string, bool) {
	if req.Method != http.MethodPost {
		writeAnalyticsError(w, http.StatusMethodNotAllowed, "method not allowed")
		return "", false
	}
	raw, err := io.ReadAll(io.LimitReader(req.Body, maxAnalyticsBodyBytes))
	if err != nil {
		writeAnalyticsError(w, http.StatusBadRequest, "failed to read request body")
		return "", false
	}
	if err := json.Unmarshal(raw, dst); err != nil {
		writeAnalyticsError(w, http.StatusBadRequest, "invalid JSON request body")
		return "", false
	}
	sum := sha256.Sum256(raw)
	return fmt.Sprintf("%x", sum[:8]), true
}

func (a *App) handleAnalyticsTrends(w http.ResponseWriter, req *http.Request) {
	var body chquery.TrendsRequest
	bodyHash, ok := decodeAnalyticsBody(w, req, &body)
	if !ok {
		return
	}
	from, to := parseTimeRange(req)
	body.From = from
	body.To = to

	sql, err := chquery.TrendsSQL(a.analyticsTableCfg(), body)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	a.executeAnalyticsSQL(w, req, "trends", bodyHash, sql, from, to, 5000)
}

func (a *App) handleAnalyticsFunnel(w http.ResponseWriter, req *http.Request) {
	var body chquery.FunnelRequest
	bodyHash, ok := decodeAnalyticsBody(w, req, &body)
	if !ok {
		return
	}
	from, to := parseTimeRange(req)
	body.From = from
	body.To = to

	sql, err := chquery.FunnelSQL(a.analyticsTableCfg(), body)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	a.executeAnalyticsSQL(w, req, "funnel", bodyHash, sql, from, to, 100)
}

func (a *App) handleAnalyticsRetention(w http.ResponseWriter, req *http.Request) {
	var body chquery.RetentionRequest
	bodyHash, ok := decodeAnalyticsBody(w, req, &body)
	if !ok {
		return
	}
	from, to := parseTimeRange(req)
	body.From = from
	body.To = to

	sql, err := chquery.RetentionSQL(a.analyticsTableCfg(), body)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	a.executeAnalyticsSQL(w, req, "retention", bodyHash, sql, from, to, 100)
}

func (a *App) handleAnalyticsPaths(w http.ResponseWriter, req *http.Request) {
	var body chquery.PathsRequest
	bodyHash, ok := decodeAnalyticsBody(w, req, &body)
	if !ok {
		return
	}
	from, to := parseTimeRange(req)
	body.From = from
	body.To = to

	sql, err := chquery.PathsSQL(a.analyticsTableCfg(), body)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	a.executeAnalyticsSQL(w, req, "paths", bodyHash, sql, from, to, 100)
}

func (a *App) handleAnalyticsEvents(w http.ResponseWriter, req *http.Request) {
	if !requireGET(w, req) {
		return
	}
	env := parseEnvironment(req)
	platform := strings.TrimSpace(req.URL.Query().Get("platform"))
	sql, err := chquery.EventsListSQL(a.analyticsTableCfg(), env, platform)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	now := time.Now()
	a.executeAnalyticsSQL(w, req, "events", env+"|"+platform, sql, now.Add(-7*24*time.Hour), now, 500)
}

func (a *App) handleAnalyticsEventSample(w http.ResponseWriter, req *http.Request) {
	if !requireGET(w, req) {
		return
	}
	name := req.PathValue("name")
	env := parseEnvironment(req)
	platform := strings.TrimSpace(req.URL.Query().Get("platform"))
	from, to := parseTimeRange(req)

	sql, err := chquery.EventSampleSQL(a.analyticsTableCfg(), name, from, to, env, platform)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	a.executeAnalyticsSQL(w, req, "event_sample", name+"|"+env+"|"+platform, sql, from, to, 50)
}

func (a *App) handleAnalyticsEventProps(w http.ResponseWriter, req *http.Request) {
	if !requireGET(w, req) {
		return
	}
	name := req.PathValue("name")
	from, to := parseTimeRange(req)

	sql, err := chquery.EventPropsSQL(a.analyticsTableCfg(), name, from, to)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	a.executeAnalyticsSQL(w, req, "event_props", name, sql, from, to, 100)
}

func (a *App) handleAnalyticsPersons(w http.ResponseWriter, req *http.Request) {
	if !requireGET(w, req) {
		return
	}
	q := strings.TrimSpace(req.URL.Query().Get("q"))
	eventName := strings.TrimSpace(req.URL.Query().Get("event"))
	from, to := parseTimeRange(req)

	sql, err := chquery.PersonsSearchSQL(a.analyticsTableCfg(), q, eventName, from, to)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	a.executeAnalyticsSQL(w, req, "persons", q+"|"+eventName, sql, from, to, 100)
}

func (a *App) handleAnalyticsPersonDetail(w http.ResponseWriter, req *http.Request) {
	if !requireGET(w, req) {
		return
	}
	id := req.PathValue("id")
	from, to := parseTimeRange(req)

	sql, err := chquery.PersonDetailSQL(a.analyticsTableCfg(), id, from, to)
	if err != nil {
		handleAnalyticsBuildError(w, err)
		return
	}
	a.executeAnalyticsSQL(w, req, "person_detail", id, sql, from, to, 200)
}
