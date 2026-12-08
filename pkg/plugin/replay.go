package plugin

import (
	"context"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"

	"github.com/nais/grafana-otel-plugin/pkg/plugin/queries"
)

const (
	maxReplayListSessions = 50

	replayMinWindow     = 30 * time.Second
	replayDefaultWindow = 5 * time.Minute
	replayMaxWindow     = 10 * time.Minute

	replaySnapshotSearch = 5 * time.Minute
	// replaySnapshotLookback keeps the Meta event that precedes a FullSnapshot.
	replaySnapshotLookback = 15 * time.Second

	// replayWindowByteBudget keeps one window under the datasource response cap.
	// A 5,000-row session measured 216 MiB, so row counts do not bound bytes.
	replayWindowByteBudget = 40 << 20

	// replayMaxResponseBytes leaves room for JSON escaping around the raw Body
	// bytes budgeted by replayWindowByteBudget.
	replayMaxResponseBytes = 64 << 20

	// replayWindowMaxRows matches queries.MaxClickHouseLimit.
	replayWindowMaxRows = 10000
)

// SessionRecordingSummary is one session that has HyperDX replay rows.
type SessionRecordingSummary struct {
	SessionID   string `json:"sessionId"`
	FirstSeenMs int64  `json:"firstSeenMs"`
	LastSeenMs  int64  `json:"lastSeenMs"`
	RowCount    int64  `json:"rowCount"`
	EventCount  int64  `json:"eventCount"`
}

// SessionRecordingsResponse is GET .../frontend/sessions/recordings.
type SessionRecordingsResponse struct {
	Sessions    []SessionRecordingSummary `json:"sessions"`
	Truncated   bool                      `json:"truncated,omitempty"`
	Unavailable bool                      `json:"unavailable,omitempty"`
	Error       string                    `json:"error,omitempty"`
}

// SessionReplayProbeResponse mirrors the frontend ReplayProbeResult contract.
// HyperDX has no snapshot/recording Faro modes — recordings are always "recording".
type SessionReplayProbeResponse struct {
	HasChunks   bool   `json:"hasChunks"`
	Mode        string `json:"mode"` // "recording" | "" when absent
	ChunkCount  int64  `json:"chunkCount"`
	EventCount  int64  `json:"eventCount,omitempty"`
	FirstMs     int64  `json:"firstMs,omitempty"`
	Unavailable bool   `json:"unavailable,omitempty"`
	Error       string `json:"error,omitempty"`
}

// SessionReplayResponse is the reassembled rrweb event stream for the player.
type SessionReplayResponse struct {
	Events       []any        `json:"events"`
	Mode         string       `json:"mode"`
	ChunkCount   int          `json:"chunkCount"`
	EventCount   int          `json:"eventCount"`
	Drops        []ReplayDrop `json:"drops,omitempty"`
	Unavailable  bool         `json:"unavailable,omitempty"`
	Error        string       `json:"error,omitempty"`
	WindowFromMs int64        `json:"windowFromMs"`
	WindowToMs   int64        `json:"windowToMs"`
	SnapshotMs   int64        `json:"snapshotMs,omitempty"`
	NextAnchorMs int64        `json:"nextAnchorMs,omitempty"`
	HasMore      bool         `json:"hasMore,omitempty"`
}

// handleSessionRecordings lists sessions that have HyperDX recordings in range.
// GET /services/{namespace}/{service}/frontend/sessions/recordings
func (a *App) handleSessionRecordings(w http.ResponseWriter, req *http.Request) {
	if !requireGET(w, req) {
		return
	}
	ctx := a.requestContext(req)
	_, service := parseServiceRef(req)
	env := parseEnvironment(req)
	if !requireServiceParam(w, service) {
		return
	}
	from, to := parseTimeRange(req)
	if err := validateReplayTimeRange(from, to); err != nil {
		http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusBadRequest)
		return
	}

	ch := a.clickHouseClient(req)
	if ch == nil {
		writeJSON(w, SessionRecordingsResponse{Sessions: []SessionRecordingSummary{}, Unavailable: true})
		return
	}

	resp, err := a.querySessionRecordings(ctx, ch, service, env, from, to)
	if err != nil {
		log.DefaultLogger.Warn("Session recordings query failed", "error", err, "service", service)
		writeJSON(w, SessionRecordingsResponse{
			Sessions:    []SessionRecordingSummary{},
			Unavailable: true,
			Error:       "failed to query session recordings",
		})
		return
	}
	writeJSON(w, resp)
}

