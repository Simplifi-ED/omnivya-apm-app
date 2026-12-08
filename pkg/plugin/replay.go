package plugin

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend/log"

	"github.com/nais/grafana-otel-plugin/pkg/plugin/queries"
)

const (
	// maxReplayQueryRows bounds how many hyperdx_sessions rows we pull for one
	// session fetch. FullSnapshots are large; 5k rows covers multi-hour sessions
	// in observed ClickStack data while keeping response size manageable.
	maxReplayQueryRows = 5000

	// maxReplayListSessions caps the recordings discovery list.
	maxReplayListSessions = 50

	// replayBatchSize bounds how many Body-heavy rows each ClickHouse query decodes
	// so large FullSnapshot payloads do not hit the datasource read deadline.
	replayBatchSize = 50

	// replayWorkers bounds concurrent batch queries against ClickHouse.
	replayWorkers = 6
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
	Unavailable bool   `json:"unavailable,omitempty"`
	Error       string `json:"error,omitempty"`
}

// SessionReplayResponse is the reassembled rrweb event stream for the player.
type SessionReplayResponse struct {
	Events      []any        `json:"events"`
	Mode        string       `json:"mode"`
	ChunkCount  int          `json:"chunkCount"`
	EventCount  int          `json:"eventCount"`
	Drops       []ReplayDrop `json:"drops,omitempty"`
	Truncated   bool         `json:"truncated,omitempty"`
	Unavailable bool         `json:"unavailable,omitempty"`
	Error       string       `json:"error,omitempty"`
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

	ch := a.clickHouseClient(req)
	if ch == nil {
		writeJSON(w, SessionReplayResponse{Events: []any{}, Unavailable: true})
		return
	}

	resp, err := a.querySessionReplay(ctx, ch, service, env, sessionID, from, to)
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
  uniqExact(LogAttributes['rr-web.event']) AS event_count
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
	}, nil
}

