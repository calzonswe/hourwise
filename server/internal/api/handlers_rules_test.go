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

	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/period"
	"github.com/calzonswe/off-peak/server/internal/series"
	"github.com/calzonswe/off-peak/server/internal/tibber"
)

const novPath = "/api/period?home=h1&month=2026-11"

// completeSetup returns fakes that always return a full, gap-free data set.
func completeSetup(t *testing.T) (*fakeTibber, *fakeEsett, Deps, *clock) {
	ft, fe, d, clk := setupClock(t)
	ft.generate, fe.generate = true, true
	return ft, fe, d, clk
}

func TestSettledPastMonthStaysCached(t *testing.T) {
	ft, _, d, clk := completeSetup(t)
	r := NewRouter(d)
	get(t, r, novPath)
	before := ft.dataCalls
	clk.t = clk.t.Add(2 * time.Hour)
	// keep homes fresh so only the period cache is under test
	get(t, r, novPath)
	if ft.dataCalls != before {
		t.Fatalf("settled month was refetched after 2h")
	}
	clk.t = clk.t.Add(30 * 24 * time.Hour)
	get(t, r, novPath)
	if ft.dataCalls != before {
		t.Fatalf("settled month was refetched after 30 days")
	}
}

func TestMonthEndedLessThan72hAgoIsRefetchedAfterAnHour(t *testing.T) {
	ft, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, period.Stockholm)
	r := NewRouter(d)
	get(t, r, novPath)
	before := ft.dataCalls
	clk.t = clk.t.Add(61 * time.Minute)
	get(t, r, novPath)
	if ft.dataCalls == before {
		t.Fatal("month inside the 72h settle window was not refetched after 61 min")
	}
}

func TestCurrentMonthRefetchedAfterAnHour(t *testing.T) {
	ft, _, d, clk := completeSetup(t)
	r := NewRouter(d)
	path := "/api/period?home=h1&month=2026-12"
	get(t, r, path)
	before := ft.dataCalls
	clk.t = clk.t.Add(59 * time.Minute)
	get(t, r, path)
	if ft.dataCalls != before {
		t.Fatal("current month refetched too early")
	}
	clk.t = clk.t.Add(2 * time.Minute)
	get(t, r, path)
	if ft.dataCalls == before {
		t.Fatal("current month not refetched after 61 min")
	}
}

func TestProfileUnavailableMonthRefetchedAfterAnHour(t *testing.T) {
	ft, fe, d, clk := completeSetup(t)
	fe.err = errors.New("eSett down")
	r := NewRouter(d)
	get(t, r, novPath)
	before := ft.dataCalls
	clk.t = clk.t.Add(61 * time.Minute)
	get(t, r, novPath)
	if ft.dataCalls == before {
		t.Fatal("month without profile was kept until restart")
	}
}

func TestMonthWithGapIsNotKeptForever(t *testing.T) {
	ft, _, d, clk := setupClock(t) // novemberData has a missing day
	r := NewRouter(d)
	get(t, r, novPath)
	before := ft.dataCalls
	clk.t = clk.t.Add(61 * time.Minute)
	get(t, r, novPath)
	if ft.dataCalls == before {
		t.Fatal("month with a gap was kept until restart")
	}
}

func TestShortProfileIsNotKeptForever(t *testing.T) {
	ft, fe, d, clk := completeSetup(t)
	fe.generate = false
	_, _, pr := novemberData()
	fe.profile = pr[:100]
	r := NewRouter(d)
	get(t, r, novPath)
	before := ft.dataCalls
	clk.t = clk.t.Add(61 * time.Minute)
	get(t, r, novPath)
	if ft.dataCalls == before {
		t.Fatal("month with an incomplete profile was kept until restart")
	}
}

func TestHomesRefetchedAfterFiveMinutes(t *testing.T) {
	ft, _, d, clk := setupClock(t)
	r := NewRouter(d)
	get(t, r, "/api/homes")
	clk.t = clk.t.Add(4*time.Minute + 59*time.Second)
	get(t, r, "/api/homes")
	if ft.homesCalls != 1 {
		t.Fatalf("homes refetched early (%d calls)", ft.homesCalls)
	}
	clk.t = clk.t.Add(2 * time.Second)
	get(t, r, "/api/homes")
	if ft.homesCalls != 2 {
		t.Fatalf("homes not refetched after 5 min (%d calls)", ft.homesCalls)
	}
}

