package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/calzonswe/hourwise/server/internal/cache"
	"github.com/calzonswe/hourwise/server/internal/esett"
	"github.com/calzonswe/hourwise/server/internal/period"
	"github.com/calzonswe/hourwise/server/internal/series"
	"github.com/calzonswe/hourwise/server/internal/tibber"
	"github.com/gin-gonic/gin"
)

type fakeTibber struct {
	mu          sync.Mutex
	homes       []tibber.Home
	homesErr    error
	consumption []series.Consumption
	prices      []series.Price
	dataErr     error
	generate    bool // build complete hourly data for the requested range
	calls       int
	homesCalls  int
	dataCalls   int
	lastHome    string
	lastFrom    time.Time
	lastCount   int
	block       func() // called inside Consumption, before returning

	priceCalls     int
	lastPriceFrom  time.Time
	lastPriceCount int
	lastPriceRes   tibber.Resolution
}

func (f *fakeTibber) Homes(context.Context) ([]tibber.Home, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	f.homesCalls++
	return f.homes, f.homesErr
}

func (f *fakeTibber) Consumption(_ context.Context, id string, from time.Time, count int, _ tibber.Resolution) ([]series.Consumption, error) {
	f.mu.Lock()
	f.calls++
	f.dataCalls++
	f.lastHome, f.lastFrom, f.lastCount = id, from, count
	block := f.block
	f.mu.Unlock()
	if block != nil {
		block()
	}
	if f.generate {
		var c []series.Consumption
		for i := 0; i < count; i++ {
			c = append(c, series.Consumption{Start: from.Add(time.Duration(i) * time.Hour), KWh: fp(1), Cost: fp(1.5)})
		}
		return c, f.dataErr
	}
	return f.consumption, f.dataErr
}

func (f *fakeTibber) Prices(_ context.Context, _ string, from time.Time, count int, res tibber.Resolution) ([]series.Price, error) {
	f.mu.Lock()
	f.calls++
	f.priceCalls++
	f.lastPriceFrom, f.lastPriceCount, f.lastPriceRes = from, count, res
	f.mu.Unlock()
	if f.generate {
		var p []series.Price
		for i := 0; i < count; i++ {
			p = append(p, series.Price{Start: from.Add(time.Duration(i) * res.Step()), Total: 1.5})
		}
		return p, f.dataErr
	}
	return f.prices, f.dataErr
}

type fakeEsett struct {
	profile  []series.Profile
	err      error
	step     time.Duration // 0 = one hour
	generate bool          // build a complete hourly profile for the requested range
	calls    int
	lastFrom time.Time
	lastTo   time.Time
	onCall   func()
}

func (f *fakeEsett) Profile(_ context.Context, _, _ string, from, to time.Time) ([]series.Profile, time.Duration, error) {
	f.calls++
	f.lastFrom, f.lastTo = from, to
	if f.onCall != nil {
		f.onCall()
	}
	step := f.step
	if step == 0 {
		step = time.Hour
	}
	if f.generate && f.err == nil {
		var pr []series.Profile
		for t := from; t.Before(to); t = t.Add(step) {
			pr = append(pr, series.Profile{Start: t, Value: 100})
		}
		return pr, step, nil
	}
	return f.profile, step, f.err
}

// clock is a movable "now" shared by the cache and the handlers.
type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

var testNow = time.Date(2026, 12, 4, 12, 0, 0, 0, period.Stockholm)

func fp(v float64) *float64 { return &v }

func novemberData() ([]series.Consumption, []series.Price, []series.Profile) {
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, period.Stockholm)
	var c []series.Consumption
	var p []series.Price
	var pr []series.Profile
	for i := 0; i < 720; i++ {
		t := start.Add(time.Duration(i) * time.Hour)
		if t.Day() == 15 {
			continue // a missing day
		}
		c = append(c, series.Consumption{Start: t, KWh: fp(1), Cost: fp(1.5)})
		p = append(p, series.Price{Start: t, Total: 1.5})
		pr = append(pr, series.Profile{Start: t, Value: 100})
	}
	return c, p, pr
}

func setup(t *testing.T) (*fakeTibber, *fakeEsett, Deps) {
	ft, fe, d, _ := setupClock(t)
	return ft, fe, d
}