func (a *App) querySessionReplay(ctx context.Context, ch *queries.ClickHouseClient, service, env, sessionID string, from, to time.Time) (SessionReplayResponse, error) {
	table, err := queries.QualifiedTable(queries.CHDatabaseDefault, queries.CHTableSessions)
	if err != nil {
		return SessionReplayResponse{}, err
	}
	where := buildReplayWhere(service, env, sessionID)

	// Step 1: Fetch lightweight timestamp index without reading Body (columnar scan, fast).
	indexSQL := fmt.Sprintf(`
SELECT toUnixTimestamp64Milli(Timestamp) AS ts_ms
FROM %s
WHERE %s
  AND Timestamp >= fromUnixTimestamp64Milli(%d)
  AND Timestamp <= fromUnixTimestamp64Milli(%d)
ORDER BY Timestamp ASC
LIMIT %d`, table, where, from.UnixMilli(), to.UnixMilli(), maxReplayQueryRows)

	idxRes, err := ch.Query(ctx, indexSQL, queries.ClickHouseQueryOptions{
		From:  from,
		To:    to,
		Limit: maxReplayQueryRows,
	})
	if err != nil {
		return SessionReplayResponse{}, err
	}
	if idxRes.RowCount() == 0 {
		return SessionReplayResponse{Events: []any{}, Mode: "recording", ChunkCount: 0}, nil
	}

	tsList := make([]int64, 0, idxRes.RowCount())
	for _, m := range idxRes.Maps() {
		ts := parseReplayInt64(m["ts_ms"])
		if ts > 0 {
			tsList = append(tsList, ts)
		}
	}
	if len(tsList) == 0 {
		return SessionReplayResponse{Events: []any{}, Mode: "recording", ChunkCount: 0}, nil
	}

	// Step 2: Partition timestamps into slices and fetch Body in parallel (bounded pool),
	// stopping early once totalBodyBytes reaches maxAssembledReplayBytes.
	type tsSlice struct {
		start int64
		end   int64
		limit int
	}
	var slices []tsSlice
	i := 0
	for i < len(tsList) {
		sliceStart := tsList[i]
		endIdx := i + replayBatchSize - 1
		if endIdx >= len(tsList) {
			endIdx = len(tsList) - 1
		}
		sliceEnd := tsList[endIdx]
		for endIdx+1 < len(tsList) && tsList[endIdx+1] == sliceEnd {
			endIdx++
		}
		batchLimit := endIdx - i + 1
		if batchLimit < replayBatchSize {
			batchLimit = replayBatchSize
		}
		slices = append(slices, tsSlice{start: sliceStart, end: sliceEnd, limit: batchLimit})
		i = endIdx + 1
	}

	batchRows := make([][]ReplayChunkRow, len(slices))
	var firstErr error
	var errOnce sync.Once
	var totalBytes atomic.Int64
	var sizeTruncated atomic.Bool

	poolCtx, cancelPool := context.WithCancel(ctx)
	defer cancelPool()

	jobs := make(chan int, len(slices))
	for idx := range slices {
		jobs <- idx
	}
	close(jobs)

	workers := replayWorkers
	if len(slices) < workers {
		workers = len(slices)
	}
	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				if poolCtx.Err() != nil {
					return
				}
				if totalBytes.Load() >= maxAssembledReplayBytes {
					sizeTruncated.Store(true)
					return
				}
				s := slices[idx]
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
LIMIT %d`, table, where, s.start, s.end, s.limit)

				opts := queries.ClickHouseQueryOptions{
					From:             time.UnixMilli(s.start).Add(-time.Second),
					To:               time.UnixMilli(s.end).Add(time.Second),
					Limit:            s.limit,
					MaxResponseBytes: 64 << 20,
				}
				res, qErr := ch.Query(poolCtx, sql, opts)
				if qErr != nil && poolCtx.Err() == nil && isTransientReplayQueryErr(qErr) {
					select {
					case <-poolCtx.Done():
					case <-time.After(150 * time.Millisecond):
						res, qErr = ch.Query(poolCtx, sql, opts)
					}
				}
				if qErr != nil {
					errOnce.Do(func() {
						firstErr = qErr
						cancelPool()
					})
					return
				}
				chunk := make([]ReplayChunkRow, 0, res.RowCount())
				var batchBytes int64
				for _, m := range res.Maps() {
					body := anyToString(m["body"])
					batchBytes += int64(len(body))
					chunk = append(chunk, ReplayChunkRow{
						Body:        body,
						EventID:     parseReplayInt(m["event_id"]),
						Chunk:       parseReplayInt(m["chunk"]),
						TotalChunks: parseReplayInt(m["total_chunks"]),
						Offset:      parseReplayInt(m["offset"]),
						TimestampMs: parseReplayInt64(m["ts_ms"]),
					})
				}
				totalBytes.Add(batchBytes)
				batchRows[idx] = chunk
			}
		}()
	}
	wg.Wait()

	if firstErr != nil {
		return SessionReplayResponse{}, firstErr
	}

	rows := make([]ReplayChunkRow, 0, len(tsList))
	for _, b := range batchRows {
		rows = append(rows, b...)
	}

	truncated := len(rows) >= maxReplayQueryRows || sizeTruncated.Load()
	assembled, err := AssembleHyperDXReplay(rows)
	if err != nil {
		return SessionReplayResponse{}, err
	}
	assembled.Truncated = assembled.Truncated || truncated

	if assembled.EventCount == 0 {
		if len(assembled.Drops) > 0 {
			return SessionReplayResponse{}, fmt.Errorf("recording data is malformed or incomplete (%d dropped events)", len(assembled.Drops))
		}
		return SessionReplayResponse{Events: []any{}, Mode: "recording", ChunkCount: 0}, nil
	}

	events := make([]any, len(assembled.Events))
	for i, raw := range assembled.Events {
		events[i] = raw
	}
	return SessionReplayResponse{
		Events:     events,
		Mode:       "recording",
		ChunkCount: assembled.RowCount,
		EventCount: assembled.EventCount,
		Drops:      assembled.Drops,
		Truncated:  assembled.Truncated,
	}, nil
}

func isTransientReplayQueryErr(err error) bool {
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "unexpected eof") ||
		strings.Contains(msg, "context deadline exceeded") ||
		strings.Contains(msg, "connection reset")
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