func TestRequestArguments(t *testing.T) {
	ft, fe, d, _ := completeSetup(t)
	r := NewRouter(d)
	get(t, r, novPath)
	nov := time.Date(2026, 11, 1, 0, 0, 0, 0, period.Stockholm)
	if ft.lastHome != "h1" || ft.lastCount != 720 || !ft.lastFrom.Equal(nov) {
		t.Fatalf("november: %q %d %v", ft.lastHome, ft.lastCount, ft.lastFrom)
	}
	if !fe.lastFrom.Equal(nov) || !fe.lastTo.Equal(time.Date(2026, 12, 1, 0, 0, 0, 0, period.Stockholm)) {
		t.Fatalf("esett range %v - %v", fe.lastFrom, fe.lastTo)
	}
	get(t, r, "/api/period?home=h1&month=2026-10")
	oct := time.Date(2026, 10, 1, 0, 0, 0, 0, period.Stockholm)
	if ft.lastCount != 745 || !ft.lastFrom.Equal(oct) {
		t.Fatalf("october (DST end): %d %v", ft.lastCount, ft.lastFrom)
	}
}

func TestCacheKeyIncludesHome(t *testing.T) {
	ft, _, d, _ := completeSetup(t)
	ft.homes = append(ft.homes, tibber.Home{ID: "h2", Address: "Other 2", PriceArea: "SE3", GridArea: "STH"})
	r := NewRouter(d)
	get(t, r, novPath)
	before := ft.dataCalls
	get(t, r, "/api/period?home=h2&month=2026-11")
	if ft.dataCalls == before || ft.lastHome != "h2" {
		t.Fatalf("second home was served from the first home's cache (last home %q)", ft.lastHome)
	}
}

func TestLast32KeyIncludesStartDate(t *testing.T) {
	_, _, d, _ := completeSetup(t)
	get(t, NewRouter(d), "/api/period?home=h1&range=last32")
	if _, ok := d.Cache.Get("period:h1:last32:2026-11-02"); !ok {
		t.Fatal("last32 entry is not keyed by its start date")
	}
}

func TestCancelledRequestIsNotCachedAsMissingProfile(t *testing.T) {
	ft, fe, d, _ := completeSetup(t)
	r := NewRouter(d)
	ctx, cancel := context.WithCancel(context.Background())
	fe.onCall = cancel
	fe.err = context.Canceled
	req := httptest.NewRequest(http.MethodGet, novPath, nil).WithContext(ctx)
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != 499 {
		t.Fatalf("code %d body %s", rec.Code, rec.Body.String())
	}
	fe.onCall, fe.err = nil, nil
	rec = get(t, r, novPath)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"profileAvailable":true`) {
		t.Fatalf("after cancel: %d %s", rec.Code, rec.Body.String())
	}
	_ = ft
}

func TestUnsupportedEsettStepMeansProfileUnavailable(t *testing.T) {
	_, fe, d, _ := completeSetup(t)
	fe.step = 20 * time.Minute
	log, hook := newTestLogger()
	d.Log = log
	rec := get(t, NewRouter(d), novPath)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"profileAvailable":false`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	found := false
	for _, e := range hook.AllEntries() {
		if strings.Contains(e.Message, "unsupported step") {
			found = true
		}
	}
	if !found {
		t.Fatal("no warning about the unsupported step")
	}
}

func TestInternalErrorsAreNot502(t *testing.T) {
	ft, _, d, _ := setupClock(t)
	// Consumption in an unsupported step is an internal inconsistency, not a Tibber outage.
	ft.consumption = nil
	_ = d
	// An Align failure can only come from unsupported steps, which the handler
	// now screens out; exercise fail() directly for the mapping.
	log, _ := newTestLogger()
	h := &handlers{d: Deps{Log: log}}
	rec := httptest.NewRecorder()
	c, _ := ginContext(rec)
	h.fail(c, errors.New("something in our own code"))
	if rec.Code != 500 || !strings.Contains(rec.Body.String(), `"error":"internal"`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestEsettEndClampedToToday(t *testing.T) {
	_, fe, d, _ := completeSetup(t)
	get(t, NewRouter(d), "/api/period?home=h1&month=2026-12")
	wantEnd := time.Date(2026, 12, 4, 0, 0, 0, 0, period.Stockholm)
	if !fe.lastTo.Equal(wantEnd) {
		t.Fatalf("esett end %v, want %v", fe.lastTo, wantEnd)
	}
}

func TestEsettSkippedWhenNothingToAsk(t *testing.T) {
	_, fe, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 1, 12, 0, 0, 0, period.Stockholm)
	rec := get(t, NewRouter(d), "/api/period?home=h1&month=2026-12")
	if rec.Code != 200 || fe.calls != 0 || !strings.Contains(rec.Body.String(), `"profileAvailable":false`) {
		t.Fatalf("%d esett calls %d %s", rec.Code, fe.calls, rec.Body.String())
	}
}

func TestConcurrentIdenticalRequestsFetchOnce(t *testing.T) {
	ft, _, d, _ := completeSetup(t)
	var arrived sync.WaitGroup
	arrived.Add(2)
	release := make(chan struct{})
	ft.block = func() {
		select {
		case <-release:
		case <-time.After(300 * time.Millisecond):
		}
	}
	r := NewRouter(d)
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			arrived.Done()
			get(t, r, novPath)
		}()
	}
	arrived.Wait()
	time.Sleep(100 * time.Millisecond)
	close(release)
	wg.Wait()
	if ft.dataCalls != 1 {
		t.Fatalf("Tibber consumption called %d times, want 1", ft.dataCalls)
	}
	if ft.homesCalls != 1 {
		t.Fatalf("Tibber homes called %d times, want 1", ft.homesCalls)
	}
}