func setupClock(t *testing.T) (*fakeTibber, *fakeEsett, Deps, *clock) {
	t.Helper()
	clk := &clock{t: testNow}
	c, p, pr := novemberData()
	ft := &fakeTibber{homes: []tibber.Home{{ID: "h1", Address: "Storgatan 1, Stockholm", PriceArea: "SE3", GridArea: "STH"}}, consumption: c, prices: p}
	fe := &fakeEsett{profile: pr}
	log, _ := newTestLogger()
	return ft, fe, Deps{
		Tibber: ft, Esett: fe, Cache: cache.New(200, clk.now),
		Log: log, Now: clk.now, TokenConfigured: true,
		Resolution: tibber.Hourly, Version: "test",
	}, clk
}

func decode(t *testing.T, body string, v any) {
	t.Helper()
	if err := json.Unmarshal([]byte(body), v); err != nil {
		t.Fatalf("invalid JSON %q: %v", body, err)
	}
}

func TestStatusWithoutToken(t *testing.T) {
	_, _, d := setup(t)
	d.TokenConfigured = false
	rec := get(t, NewRouter(d), "/api/status")
	if rec.Body.String() != `{"tokenConfigured":false,"tokenValid":null,"version":"test"}` {
		t.Fatalf("got %s", rec.Body.String())
	}
}

func TestStatusTokenValidAndRejected(t *testing.T) {
	_, _, d := setup(t)
	if body := get(t, NewRouter(d), "/api/status").Body.String(); !strings.Contains(body, `"tokenValid":true`) {
		t.Fatalf("got %s", body)
	}
	ft, _, d2 := setup(t)
	ft.homesErr = tibber.ErrUnauthorized
	if body := get(t, NewRouter(d2), "/api/status").Body.String(); !strings.Contains(body, `"tokenValid":false`) {
		t.Fatalf("got %s", body)
	}
}