// handleSessionReplayProbe checks whether a session has recording rows.
// GET /services/{namespace}/{service}/frontend/sessions/{sessionId}/replay/probe
func (a *App) handleSessionReplayProbe(w http.ResponseWriter, req *http.Request) {
	if !requireGET(w, req) {
		return
	}
	ctx := a.requestContext(req)
	_, service := parseServiceRef(req)
	env := parseEnvironment(req)
	sessionID := sanitizeSessionID(req.PathValue("sessionId"))
	if !requireServiceParam(w, service) {
		return
	}
	if sessionID == "" {
		http.Error(w, `{"error":"missing or invalid sessionId"}`, http.StatusBadRequest)
		return
	}
	from, to := parseTimeRange(req)
	if err := validateReplayTimeRange(from, to); err != nil {
		http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusBadRequest)
		return
	}

	ch := a.clickHouseClient(req)
	if ch == nil {
		writeJSON(w, SessionReplayProbeResponse{Unavailable: true})
		return
	}

	resp, err := a.querySessionReplayProbe(ctx, ch, service, env, sessionID, from, to)
	if err != nil {
		log.DefaultLogger.Warn("Session replay probe failed", "error", err, "service", service, "sessionId", sessionID)
		writeJSON(w, SessionReplayProbeResponse{Unavailable: true, Error: "failed to probe session replay"})
		return
	}
	writeJSON(w, resp)
}

// handleSessionReplay fetches and reassembles rrweb events for a session.
// GET /services/{namespace}/{service}/frontend/sessions/{sessionId}/replay
func (a *App) handleSessionReplay(w http.ResponseWriter, req *http.Request) {
	if !requireGET(w, req) {
		return
	}
	ctx := a.requestContext(req)
	_, service := parseServiceRef(req)
	env := parseEnvironment(req)
	sessionID := sanitizeSessionID(req.PathValue("sessionId"))
	if !requireServiceParam(w, service) {
		return
	}
	if sessionID == "" {
		http.Error(w, `{"error":"missing or invalid sessionId"}`, http.StatusBadRequest)
		return
	}
	from, to := parseTimeRange(req)
	if err := validateReplayTimeRange(from, to); err != nil {
		http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusBadRequest)
		return
	}
	anchor := parseUnixParam(req, "anchorMs", from)
	minSnapshot := parseUnixParam(req, "minSnapshotMs", from)
	window := parseReplayWindow(req)

	ch := a.clickHouseClient(req)
	if ch == nil {
		writeJSON(w, SessionReplayResponse{Events: []any{}, Unavailable: true})
		return
	}

	resp, err := a.querySessionReplay(ctx, ch, service, env, sessionID, from, to, anchor, minSnapshot, window)
	if err != nil {
		log.DefaultLogger.Warn("Session replay fetch failed", "error", err, "service", service, "sessionId", sessionID)
		http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusBadRequest)
		return
	}
	writeJSON(w, resp)
}

func (a *App) clickHouseClient(req *http.Request) *queries.ClickHouseClient {
	if a == nil || a.chClient == nil {
		return nil
	}
	return a.chClient.WithServiceToken(a.resolveServiceToken(a.requestContext(req))).WithAuthHeaders(req.Header)
}

func validateReplayTimeRange(from, to time.Time) error {
	if !from.Before(to) {
		return fmt.Errorf("invalid time range: from must be before to")
	}
	return nil
}