// Seen live: for a month before the account's first data, Tibber returns its
// earliest data instead (Aug 2021 for a January 2021 request).
func TestDataOutsidePeriodIsDropped(t *testing.T) {
	ft, fe, d, _ := setupClock(t)
	fe.err = esett.ErrNotPublished
	aug := time.Date(2021, 8, 10, 0, 0, 0, 0, period.Stockholm)
	for i := 0; i < 48; i++ {
		ts := aug.Add(time.Duration(i) * time.Hour)
		ft.consumption = append(ft.consumption, series.Consumption{Start: ts, KWh: fp(1), Cost: fp(1)})
		ft.prices = append(ft.prices, series.Price{Start: ts, Total: 1})
	}
	rec := get(t, NewRouter(d), "/api/period?home=h1&month=2021-01")
	var resp struct {
		Consumption []json.RawMessage `json:"consumption"`
		Prices      []json.RawMessage `json:"prices"`
		Gaps        []string          `json:"gaps"`
	}
	decode(t, rec.Body.String(), &resp)
	if rec.Code != 200 || len(resp.Consumption) != 0 || len(resp.Prices) != 0 || len(resp.Gaps) != 31 {
		t.Fatalf("%d consumption=%d prices=%d gaps=%d", rec.Code, len(resp.Consumption), len(resp.Prices), len(resp.Gaps))
	}
}

// Transparency: every smoothed profile value is reported with its time and
// both values, so the UI can say what was changed.
func TestProfileCorrectionsAreReported(t *testing.T) {
	_, fe, d, _ := completeSetup(t)
	fe.generate, fe.profile = false, nil
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, period.Stockholm)
	for i := 0; i < 720; i++ {
		fe.profile = append(fe.profile, series.Profile{Start: start.Add(time.Duration(i) * time.Hour), Value: 20})
	}
	fe.profile[29*24].Value = 818 // 2026-11-30 00:00
	rec := get(t, NewRouter(d), novPath)
	var resp struct {
		Profile []struct {
			Value float64 `json:"value"`
		} `json:"profile"`
		ProfileCorrections []struct {
			Start       time.Time `json:"start"`
			Original    float64   `json:"original"`
			Replacement float64   `json:"replacement"`
		} `json:"profileCorrections"`
	}
	decode(t, rec.Body.String(), &resp)
	if len(resp.ProfileCorrections) != 1 || resp.ProfileCorrections[0].Original != 818 || resp.ProfileCorrections[0].Replacement != 20 ||
		!resp.ProfileCorrections[0].Start.Equal(start.Add(29*24*time.Hour)) {
		t.Fatalf("corrections = %+v", resp.ProfileCorrections)
	}
	if resp.Profile[29*24].Value != 20 {
		t.Fatalf("profile value = %v", resp.Profile[29*24].Value)
	}
	// A normal month reports an empty list, not null.
	_, _, d2, _ := completeSetup(t)
	if body := get(t, NewRouter(d2), novPath).Body.String(); !strings.Contains(body, `"profileCorrections":[]`) {
		t.Fatalf("missing empty list: %s", body[:200])
	}
}

// A month whose eSett profile still has zero (not yet published) slots is not
// settled: it is refreshed hourly and saved unsettled. The 30-day rule still
// finalises it later.
func TestZeroProfileSlotsKeepMonthUnsettled(t *testing.T) {
	ft, fe, d, clk := completeSetup(t)
	fe.generate, fe.profile = false, nil
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, period.Stockholm)
	for i := 0; i < 720; i++ {
		ts := start.Add(time.Duration(i) * time.Hour)
		v := 100.0
		if ts.Day() == 20 {
			v = 0 // not yet published by the grid operator
		}
		fe.profile = append(fe.profile, series.Profile{Start: ts, Value: v})
	}
	d, st := withStore(t, d, true)
	r := NewRouter(d)
	get(t, r, novPath)
	if m, ok := st.ReadMonth("h1", "2026-11"); !ok || m.Settled {
		t.Fatalf("month with zero profile slots saved settled=%v ok=%v", m.Settled, ok)
	}
	before := ft.dataCalls
	clk.t = clk.t.Add(61 * time.Minute)
	get(t, r, novPath)
	if ft.dataCalls == before {
		t.Fatal("month with zero profile slots was kept until restart")
	}
	clk.t = time.Date(2027, 1, 2, 12, 0, 0, 0, period.Stockholm) // ≥ 30 days after the month
	get(t, r, novPath)
	if m, ok := st.ReadMonth("h1", "2026-11"); !ok || !m.Settled {
		t.Fatalf("month with zero slots not final after 30 days: settled=%v ok=%v", m.Settled, ok)
	}
}
