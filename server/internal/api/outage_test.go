package api

import (
	"errors"
	"testing"
	"time"

	"github.com/calzonswe/hourwise/server/internal/tibber"
)

// Tibber (homes and data) goes down after the 5-minute homes cache expired:
// the last good home list is used and the saved month is served.
func TestOutageAfterHomesCacheExpiredServesSavedMonth(t *testing.T) {
	ft, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC) // November not settled yet
	d, _ = withStore(t, d, true)
	r := NewRouter(d)
	if rec := get(t, r, novPath); rec.Code != 200 {
		t.Fatalf("setup %d", rec.Code)
	}
	clk.t = clk.t.Add(2 * time.Hour) // homes and period cache expired
	ft.homesErr = errors.New("dial failed")
	ft.dataErr, ft.generate = errors.New("dial failed"), false

	var r1 srcResp
	rec := get(t, r, novPath)
	decode(t, rec.Body.String(), &r1)
	if rec.Code != 200 || r1.Source.Kind != "saved" || r1.Source.Reason != "tibber_unreachable" || len(r1.Consumption) == 0 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	var homes []tibber.Home
	rec = get(t, r, "/api/homes")
	decode(t, rec.Body.String(), &homes)
	if rec.Code != 200 || len(homes) != 1 || homes[0].ID != "h1" || homes[0].Address != "Storgatan 1, Stockholm" {
		t.Fatalf("homes %d %s", rec.Code, rec.Body.String())
	}
}

// A restart during an outage: no home list in memory, so it is derived from
// the saved folders.
func TestOutageAfterRestartUsesSavedFolders(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	d, st := withStore(t, d, true)
	get(t, NewRouter(d), novPath)

	ft2, _, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = st
	ft2.homesErr = errors.New("dial failed")
	ft2.dataErr, ft2.generate = errors.New("dial failed"), false
	r := NewRouter(d2)

	var homes []tibber.Home
	rec := get(t, r, "/api/homes")
	decode(t, rec.Body.String(), &homes)
	if rec.Code != 200 || len(homes) != 1 || homes[0].ID != "h1" || homes[0].Address != "" || homes[0].PriceArea != "" || homes[0].GridArea != "" {
		t.Fatalf("homes %d %s", rec.Code, rec.Body.String())
	}
	var p srcResp
	rec = get(t, r, novPath)
	decode(t, rec.Body.String(), &p)
	if rec.Code != 200 || p.Source.Kind != "saved" || len(p.Consumption) == 0 {
		t.Fatalf("period %d %s", rec.Code, rec.Body.String())
	}
	// The status still says the token could not be checked (null), not valid.
	if body := get(t, r, "/api/status").Body.String(); body != `{"tokenConfigured":true,"tokenValid":null,"version":"test"}` {
		t.Fatalf("status %s", body)
	}
}

// Token problems never fall back to saved homes: the setup screen must show.
func TestHomesTokenErrorsNeverFallBack(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code int
	}{{tibber.ErrUnauthorized, 401}, {tibber.ErrNoToken, 503}} {
		_, _, d, clk := completeSetup(t)
		clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
		d, _ = withStore(t, d, true)
		ft := d.Tibber.(*fakeTibber)
		r := NewRouter(d)
		get(t, r, novPath)
		clk.t = clk.t.Add(2 * time.Hour)
		ft.homesErr = tc.err
		for _, path := range []string{"/api/homes", novPath} {
			if rec := get(t, r, path); rec.Code != tc.code {
				t.Fatalf("%v %s: %d %s", tc.err, path, rec.Code, rec.Body.String())
			}
		}
	}
}

// With storage off there is no fallback home list.
func TestHomesNoFallbackWhenStorageOff(t *testing.T) {
	ft, _, d, clk := completeSetup(t)
	d, _ = withStore(t, d, false)
	r := NewRouter(d)
	get(t, r, "/api/homes")
	clk.t = clk.t.Add(10 * time.Minute)
	ft.homesErr = errors.New("dial failed")
	if rec := get(t, r, "/api/homes"); rec.Code != 502 {
		t.Fatalf("%d", rec.Code)
	}
}
