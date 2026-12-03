package plugin

import (
	"bytes"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestIsUnknownTableError(t *testing.T) {
	if !isUnknownTableError(errors.New("code: 60, message: Unknown table expression identifier 'default.events' (UNKNOWN_TABLE)")) {
		t.Fatal("expected isUnknownTableError to match ClickHouse UNKNOWN_TABLE")
	}
	if isUnknownTableError(errors.New("connection refused")) {
		t.Fatal("did not expect connection refused to match UNKNOWN_TABLE")
	}
}

func TestAnalyticsTrends_RejectsUnknownEventWith422(t *testing.T) {
	app := &App{respCache: newResponseCache()}
	mux := http.NewServeMux()
	app.registerRoutes(mux)

	body := []byte(`{"series":[{"event":"nonexistent_event","math":"total"}]}`)
	req := httptest.NewRequest(http.MethodPost, "/analytics/trends", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 for unknown event, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestAnalyticsFunnel_RejectsTooFewStepsWith400(t *testing.T) {
	app := &App{respCache: newResponseCache()}
	mux := http.NewServeMux()
	app.registerRoutes(mux)

	body := []byte(`{"steps":[{"event":"page_viewed"}]}`)
	req := httptest.NewRequest(http.MethodPost, "/analytics/funnel", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for <2 funnel steps, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestAnalyticsEvents_Returns503WithoutClickHouse(t *testing.T) {
	app := &App{respCache: newResponseCache()}
	mux := http.NewServeMux()
	app.registerRoutes(mux)

	req := httptest.NewRequest(http.MethodGet, "/analytics/events", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when ClickHouse is not configured, got %d: %s", rec.Code, rec.Body.String())
	}
}
