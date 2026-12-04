package chquery

import (
	"errors"
	"strings"
	"testing"
	"time"
)

func testAnalyticsCfg() AnalyticsTableCfg {
	return AnalyticsTableCfg{
		Database:      "default",
		Table:         "events",
		MaxWindowDays: 90,
		PIIMode:       "hash",
	}
}

func TestTrendsSQL_RejectsUnknownEvent(t *testing.T) {
	now := time.Now().UTC()
	_, err := TrendsSQL(testAnalyticsCfg(), TrendsRequest{
		Series: []TrendSeriesSpec{{Event: "totally_unknown_event", Math: "total"}},
		From:   now.Add(-24 * time.Hour),
		To:     now,
	})
	if !errors.Is(err, ErrUnknownEvent) {
		t.Fatalf("expected ErrUnknownEvent, got %v", err)
	}
}

func TestTrendsSQL_ValidAndBreakdown(t *testing.T) {
	now := time.Now().UTC()
	sql, err := TrendsSQL(testAnalyticsCfg(), TrendsRequest{
		Series:    []TrendSeriesSpec{{Event: "page_viewed", Math: "unique_users"}},
		Interval:  "day",
		Breakdown: "path",
		Platform:  "web",
		From:      now.Add(-7 * 24 * time.Hour),
		To:        now,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !strings.Contains(sql, "uniqExact(distinct_id)") {
		t.Fatalf("expected uniqExact(distinct_id) in %s", sql)
	}
	if !strings.Contains(sql, "props['path']") {
		t.Fatalf("expected breakdown props['path'] in %s", sql)
	}
}

func TestFunnelSQL_StrictOrderAndWindowLimit(t *testing.T) {
	now := time.Now().UTC()
	sql, err := FunnelSQL(testAnalyticsCfg(), FunnelRequest{
		Steps: []FunnelStep{
			{Event: "user_signed_up"},
			{Event: "feature_used"},
			{Event: "payment_completed"},
		},
		FirstOccurrenceOnly: true,
		From:                now.Add(-14 * 24 * time.Hour),
		To:                  now,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !strings.Contains(sql, "windowFunnel(1209600, 'strict_order', 'strict_once')(toDateTime(ts),") {
		t.Fatalf("expected windowFunnel with toDateTime(ts) in %s", sql)
	}

	_, err = FunnelSQL(testAnalyticsCfg(), FunnelRequest{
		Steps: []FunnelStep{{Event: "user_signed_up"}, {Event: "feature_used"}},
		From:  now.Add(-100 * 24 * time.Hour),
		To:    now,
	})
	if !errors.Is(err, ErrInvalidAnalyticsParam) {
		t.Fatalf("expected ErrInvalidAnalyticsParam for >90d window, got %v", err)
	}
}

func TestRetentionAndPathsSQL(t *testing.T) {
	now := time.Now().UTC()
	retSQL, err := RetentionSQL(testAnalyticsCfg(), RetentionRequest{
		StartEvent:  "user_signed_up",
		ReturnEvent: "page_viewed",
		Period:      "week",
		CohortSize:  4,
		From:        now.Add(-30 * 24 * time.Hour),
		To:          now,
	})
	if err != nil {
		t.Fatalf("unexpected retention error: %v", err)
	}
	if !strings.Contains(retSQL, "retention(") || !strings.Contains(retSQL, "AS p4") {
		t.Fatalf("unexpected retention SQL: %s", retSQL)
	}
	if strings.Contains(retSQL, "minIf(") {
		t.Fatalf("retention SQL must not nest minIf aggregate inside retention(): %s", retSQL)
	}
	if !strings.Contains(retSQL, "INNER JOIN") || !strings.Contains(retSQL, "e.event = 'user_signed_up' AND toStartOfWeek(e.ts) = c.cohort") {
		t.Fatalf("expected cohort subquery join and startEvent anchor in retention SQL: %s", retSQL)
	}

	pathsSQL, err := PathsSQL(testAnalyticsCfg(), PathsRequest{
		StartEvent: "page_viewed",
		Depth:      4,
		MinUsers:   5,
		From:       now.Add(-7 * 24 * time.Hour),
		To:         now,
	})
	if err != nil {
		t.Fatalf("unexpected paths error: %v", err)
	}
	if !strings.Contains(pathsSQL, "HAVING users >= 5") {
		t.Fatalf("unexpected paths SQL: %s", pathsSQL)
	}
}

func TestEventSampleSQL_StripsPIIProps(t *testing.T) {
	now := time.Now().UTC()
	sql, err := EventSampleSQL(testAnalyticsCfg(), "page_viewed", now.Add(-time.Hour), now, "", "")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !strings.Contains(sql, "mapFilter") || !strings.Contains(sql, "'email'") {
		t.Fatalf("expected PII filter in %s", sql)
	}
}

func TestFunnelSQL_BreakdownAndPersonsEventFilter(t *testing.T) {
	now := time.Now().UTC()
	sql, err := FunnelSQL(testAnalyticsCfg(), FunnelRequest{
		Steps:     []FunnelStep{{Event: "user_signed_up"}, {Event: "feature_used"}},
		Breakdown: "plan",
		From:      now.Add(-24 * time.Hour),
		To:        now,
	})
	if err != nil {
		t.Fatalf("unexpected funnel breakdown error: %v", err)
	}
	if !strings.Contains(sql, "any(props['plan']) AS breakdown") || !strings.Contains(sql, "GROUP BY level, breakdown") {
		t.Fatalf("expected breakdown in funnel SQL: %s", sql)
	}

	pSQL, err := PersonsSearchSQL(testAnalyticsCfg(), "", "feature_used", now.Add(-24*time.Hour), now)
	if err != nil {
		t.Fatalf("unexpected persons search error: %v", err)
	}
	if !strings.Contains(pSQL, "event = 'feature_used'") {
		t.Fatalf("expected event filter in persons SQL: %s", pSQL)
	}
}
