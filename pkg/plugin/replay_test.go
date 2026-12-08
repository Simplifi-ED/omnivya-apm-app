package plugin

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/nais/grafana-otel-plugin/pkg/plugin/queries"
)

func mockReplayCHServer(t *testing.T, handler func(rawSQL string) (columns []string, values [][]any, errMsg string)) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Queries []struct {
				RefID  string `json:"refId"`
				RawSQL string `json:"rawSql"`
			} `json:"queries"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.Queries) == 0 {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		q := req.Queries[0]
		cols, vals, errMsg := handler(q.RawSQL)
		type frame struct {
			Schema struct {
				Fields []map[string]any `json:"fields"`
			} `json:"schema"`
			Data struct {
				Values []any `json:"values"`
			} `json:"data"`
		}
		res := map[string]any{"error": errMsg, "frames": []frame{}}
		if errMsg == "" {
			var f frame
			for _, c := range cols {
				f.Schema.Fields = append(f.Schema.Fields, map[string]any{"name": c})
			}
			// Transpose rows → column vectors.
			colVals := make([]any, len(cols))
			for c := range cols {
				col := make([]any, len(vals))
				for r := range vals {
					if c < len(vals[r]) {
						col[r] = vals[r][c]
					}
				}
				colVals[c] = col
			}
			f.Data.Values = colVals
			res["frames"] = []frame{f}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"results": map[string]any{q.RefID: res}})
	}))
}

type replayHTTPApp struct {
	*App
	mux *http.ServeMux
}

func newReplayHTTPApp(t *testing.T, srv *httptest.Server) *replayHTTPApp {
	t.Helper()
	app := &App{
		grafanaURL: srv.URL,
		chClient:   queries.NewClickHouseClient(srv.URL, "tok", "clickhouse"),
		settings:   queries.PluginSettings{ClickHouseDataSource: queries.DataSourceRef{UID: "clickhouse"}},
	}
	mux := http.NewServeMux()
	app.registerRoutes(mux)
	return &replayHTTPApp{App: app, mux: mux}
}

func TestHandleSessionReplayProbe_UnavailableWithoutCH(t *testing.T) {
	app := &App{}
	mux := http.NewServeMux()
	app.registerRoutes(mux)
	req := httptest.NewRequest(http.MethodGet, "/services/_/storefront/frontend/sessions/abc123/replay/probe?from=1&to=2", nil)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayProbeResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if !resp.Unavailable {
		t.Fatalf("expected unavailable, got %+v", resp)
	}
}

func TestHandleSessionReplayProbe_HasChunks(t *testing.T) {
	srv := mockReplayCHServer(t, func(rawSQL string) ([]string, [][]any, string) {
		if !strings.Contains(rawSQL, "storefront") || !strings.Contains(rawSQL, "sess-1") {
			t.Fatalf("unexpected SQL: %s", rawSQL)
		}
		return []string{"row_count", "event_count", "first_ms"}, [][]any{{float64(12), float64(10), float64(1700000000000)}}, ""
	})
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, "/services/_/storefront/frontend/sessions/sess-1/replay/probe?from=1000&to=2000", nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayProbeResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if !resp.HasChunks || resp.Mode != "recording" || resp.ChunkCount != 12 {
		t.Fatalf("probe=%+v", resp)
	}
	if resp.FirstMs != 1700000000000 {
		t.Fatalf("probe bounds=%+v", resp)
	}
}

func TestHandleSessionReplay_ReassemblesChunks(t *testing.T) {
	const base = 1700000000000
	full := `{"type":2,"data":{"node":{"type":0,"childNodes":[]}},"timestamp":1700000001000}`
	mid := len(full) / 2
	srv := mockReplayCHServer(t, replaySQLHandler(0, []string{"ts_ms"}, [][]any{{float64(base)}}, nil, nil,
		[]string{"ts_ms", "n"}, [][]any{{float64(base), float64(64)}, {float64(base + 1000), float64(64)}},
		[]string{"ts_ms", "body", "event_id", "chunk", "total_chunks", "offset"}, [][]any{
			{float64(base), `{"type":4,"data":{"href":"https://example.test/"},"timestamp":1700000000000}`, "1", "1", "1", "1"},
			{float64(base + 1000), full[:mid], "2", "1", "2", "2"},
			{float64(base + 1000), full[mid:], "2", "2", "2", "3"},
		},
	))
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/services/_/storefront/frontend/sessions/sess-1/replay?from=%d&to=%d", base, base+3000), nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.EventCount != 2 || resp.Mode != "recording" {
		t.Fatalf("resp=%+v", resp)
	}
	if len(resp.Events) != 2 {
		t.Fatalf("events=%d", len(resp.Events))
	}
	if resp.WindowFromMs != base || resp.WindowToMs != base+1000 {
		t.Fatalf("window=[%d,%d] want [%d,%d]", resp.WindowFromMs, resp.WindowToMs, base, base+1000)
	}
}

func TestHandleSessionReplay_AnchorsOnSnapshot(t *testing.T) {
	const base = 1700000000000
	srv := mockReplayCHServer(t, replaySQLHandler(0, []string{"ts_ms"}, [][]any{{float64(base + 195000)}}, nil, nil,
		[]string{"ts_ms", "n"}, [][]any{{float64(base + 180000), float64(32)}, {float64(base + 239999), float64(32)}},
		[]string{"ts_ms", "body", "event_id", "chunk", "total_chunks", "offset"}, [][]any{
			{float64(base + 180000), `{"type":4,"data":{"href":"https://example.test/"},"timestamp":1700000180000}`, "1", "1", "1", "1"},
			{float64(base + 200000), `{"type":2,"data":{"node":{"type":0,"childNodes":[]}},"timestamp":1700000200000}`, "2", "1", "1", "2"},
			{float64(base + 239999), `{"type":3,"data":{},"timestamp":1700000239999}`, "3", "1", "1", "3"},
		},
	))
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/services/_/storefront/frontend/sessions/sess-1/replay?from=%d&to=%d&anchorMs=%d&windowMs=60000", base, base+300000, base+200000), nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.WindowFromMs != base+180000 {
		t.Fatalf("windowFromMs=%d want %d", resp.WindowFromMs, base+180000)
	}
	if resp.WindowToMs != base+239999 {
		t.Fatalf("windowToMs=%d want %d", resp.WindowToMs, base+239999)
	}
	if resp.HasMore {
		t.Fatalf("hasMore=true with no rows after the window")
	}
	if resp.EventCount != 3 {
		t.Fatalf("eventCount=%d want 3", resp.EventCount)
	}
}

func TestHandleSessionReplay_ReportsHasMore(t *testing.T) {
	const base = 1700000000000
	srv := mockReplayCHServer(t, replaySQLHandler(base+2000,
		[]string{"ts_ms"}, nil, nil, nil,
		[]string{"ts_ms", "n"}, [][]any{{float64(base + 1000), float64(32)}},
		[]string{"ts_ms", "body", "event_id", "chunk", "total_chunks", "offset"}, [][]any{
			{float64(base + 1000), `{"type":4,"data":{"href":"https://example.test/"},"timestamp":1700000001000}`, "1", "1", "1", "1"},
		},
	))
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/services/_/storefront/frontend/sessions/sess-1/replay?from=%d&to=%d&windowMs=60000", base, base+600000), nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if !resp.HasMore || resp.NextAnchorMs != base+2000 {
		t.Fatalf("hasMore=%v nextAnchor=%d want true/%d", resp.HasMore, resp.NextAnchorMs, base+2000)
	}
}

func TestHandleSessionReplay_NavigationUsesNewerSnapshot(t *testing.T) {
	const base = 1700000000000
	srv := mockReplayCHServer(t, replaySQLHandler(0,
		[]string{"ts_ms"}, [][]any{{float64(base + 200000)}}, nil, nil,
		[]string{"ts_ms", "n"}, [][]any{{float64(base + 185000), float64(32)}, {float64(base + 359000), float64(32)}},
		[]string{"ts_ms", "body", "event_id", "chunk", "total_chunks", "offset"}, [][]any{
			{float64(base + 185000), `{"type":4,"data":{},"timestamp":1700185000}`, "1", "1", "1", "1"},
			{float64(base + 200000), `{"type":2,"data":{},"timestamp":1700200000}`, "2", "1", "1", "2"},
			{float64(base + 359000), `{"type":3,"data":{},"timestamp":1700359000}`, "3", "1", "1", "3"},
		},
	))
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/services/_/storefront/frontend/sessions/sess-1/replay?from=%d&to=%d&anchorMs=%d&minSnapshotMs=%d&windowMs=60000", base, base+600000, base+300000, base+1000), nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.SnapshotMs != base+200000 {
		t.Fatalf("snapshotMs=%d want %d", resp.SnapshotMs, base+200000)
	}
	if resp.WindowFromMs != base+185000 || resp.WindowToMs != base+359000 {
		t.Fatalf("window=[%d,%d]", resp.WindowFromMs, resp.WindowToMs)
	}
}

func TestHandleSessionReplay_ForwardSnapshotFallback(t *testing.T) {
	const base = 1700000000000
	srv := mockReplayCHServer(t, replaySQLHandler(0,
		[]string{"ts_ms"}, nil,
		[]string{"ts_ms"}, [][]any{{float64(base + 400000)}},
		[]string{"ts_ms", "n"}, [][]any{{float64(base + 385000), float64(32)}, {float64(base + 444000), float64(32)}},
		[]string{"ts_ms", "body", "event_id", "chunk", "total_chunks", "offset"}, [][]any{
			{float64(base + 385000), `{"type":4,"data":{},"timestamp":1700385000}`, "1", "1", "1", "1"},
			{float64(base + 400000), `{"type":2,"data":{},"timestamp":1700400000}`, "2", "1", "1", "2"},
			{float64(base + 444000), `{"type":3,"data":{},"timestamp":1700444000}`, "3", "1", "1", "3"},
		},
	))
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/services/_/storefront/frontend/sessions/sess-1/replay?from=%d&to=%d&anchorMs=%d&minSnapshotMs=%d&windowMs=60000", base, base+600000, base+300000, base+350000), nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.SnapshotMs != base+400000 {
		t.Fatalf("snapshotMs=%d want %d", resp.SnapshotMs, base+400000)
	}
	if resp.WindowFromMs != base+385000 || resp.WindowToMs != base+444000 {
		t.Fatalf("window=[%d,%d]", resp.WindowFromMs, resp.WindowToMs)
	}
}

func TestHandleSessionReplay_EmptyWindowJumpsToNextRow(t *testing.T) {
	const base = 1700000000000
	const next = base + 180000
	srv := mockReplayCHServer(t, replaySQLHandler(next,
		[]string{"ts_ms"}, nil, nil, nil,
		[]string{"ts_ms", "n"}, nil,
		nil, nil,
	))
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/services/_/storefront/frontend/sessions/sess-1/replay?from=%d&to=%d&anchorMs=%d&windowMs=60000", base, base+600000, base), nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if len(resp.Events) != 0 || !resp.HasMore || resp.NextAnchorMs != next {
		t.Fatalf("events=%d hasMore=%v nextAnchor=%d want 0/true/%d", len(resp.Events), resp.HasMore, resp.NextAnchorMs, next)
	}
	if resp.WindowFromMs != base || resp.WindowToMs != base+60000 {
		t.Fatalf("window=[%d,%d] want [%d,%d]", resp.WindowFromMs, resp.WindowToMs, base, base+60000)
	}
}

func TestHandleSessionReplay_SingleRowWindow(t *testing.T) {
	const base = 1700000000000
	srv := mockReplayCHServer(t, replaySQLHandler(0,
		[]string{"ts_ms"}, nil, nil, nil,
		[]string{"ts_ms", "n"}, [][]any{{float64(base + 1000), float64(64)}},
		[]string{"ts_ms", "body", "event_id", "chunk", "total_chunks", "offset"}, [][]any{
			{float64(base + 1000), `{"type":4,"data":{"href":"https://example.test/"},"timestamp":1700000001000}`, "1", "1", "1", "1"},
		},
	))
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/services/_/storefront/frontend/sessions/sess-1/replay?from=%d&to=%d&anchorMs=%d&windowMs=60000", base, base+600000, base), nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.EventCount != 1 || resp.HasMore {
		t.Fatalf("eventCount=%d hasMore=%v want 1/false", resp.EventCount, resp.HasMore)
	}
	if resp.WindowFromMs != base || resp.WindowToMs != base+1000 {
		t.Fatalf("window=[%d,%d] want [%d,%d]", resp.WindowFromMs, resp.WindowToMs, base, base+1000)
	}
}

func TestHandleSessionReplay_ByteBudgetCapsWindow(t *testing.T) {
	const base = 1700000000000
	const bigRow = 30 << 20
	srv := mockReplayCHServer(t, replaySQLHandler(0,
		[]string{"ts_ms"}, nil, nil, nil,
		[]string{"ts_ms", "n"}, [][]any{
			{float64(base + 1000), float64(bigRow)},
			{float64(base + 2000), float64(bigRow)},
		},
		[]string{"ts_ms", "body", "event_id", "chunk", "total_chunks", "offset"}, [][]any{
			{float64(base + 1000), `{"type":4,"data":{"href":"https://example.test/"},"timestamp":1700000001000}`, "1", "1", "1", "1"},
		},
	))
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)

	req := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/services/_/storefront/frontend/sessions/sess-1/replay?from=%d&to=%d&anchorMs=%d&windowMs=60000", base, base+600000, base), nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionReplayResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if !resp.HasMore || resp.NextAnchorMs != base+1000 {
		t.Fatalf("hasMore=%v nextAnchor=%d want true/%d", resp.HasMore, resp.NextAnchorMs, base+1000)
	}
	if resp.NextAnchorMs <= resp.WindowFromMs {
		t.Fatalf("nextAnchor=%d does not advance past windowFrom=%d", resp.NextAnchorMs, resp.WindowFromMs)
	}
	if resp.WindowToMs != base+1000 || resp.EventCount != 1 {
		t.Fatalf("windowTo=%d eventCount=%d want %d/1", resp.WindowToMs, resp.EventCount, base+1000)
	}
}

func TestReplayWindowBounds(t *testing.T) {
	from := time.UnixMilli(100000)
	to := time.UnixMilli(400000)
	cases := []struct {
		name      string
		start     time.Time
		window    time.Duration
		wantStart int64
		wantEnd   int64
	}{
		{name: "clamps start below range", start: time.UnixMilli(0), window: time.Minute, wantStart: 100000, wantEnd: 160000},
		{name: "clamps end at range", start: time.UnixMilli(380000), window: time.Minute, wantStart: 380000, wantEnd: 400000},
		{name: "start at range end falls back", start: to, window: time.Minute, wantStart: 340000, wantEnd: 400000},
		{name: "zero window uses default", start: from, window: 0, wantStart: 100000, wantEnd: 400000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			start, end := replayWindowBounds(from, to, from, tc.start, tc.window)
			if start.UnixMilli() != tc.wantStart || end.UnixMilli() != tc.wantEnd {
				t.Fatalf("got [%d,%d] want [%d,%d]", start.UnixMilli(), end.UnixMilli(), tc.wantStart, tc.wantEnd)
			}
		})
	}
}

func TestBudgetReplayWindow(t *testing.T) {
	rows := []replayWindowSize{
		{TimestampMs: 1000, Bytes: 10},
		{TimestampMs: 2000, Bytes: 10},
		{TimestampMs: 2000, Bytes: 10},
		{TimestampMs: 3000, Bytes: 10},
	}

	cutoff, count, more := budgetReplayWindow(rows, 100)
	if cutoff != 3000 || count != 4 || more {
		t.Fatalf("all rows: cutoff=%d count=%d more=%v", cutoff, count, more)
	}

	cutoff, count, more = budgetReplayWindow(rows, 25)
	if cutoff != 2000 || count != 3 || !more {
		t.Fatalf("byte cutoff: cutoff=%d count=%d more=%v", cutoff, count, more)
	}

	cutoff, count, more = budgetReplayWindow(nil, 100)
	if cutoff != 0 || count != 0 || more {
		t.Fatalf("empty: cutoff=%d count=%d more=%v", cutoff, count, more)
	}
}

func replaySQLHandler(nextRowMs int64, snapshotCols []string, snapshotRows [][]any, forwardCols []string, forwardRows [][]any, sizeCols []string, sizeRows [][]any, bodyCols []string, bodyRows [][]any) func(string) ([]string, [][]any, string) {
	return func(rawSQL string) ([]string, [][]any, string) {
		switch {
		case strings.Contains(rawSQL, "simpleJSONExtractInt(Body, 'type') = 2"):
			if strings.Contains(rawSQL, "ORDER BY Timestamp ASC") {
				return forwardCols, forwardRows, ""
			}
			return snapshotCols, snapshotRows, ""
		case strings.Contains(rawSQL, "length(Body) AS n"):
			return sizeCols, sizeRows, ""
		case strings.Contains(rawSQL, "AS next_ms"):
			if nextRowMs == 0 {
				return []string{"next_ms"}, nil, ""
			}
			return []string{"next_ms"}, [][]any{{float64(nextRowMs)}}, ""
		case strings.Contains(rawSQL, "Body AS body"):
			return bodyCols, bodyRows, ""
		default:
			return nil, nil, "unexpected query"
		}
	}
}

func TestHandleSessionReplay_RejectsInvertedRange(t *testing.T) {
	app := &App{chClient: queries.NewClickHouseClient("http://example.invalid", "", "ch")}
	mux := http.NewServeMux()
	app.registerRoutes(mux)
	now := time.Now().Unix()
	req := httptest.NewRequest(http.MethodGet, "/services/_/svc/frontend/sessions/s1/replay?from="+itoa64(now)+"&to="+itoa64(now-60), nil)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status=%d want 400 body=%s", rr.Code, rr.Body.String())
	}
}

func TestHandleSessionRecordings_ListsSessions(t *testing.T) {
	srv := mockReplayCHServer(t, func(rawSQL string) ([]string, [][]any, string) {
		if !strings.Contains(rawSQL, "GROUP BY session_id") {
			t.Fatalf("expected list SQL, got %s", rawSQL)
		}
		return []string{"session_id", "first_ms", "last_ms", "row_count", "event_count"}, [][]any{
			{"sess-a", float64(1000), float64(2000), float64(5), float64(4)},
			{"sess-b", float64(1500), float64(2500), float64(3), float64(3)},
		}, ""
	})
	defer srv.Close()
	app := newReplayHTTPApp(t, srv)
	req := httptest.NewRequest(http.MethodGet, "/services/_/storefront/frontend/sessions/recordings?from=1&to=2", nil)
	rr := httptest.NewRecorder()
	app.mux.ServeHTTP(rr, req)
	if rr.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rr.Code, rr.Body.String())
	}
	var resp SessionRecordingsResponse
	if err := json.Unmarshal(rr.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if len(resp.Sessions) != 2 || resp.Sessions[0].SessionID != "sess-a" {
		t.Fatalf("sessions=%+v", resp.Sessions)
	}
}

func TestBuildReplayWhere_Escapes(t *testing.T) {
	got := buildReplayWhere("svc", "prod-k3s", "abc'def")
	if !strings.Contains(got, "ServiceName = 'svc'") {
		t.Fatalf("service: %s", got)
	}
	if !strings.Contains(got, "rum.sessionId'] = 'abc''def'") {
		t.Fatalf("session escape: %s", got)
	}
	if !strings.Contains(got, "cluster'] = 'prod-k3s'") {
		t.Fatalf("cluster: %s", got)
	}
}

func TestValidateReplayTimeRange(t *testing.T) {
	now := time.Now()
	if err := validateReplayTimeRange(now, now.Add(-time.Second)); err == nil {
		t.Fatal("expected inverted range error")
	}
	if err := validateReplayTimeRange(now.Add(-30*24*time.Hour), now); err != nil {
		t.Fatalf("expected wide range to be allowed by store retention, got %v", err)
	}
	if err := validateReplayTimeRange(now.Add(-72*time.Hour), now); err != nil {
		t.Fatal(err)
	}
}

func itoa64(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}
