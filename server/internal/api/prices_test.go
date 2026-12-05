package api

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/calzonswe/hourwise/server/internal/period"
	"github.com/calzonswe/hourwise/server/internal/tibber"
)

type pricesBody struct {
	Day        string `json:"day"`
	Resolution string `json:"resolution"`
	Prices     []struct {
		Start time.Time `json:"start"`
		Total float64   `json:"total"`
	} `json:"prices"`
}

func TestPricesQuarterHourDay(t *testing.T) {
	ft, _, d := setup(t)
	ft.generate = true
	rec := get(t, NewRouter(d), "/api/prices?home=h1&day=2026-11-20")
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	var b pricesBody
	decode(t, rec.Body.String(), &b)
	from := time.Date(2026, 11, 20, 0, 0, 0, 0, period.Stockholm)
	if b.Day != "2026-11-20" || b.Resolution != "PT15M" || len(b.Prices) != 96 || !b.Prices[0].Start.Equal(from) {
		t.Fatalf("body %+v", b)
	}
	if ft.lastPriceRes != tibber.QuarterHourly || ft.lastPriceCount != 96 || !ft.lastPriceFrom.Equal(from) {
		t.Fatalf("tibber asked res=%s count=%d from=%v", ft.lastPriceRes, ft.lastPriceCount, ft.lastPriceFrom)
	}
}

func TestPricesClockChangeDays(t *testing.T) {
	for day, want := range map[string]int{"2026-03-29": 92, "2026-10-25": 100} {
		ft, _, d := setup(t)
		ft.generate = true
		rec := get(t, NewRouter(d), "/api/prices?home=h1&day="+day)
		var b pricesBody
		decode(t, rec.Body.String(), &b)
		if rec.Code != 200 || len(b.Prices) != want || ft.lastPriceCount != want {
			t.Errorf("%s: code %d, %d prices, asked %d, want %d", day, rec.Code, len(b.Prices), ft.lastPriceCount, want)
		}
	}
}

func TestPricesBadRequests(t *testing.T) {
	ft, _, d := setup(t)
	ft.generate = true
	r := NewRouter(d)
	for _, q := range []string{
		"/api/prices?home=h1",
		"/api/prices?home=h1&day=2026-11-31",
		"/api/prices?home=h1&day=20261120",
		"/api/prices?home=h1&day=2026-12-05", // testNow is 2026-12-04
		"/api/prices?home=nope&day=2026-11-20",
	} {
		rec := get(t, r, q)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"error":"bad_request"`) {
			t.Errorf("%s: %d %s", q, rec.Code, rec.Body.String())
		}
	}
	if rec := get(t, r, "/api/prices?home=h1&day=2026-12-04"); rec.Code != 200 {
		t.Errorf("today: %d %s", rec.Code, rec.Body.String())
	}
}

func TestPricesCaching(t *testing.T) {
	ft, _, d, clk := setupClock(t)
	ft.generate = true
	r := NewRouter(d)
	get(t, r, "/api/prices?home=h1&day=2026-11-20")
	get(t, r, "/api/prices?home=h1&day=2026-11-20")
	clk.t = clk.t.Add(2 * time.Hour)
	get(t, r, "/api/prices?home=h1&day=2026-11-20")
	if ft.priceCalls != 1 {
		t.Fatalf("a past day is final: %d Tibber calls, want 1", ft.priceCalls)
	}
	get(t, r, "/api/prices?home=h1&day=2026-12-03")
	clk.t = clk.t.Add(2 * time.Hour)
	get(t, r, "/api/prices?home=h1&day=2026-12-03")
	if ft.priceCalls != 3 {
		t.Fatalf("yesterday is kept one hour: %d Tibber calls, want 3", ft.priceCalls)
	}
}

func TestPricesTibberErrors(t *testing.T) {
	ft, _, d := setup(t)
	log, hook := newTestLogger()
	d.Log = log
	ft.dataErr = errors.New("dial tcp: secret-detail")
	rec := get(t, NewRouter(d), "/api/prices?home=h1&day=2026-11-20")
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "tibber_unreachable") || strings.Contains(rec.Body.String(), "secret-detail") {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	found := false
	for _, e := range hook.AllEntries() {
		if strings.Contains(e.Message, "tibber request failed") {
			found = true
		}
	}
	if !found {
		t.Fatal("no log line for the failed request")
	}

	ft.dataErr = tibber.ErrUnauthorized
	rec = get(t, NewRouter(d), "/api/prices?home=h1&day=2026-11-21")
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), "token_rejected") {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}