func (a *App) querySessionRecordings(ctx context.Context, ch *queries.ClickHouseClient, service, env string, from, to time.Time) (SessionRecordingsResponse, error) {
	table, err := queries.QualifiedTable(queries.CHDatabaseDefault, queries.CHTableSessions)
	if err != nil {
		return SessionRecordingsResponse{}, err
	}
	where := buildReplayWhere(service, env, "")
	// Fetch one extra row to detect truncation.
	sql := fmt.Sprintf(`
SELECT
  ResourceAttributes['rum.sessionId'] AS session_id,
  toUnixTimestamp64Milli(min(Timestamp)) AS first_ms,
  toUnixTimestamp64Milli(max(Timestamp)) AS last_ms,
  count() AS row_count,
  uniqExact(LogAttributes['rr-web.event']) AS event_count
FROM %s
WHERE %s
  AND Timestamp >= fromUnixTimestamp64Milli(%d)
  AND Timestamp <= fromUnixTimestamp64Milli(%d)
  AND ResourceAttributes['rum.sessionId'] != ''
GROUP BY session_id
ORDER BY last_ms DESC
LIMIT %d`, table, where, from.UnixMilli(), to.UnixMilli(), maxReplayListSessions+1)

	res, err := ch.Query(ctx, sql, queries.ClickHouseQueryOptions{
		From:  from,
		To:    to,
		Limit: maxReplayListSessions + 1,
	})
	if err != nil {
		return SessionRecordingsResponse{}, err
	}

	out := SessionRecordingsResponse{Sessions: []SessionRecordingSummary{}}
	for _, row := range res.Maps() {
		sid := anyToString(row["session_id"])
		if sid == "" {
			continue
		}
		out.Sessions = append(out.Sessions, SessionRecordingSummary{
			SessionID:   sid,
			FirstSeenMs: parseReplayInt64(row["first_ms"]),
			LastSeenMs:  parseReplayInt64(row["last_ms"]),
			RowCount:    parseReplayInt64(row["row_count"]),
			EventCount:  parseReplayInt64(row["event_count"]),
		})
	}
	if len(out.Sessions) > maxReplayListSessions {
		out.Sessions = out.Sessions[:maxReplayListSessions]
		out.Truncated = true
	}
	return out, nil
}

func (a *App) querySessionReplayProbe(ctx context.Context, ch *queries.ClickHouseClient, service, env, sessionID string, from, to time.Time) (SessionReplayProbeResponse, error) {
	table, err := queries.QualifiedTable(queries.CHDatabaseDefault, queries.CHTableSessions)
	if err != nil {
		return SessionReplayProbeResponse{}, err
	}
	where := buildReplayWhere(service, env, sessionID)
	sql := fmt.Sprintf(`
SELECT
  count() AS row_count,
  uniqExact(LogAttributes['rr-web.event']) AS event_count,
  toUnixTimestamp64Milli(min(Timestamp)) AS first_ms
FROM %s
WHERE %s
  AND Timestamp >= fromUnixTimestamp64Milli(%d)
  AND Timestamp <= fromUnixTimestamp64Milli(%d)`, table, where, from.UnixMilli(), to.UnixMilli())

	res, err := ch.Query(ctx, sql, queries.ClickHouseQueryOptions{
		From:                 from,
		To:                   to,
		SkipLimitEnforcement: true, // aggregate returns one row
	})
	if err != nil {
		return SessionReplayProbeResponse{}, err
	}
	if res.RowCount() == 0 {
		return SessionReplayProbeResponse{HasChunks: false, Mode: ""}, nil
	}
	row := res.Maps()[0]
	rows := parseReplayInt64(row["row_count"])
	events := parseReplayInt64(row["event_count"])
	if rows <= 0 {
		return SessionReplayProbeResponse{HasChunks: false, Mode: ""}, nil
	}
	return SessionReplayProbeResponse{
		HasChunks:  true,
		Mode:       "recording",
		ChunkCount: rows,
		EventCount: events,
		FirstMs:    parseReplayInt64(row["first_ms"]),
	}, nil
}