func TestHomes(t *testing.T) {
	_, _, d := setup(t)
	rec := get(t, NewRouter(d), "/api/homes")
	if rec.Code != 200 || rec.Body.String() != `[{"id":"h1","address":"Storgatan 1, Stockholm","priceArea":"SE3","gridArea":"STH"}]` {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestHomesErrorsMapToCodes(t *testing.T) {
	cases := map[error]struct {
		code int
		name string
	}{
		tibber.ErrNoToken:         {503, "token_missing"},
		tibber.ErrUnauthorized:    {401, "token_rejected"},
		tibber.ErrRateLimited:     {503, "rate_limited"},
		errors.New("dial failed"): {502, "tibber_unreachable"},
	}
	for err, want := range cases {
		ft, _, d := setup(t)
		ft.homesErr = err
		rec := get(t, NewRouter(d), "/api/homes")
		if rec.Code != want.code || !strings.Contains(rec.Body.String(), `"error":"`+want.name+`"`) {
			t.Errorf("%v: %d %s", err, rec.Code, rec.Body.String())
		}
	}
}

func TestPeriodMonth(t *testing.T) {
	_, _, d := setup(t)
	rec := get(t, NewRouter(d), "/api/period?home=h1&month=2026-11")
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Period struct {
			Label        string `json:"label"`
			Partial      bool   `json:"partial"`
			ExpectedDays int    `json:"expectedDays"`
		} `json:"period"`
		Resolution       string            `json:"resolution"`
		Consumption      []json.RawMessage `json:"consumption"`
		Prices           []json.RawMessage `json:"prices"`
		Profile          []json.RawMessage `json:"profile"`
		ProfileAvailable bool              `json:"profileAvailable"`
		Gaps             []string          `json:"gaps"`
	}
	decode(t, rec.Body.String(), &resp)
	if resp.Period.Label != "2026-11" || resp.Period.Partial || resp.Period.ExpectedDays != 30 {
		t.Fatalf("period %+v", resp.Period)
	}
	if resp.Resolution != "PT1H" || !resp.ProfileAvailable || len(resp.Consumption) != 696 || len(resp.Profile) != 696 {
		t.Fatalf("resp %+v", resp)
	}
	if len(resp.Gaps) != 1 || resp.Gaps[0] != "2026-11-15" {
		t.Fatalf("gaps %v", resp.Gaps)
	}
}

func TestPeriodIsCached(t *testing.T) {
	ft, _, d := setup(t)
	r := NewRouter(d)
	get(t, r, "/api/period?home=h1&month=2026-11")
	before := ft.calls
	get(t, r, "/api/period?home=h1&month=2026-11")
	if ft.calls != before {
		t.Fatalf("second request called Tibber again (%d → %d)", before, ft.calls)
	}
}

func TestPeriodErrorsAreNotCached(t *testing.T) {
	ft, _, d := setup(t)
	r := NewRouter(d)
	ft.dataErr = errors.New("timeout")
	if rec := get(t, r, "/api/period?home=h1&month=2026-11"); rec.Code != 502 {
		t.Fatalf("code %d", rec.Code)
	}
	ft.dataErr = nil
	if rec := get(t, r, "/api/period?home=h1&month=2026-11"); rec.Code != 200 {
		t.Fatalf("code %d after recovery", rec.Code)
	}
}

func TestPeriodWithoutProfileStillReturnsOwnData(t *testing.T) {
	_, fe, d := setup(t)
	fe.err = esett.ErrNotPublished
	rec := get(t, NewRouter(d), "/api/period?home=h1&month=2026-11")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"profileAvailable":false`) || !strings.Contains(rec.Body.String(), `"profile":[]`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestPeriodLast32(t *testing.T) {
	_, _, d := setup(t)
	rec := get(t, NewRouter(d), "/api/period?home=h1&range=last32")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"label":"last32"`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestPeriodBadRequests(t *testing.T) {
	_, _, d := setup(t)
	r := NewRouter(d)
	for _, q := range []string{
		"/api/period?home=h1",
		"/api/period?home=h1&month=2026-11&range=last32",
		"/api/period?home=h1&month=2027-01",
		"/api/period?home=h1&month=11-2026",
		"/api/period?home=h1&range=last7",
		"/api/period?home=nope&month=2026-11",
	} {
		rec := get(t, r, q)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"error":"bad_request"`) {
			t.Errorf("%s: %d %s", q, rec.Code, rec.Body.String())
		}
	}
}

func TestTokenNeverInResponses(t *testing.T) {
	_, _, d := setup(t)
	r := NewRouter(d)
	for _, p := range []string{"/api/status", "/api/homes", "/api/period?home=h1&month=2026-11"} {
		if strings.Contains(get(t, r, p).Body.String(), "Bearer") {
			t.Errorf("%s leaks an auth header", p)
		}
	}
}

func TestUpstreamErrorTextNeverReachesBrowser(t *testing.T) {
	ft, _, d := setup(t)
	ft.homesErr = errors.New("graphql: secret upstream detail")
	rec := get(t, NewRouter(d), "/api/homes")
	if strings.Contains(rec.Body.String(), "secret upstream detail") {
		t.Fatalf("leaked: %s", rec.Body.String())
	}
}

func ginContext(rec *httptest.ResponseRecorder) (*gin.Context, *gin.Engine) {
	gin.SetMode(gin.ReleaseMode)
	return gin.CreateTestContext(rec)
}

func TestFetchOncePanicDoesNotStickKey(t *testing.T) {
	log, _ := newTestLogger()
	h := &handlers{d: Deps{Cache: cache.New(10, time.Now), Log: log}}
	func() {
		defer func() { recover() }()
		h.fetchOnce(context.Background(), "k", func() ([]byte, time.Duration, error) { panic("boom") })
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	b, err := h.fetchOnce(ctx, "k", func() ([]byte, time.Duration, error) { return []byte("ok"), time.Minute, nil })
	if err != nil || string(b) != "ok" {
		t.Fatalf("second request stuck or failed: %q %v", b, err)
	}
}

func TestPeriodHasLiveSource(t *testing.T) {
	_, _, d := setup(t)
	body := get(t, NewRouter(d), "/api/period?home=h1&month=2026-11").Body.String()
	if !strings.Contains(body, `"source":{"kind":"live"}`) {
		t.Fatalf("no live source: %.200s", body)
	}
}

func TestNegativeTTLIsNotCached(t *testing.T) {
	_, _, d := setup(t)
	h := &handlers{d: d}
	calls := 0
	build := func() ([]byte, time.Duration, error) { calls++; return []byte("x"), noCache, nil }
	h.fetchOnce(context.Background(), "k", build)
	h.fetchOnce(context.Background(), "k", build)
	if calls != 2 {
		t.Fatalf("built %d times, want 2", calls)
	}
}

func newEmptyCache(now func() time.Time) *cache.Cache { return cache.New(200, now) }