func (a *App) querySessionReplay(ctx context.Context, ch *queries.ClickHouseClient, service, env, sessionID string, from, to, anchor, minSnapshot time.Time, window time.Duration) (SessionReplayResponse, error) {
	table, err := queries.QualifiedTable(queries.CHDatabaseDefault, queries.CHTableSessions)
	if err != nil {
		return SessionReplayResponse{}, err
	}
	where := buildReplayWhere(service, env, sessionID)

	start, snapshotMs, err := a.replayWindowStart(ctx, ch, table, where, from, to, anchor, minSnapshot)
	if err != nil {
		return SessionReplayResponse{}, err
	}
	start, end := replayWindowBounds(from, to, anchor, start, window)

	sizes, err := a.replayWindowSizes(ctx, ch, table, where, start, end)
	if err != nil {
		return SessionReplayResponse{}, err
	}
	cutoffMs, rowCount, hasMore := budgetReplayWindow(sizes, replayWindowByteBudget)
	nextAnchorMs := cutoffMs
	if rowCount == 0 {
		nextMs, more, err := a.replayNextRowMs(ctx, ch, table, where, end, to)
		if err != nil {
			return SessionReplayResponse{}, err
		}
		resp := SessionReplayResponse{
			Events:       []any{},
			Mode:         "recording",
			WindowFromMs: start.UnixMilli(),
			WindowToMs:   end.UnixMilli(),
			SnapshotMs:   snapshotMs,
			HasMore:      more,
		}
		if more {
			resp.NextAnchorMs = nextMs
		}
		return resp, nil
	}
	cutoff := time.UnixMilli(cutoffMs)

	rows, err := a.replayWindowRows(ctx, ch, table, where, start, cutoff, rowCount)
	if err != nil {
		return SessionReplayResponse{}, err
	}
	assembled, err := AssembleHyperDXReplay(rows)
	if err != nil {
		return SessionReplayResponse{}, err
	}
	if assembled.EventCount == 0 {
		if len(assembled.Drops) > 0 {
			return SessionReplayResponse{}, fmt.Errorf("recording data is malformed or incomplete (%d dropped events)", len(assembled.Drops))
		}
		return SessionReplayResponse{
			Events:       []any{},
			Mode:         "recording",
			WindowFromMs: start.UnixMilli(),
			WindowToMs:   end.UnixMilli(),
			SnapshotMs:   snapshotMs,
		}, nil
	}

	if !hasMore {
		nextMs, more, err := a.replayNextRowMs(ctx, ch, table, where, cutoff, to)
		if err != nil {
			return SessionReplayResponse{}, err
		}
		hasMore = more
		if more {
			nextAnchorMs = nextMs
		}
	}

	events := make([]any, len(assembled.Events))
	for i, raw := range assembled.Events {
		events[i] = raw
	}
	resp := SessionReplayResponse{
		Events:       events,
		Mode:         "recording",
		ChunkCount:   assembled.RowCount,
		EventCount:   assembled.EventCount,
		Drops:        assembled.Drops,
		WindowFromMs: start.UnixMilli(),
		WindowToMs:   cutoff.UnixMilli(),
		SnapshotMs:   snapshotMs,
		HasMore:      hasMore,
	}
	if hasMore {
		resp.NextAnchorMs = nextAnchorMs
	}
	return resp, nil
}

// replayNextRowMs returns the first row timestamp after the window so a later
// window jumps over sparse stretches instead of stepping through empty ones.
func (a *App) replayNextRowMs(ctx context.Context, ch *queries.ClickHouseClient, table, where string, after, to time.Time) (int64, bool, error) {
	if !after.Before(to) {
		return 0, false, nil
	}
	sql := fmt.Sprintf(`
SELECT toUnixTimestamp64Milli(Timestamp) AS next_ms
FROM %s
WHERE %s
  AND Timestamp > fromUnixTimestamp64Milli(%d)
  AND Timestamp <= fromUnixTimestamp64Milli(%d)
ORDER BY Timestamp ASC
LIMIT 1`, table, where, after.UnixMilli(), to.UnixMilli())

	res, err := ch.Query(ctx, sql, queries.ClickHouseQueryOptions{
		From:                 after,
		To:                   to,
		SkipLimitEnforcement: true,
		MaxResponseBytes:     1 << 20,
	})
	if err != nil {
		return 0, false, err
	}
	if res.RowCount() == 0 {
		return 0, false, nil
	}
	return parseReplayInt64(res.Maps()[0]["next_ms"]), true, nil
}

// replayWindowStart finds a FullSnapshot the player can render from. It
// prefers the newest snapshot before the anchor, but never one older than
// minSnapshot so window navigation advances; otherwise it looks ahead for the
// next snapshot.
func (a *App) replayWindowStart(ctx context.Context, ch *queries.ClickHouseClient, table, where string, from, to, anchor, minSnapshot time.Time) (time.Time, int64, error) {
	if anchor.Before(from) {
		anchor = from
	}
	if anchor.After(to) {
		anchor = to
	}
	if minSnapshot.Before(from) {
		minSnapshot = from
	}
	if !minSnapshot.After(anchor) {
		ts, err := a.findFullSnapshot(ctx, ch, table, where, minSnapshot, anchor, "DESC")
		if err != nil {
			return time.Time{}, 0, err
		}
		if ts > 0 {
			return snapshotWindowStart(from, ts), ts, nil
		}
	}
	if anchor.Before(to) {
		horizon := anchor.Add(replaySnapshotSearch)
		if horizon.After(to) {
			horizon = to
		}
		ts, err := a.findFullSnapshot(ctx, ch, table, where, anchor.Add(time.Millisecond), horizon, "ASC")
		if err != nil {
			return time.Time{}, 0, err
		}
		if ts > 0 {
			return snapshotWindowStart(from, ts), ts, nil
		}
	}
	return anchor, 0, nil
}

func (a *App) findFullSnapshot(ctx context.Context, ch *queries.ClickHouseClient, table, where string, lo, hi time.Time, order string) (int64, error) {
	if lo.After(hi) {
		return 0, nil
	}
	queryTo := hi
	if lo.Equal(hi) {
		queryTo = hi.Add(time.Millisecond)
	}
	sql := fmt.Sprintf(`
SELECT toUnixTimestamp64Milli(Timestamp) AS ts_ms
FROM %s
WHERE %s
  AND Timestamp >= fromUnixTimestamp64Milli(%d)
  AND Timestamp <= fromUnixTimestamp64Milli(%d)
  AND (LogAttributes['rr-web.chunk'] = '1' OR LogAttributes['rr-web.total-chunks'] = '1')
  AND simpleJSONExtractInt(Body, 'type') = 2
ORDER BY Timestamp %s
LIMIT 1`, table, where, lo.UnixMilli(), hi.UnixMilli(), order)

	res, err := ch.Query(ctx, sql, queries.ClickHouseQueryOptions{
		From:             lo,
		To:               queryTo,
		Limit:            1,
		MaxResponseBytes: 1 << 20,
	})
	if err != nil {
		return 0, err
	}
	if res.RowCount() == 0 {
		return 0, nil
	}
	return parseReplayInt64(res.Maps()[0]["ts_ms"]), nil
}

func snapshotWindowStart(from time.Time, snapshotMs int64) time.Time {
	start := time.UnixMilli(snapshotMs).Add(-replaySnapshotLookback)
	if start.Before(from) {
		start = from
	}
	return start
}

type replayWindowSize struct {
	TimestampMs int64
	Bytes       int64
}

func (a *App) replayWindowSizes(ctx context.Context, ch *queries.ClickHouseClient, table, where string, start, end time.Time) ([]replayWindowSize, error) {
	sql := fmt.Sprintf(`
SELECT toUnixTimestamp64Milli(Timestamp) AS ts_ms, length(Body) AS n
FROM %s
WHERE %s
  AND Timestamp >= fromUnixTimestamp64Milli(%d)
  AND Timestamp <= fromUnixTimestamp64Milli(%d)
ORDER BY
  Timestamp ASC,
  toUInt64OrZero(LogAttributes['rr-web.offset']) ASC,
  toUInt64OrZero(LogAttributes['rr-web.chunk']) ASC
LIMIT %d`, table, where, start.UnixMilli(), end.UnixMilli(), replayWindowMaxRows)

	res, err := ch.Query(ctx, sql, queries.ClickHouseQueryOptions{
		From:             start,
		To:               end,
		Limit:            replayWindowMaxRows,
		MaxResponseBytes: 8 << 20,
	})
	if err != nil {
		return nil, err
	}
	out := make([]replayWindowSize, 0, res.RowCount())
	for _, m := range res.Maps() {
		out = append(out, replayWindowSize{
			TimestampMs: parseReplayInt64(m["ts_ms"]),
			Bytes:       parseReplayInt64(m["n"]),
		})
	}
	return out, nil
}

// budgetReplayWindow picks the longest prefix that fits the byte budget and
// extends the cutoff to the end of its timestamp group so chunked events stay
// whole.
func budgetReplayWindow(rows []replayWindowSize, budget int64) (cutoffMs int64, rowCount int, hasMore bool) {
	if len(rows) == 0 {
		return 0, 0, false
	}
	var used int64
	cut := 0
	for i, row := range rows {
		if used+row.Bytes > budget && i > 0 {
			break
		}
		used += row.Bytes
		cut = i
	}
	for cut+1 < len(rows) && rows[cut+1].TimestampMs == rows[cut].TimestampMs {
		cut++
	}
	if cut+1 < len(rows) {
		hasMore = true
	}
	return rows[cut].TimestampMs, cut + 1, hasMore
}

func replayWindowBounds(from, to, anchor, start time.Time, window time.Duration) (time.Time, time.Time) {
	if window <= 0 {
		window = replayDefaultWindow
	}
	if start.Before(from) {
		start = from
	}
	if !start.Before(to) {
		start = to.Add(-window)
		if start.Before(from) {
			start = from
		}
	}
	endFrom := anchor
	if start.After(endFrom) {
		endFrom = start
	}
	end := endFrom.Add(window)
	if end.After(to) {
		end = to
	}
	return start, end
}

func parseReplayWindow(req *http.Request) time.Duration {
	raw := req.URL.Query().Get("windowMs")
	if raw == "" {
		return replayDefaultWindow
	}
	ms, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || ms <= 0 {
		return replayDefaultWindow
	}
	if ms < int64(replayMinWindow/time.Millisecond) {
		ms = int64(replayMinWindow / time.Millisecond)
	}
	if ms > int64(replayMaxWindow/time.Millisecond) {
		ms = int64(replayMaxWindow / time.Millisecond)
	}
	return time.Duration(ms) * time.Millisecond
}

func (a *App) replayWindowRows(ctx context.Context, ch *queries.ClickHouseClient, table, where string, start, cutoff time.Time, limit int) ([]ReplayChunkRow, error) {
	sql := fmt.Sprintf(`
SELECT
  toUnixTimestamp64Milli(Timestamp) AS ts_ms,
  Body AS body,
  LogAttributes['rr-web.event'] AS event_id,
  LogAttributes['rr-web.chunk'] AS chunk,
  LogAttributes['rr-web.total-chunks'] AS total_chunks,
  LogAttributes['rr-web.offset'] AS offset
FROM %s
WHERE %s
  AND Timestamp >= fromUnixTimestamp64Milli(%d)
  AND Timestamp <= fromUnixTimestamp64Milli(%d)
ORDER BY
  Timestamp ASC,
  toUInt64OrZero(LogAttributes['rr-web.offset']) ASC,
  toUInt64OrZero(LogAttributes['rr-web.chunk']) ASC
LIMIT %d`, table, where, start.UnixMilli(), cutoff.UnixMilli(), limit)

	res, err := ch.Query(ctx, sql, queries.ClickHouseQueryOptions{
		From:             start,
		To:               cutoff,
		Limit:            limit,
		MaxResponseBytes: replayMaxResponseBytes,
	})
	if err != nil {
		return nil, err
	}
	rows := make([]ReplayChunkRow, 0, res.RowCount())
	for _, m := range res.Maps() {
		rows = append(rows, ReplayChunkRow{
			Body:        anyToString(m["body"]),
			EventID:     parseReplayInt(m["event_id"]),
			Chunk:       parseReplayInt(m["chunk"]),
			TotalChunks: parseReplayInt(m["total_chunks"]),
			Offset:      parseReplayInt(m["offset"]),
			TimestampMs: parseReplayInt64(m["ts_ms"]),
		})
	}
	return rows, nil
}

// buildReplayWhere constructs a safe WHERE clause for hyperdx_sessions filters.
// sessionID empty → list/probe-all-sessions path (still requires service).
func buildReplayWhere(service, env, sessionID string) string {
	parts := []string{
		"ServiceName = " + queries.QuoteClickHouseString(service),
	}
	if sessionID != "" {
		parts = append(parts, "ResourceAttributes['rum.sessionId'] = "+queries.QuoteClickHouseString(sessionID))
	}
	if env != "" {
		// Verified: HyperDX browser SDK stores cluster in ResourceAttributes['cluster'].
		envs := strings.Split(env, ",")
		if len(envs) == 1 {
			parts = append(parts, "ResourceAttributes['cluster'] = "+queries.QuoteClickHouseString(envs[0]))
		} else {
			quoted := make([]string, 0, len(envs))
			for _, e := range envs {
				if e == "" {
					continue
				}
				quoted = append(quoted, queries.QuoteClickHouseString(e))
			}
			if len(quoted) > 0 {
				parts = append(parts, "ResourceAttributes['cluster'] IN ("+strings.Join(quoted, ", ")+")")
			}
		}
	}
	return strings.Join(parts, " AND ")
}
