package api

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/tibber"
	"github.com/sirupsen/logrus/hooks/test"
)

func countLogs(hook *test.Hook, part string) int {
	n := 0
	for _, e := range hook.AllEntries() {
		if strings.Contains(e.Message, part) {
			n++
		}
	}
	return n
}

// One unreachable failure latches Tibber: the next requests answer at once
// from saved data without calling Tibber, until the latch runs out.
func TestTibberLatchSkipsCallsAndServesSaved(t *testing.T) {
	ft, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC) // November not settled yet
	d, _ = withStore(t, d, true)
	log, hook := newTestLogger()
	d.Log = log
	s := New(d)
	r := s.Handler()
	if rec := get(t, r, novPath); rec.Code != 200 {
		t.Fatalf("setup %d", rec.Code)
	}
	clk.t = clk.t.Add(2 * time.Hour) // homes and period cache expired
	ft.homesErr = errors.New("dial failed")
	ft.dataErr, ft.generate = errors.New("dial failed"), false

	// First request: Tibber is asked, fails, and the latch starts.
	if rec := get(t, r, novPath); rec.Code != 200 {
		t.Fatalf("first %d %s", rec.Code, rec.Body.String())
	}
	before := ft.calls
	if before == 0 {
		t.Fatal("no upstream call")
	}

	var p srcResp
	rec := get(t, r, novPath)
	decode(t, rec.Body.String(), &p)
	if rec.Code != 200 || p.Source.Kind != "saved" || p.Source.Reason != "tibber_unreachable" || len(p.Consumption) == 0 {
		t.Fatalf("period %d %s", rec.Code, rec.Body.String())
	}
	if rec := get(t, r, "/api/homes"); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"id":"h1"`) {
		t.Fatalf("homes %d %s", rec.Code, rec.Body.String())
	}
	if rec := get(t, r, "/api/period?home=h1&month=2026-12"); rec.Code != 502 {
		t.Fatalf("current month (nothing saved) %d", rec.Code)
	}
	if body := get(t, r, "/api/status").Body.String(); body != `{"tokenConfigured":true,"tokenValid":null,"version":"test"}` {
		t.Fatalf("status %s", body)
	}
	if ft.calls != before {
		t.Fatalf("Tibber called while latched: %d -> %d", before, ft.calls)
	}

	// Just before the latch ends: still skipped. At 2 minutes: Tibber is tried.
	clk.t = clk.t.Add(outageLatch - time.Second)
	get(t, r, "/api/homes")
	if ft.calls != before {
		t.Fatalf("Tibber called before the latch ended: %d -> %d", before, ft.calls)
	}
	clk.t = clk.t.Add(time.Second)
	get(t, r, "/api/homes")
	if ft.calls != before+1 {
		t.Fatalf("Tibber not tried after the latch: %d -> %d", before, ft.calls)
	}
	// Still down: no second warning for the same outage.
	if n := countLogs(hook, "tibber unreachable; using saved data"); n != 1 {
		t.Fatalf("%d latch warnings, want 1", n)
	}

	// Tibber is back after the next latch: real data and one info line.
	clk.t = clk.t.Add(outageLatch)
	ft.homesErr, ft.dataErr, ft.generate = nil, nil, true
	var live srcResp
	rec = get(t, r, novPath)
	decode(t, rec.Body.String(), &live)
	if rec.Code != 200 || live.Source.Kind != "live" {
		t.Fatalf("after recovery %d %s", rec.Code, rec.Body.String())
	}
	if n := countLogs(hook, "tibber reachable again"); n != 1 {
		t.Fatalf("%d recovery lines, want 1", n)
	}
	if s.h.tibberDown.active(clk.t) {
		t.Fatal("latch still active after success")
	}
}

// A success clears the latch at once, even before the 2 minutes are up (a
// request that started before the outage can finish after it).
func TestOutageSuccessClearsLatch(t *testing.T) {
	var o outage
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	if !o.failed(now) {
		t.Fatal("first failure should start an outage")
	}
	if o.failed(now) {
		t.Fatal("second failure should not start a new outage")
	}
	if !o.active(now.Add(outageLatch - time.Nanosecond)) {
		t.Fatal("not latched")
	}
	if o.active(now.Add(outageLatch)) {
		t.Fatal("latched after 2 minutes")
	}
	if !o.recovered() {
		t.Fatal("recovered should report the end of an outage")
	}
	if o.active(now) {
		t.Fatal("latched after success")
	}
	if o.recovered() {
		t.Fatal("recovered twice")
	}
}

// Token problems and rate limits are not an outage:
// every request still asks Tibber and gets the same error code.
func TestTibberLatchIgnoresTokenAndRateLimit(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code int
	}{{tibber.ErrUnauthorized, 401}, {tibber.ErrNoToken, 503}, {tibber.ErrRateLimited, 503}} {
		ft, _, d, _ := setupClock(t)
		d, _ = withStore(t, d, true) // the latch only works with storage on
		r := NewRouter(d)
		ft.homesErr = tc.err
		for i := 1; i <= 2; i++ {
			if rec := get(t, r, "/api/homes"); rec.Code != tc.code {
				t.Fatalf("%v try %d: %d", tc.err, i, rec.Code)
			}
			if ft.homesCalls != i {
				t.Fatalf("%v try %d: %d calls", tc.err, i, ft.homesCalls)
			}
		}
	}
}

// A cancelled request (the browser went away) is not an outage, whether it
// shows as context.Canceled or as some other error after our own request
// ended. Each case runs on a fresh server so each rule is tested on its own.
func TestTibberLatchIgnoresCancel(t *testing.T) {
	done, cancel := context.WithCancel(context.Background())
	cancel()
	for name, tc := range map[string]struct {
		ctx context.Context
		err error
	}{
		"canceled error":       {context.Background(), context.Canceled},
		"own request finished": {done, errors.New("read tcp: use of closed connection")},
	} {
		_, fe, d, _ := setupClock(t)
		d, _ = withStore(t, d, true) // the latch only works with storage on
		h := New(d).h
		h.noteTibber(tc.ctx, tc.err)
		if h.tibberDown.active(d.Now()) {
			t.Fatalf("%s: tibber latched", name)
		}
		fe.err = tc.err
		h.esettProfile(tc.ctx, "SE3", "STH", d.Now().Add(-time.Hour), d.Now())
		if h.esettDown.active(d.Now()) {
			t.Fatalf("%s: esett latched", name)
		}
	}
}

// After one unreachable eSett failure, eSett is not asked again for 2
// minutes; the profile is treated as an eSett failure.
func TestEsettLatchSkipsCalls(t *testing.T) {
	_, fe, d, clk := completeSetup(t)
	d, _ = withStore(t, d, true)
	fe.err = errors.New("esett request failed: dial tcp: i/o timeout")
	r := NewRouter(d)
	for i, m := range []string{"2026-11", "2026-10"} {
		rec := get(t, r, "/api/period?home=h1&month="+m)
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"profileAvailable":false`) {
			t.Fatalf("%s %d %s", m, rec.Code, rec.Body.String())
		}
		if fe.calls != 1 {
			t.Fatalf("request %d: %d esett calls, want 1", i, fe.calls)
		}
	}
	clk.t = clk.t.Add(outageLatch)
	fe.err = nil
	rec := get(t, r, "/api/period?home=h1&month=2026-09")
	if fe.calls != 2 || !strings.Contains(rec.Body.String(), `"profileAvailable":true`) {
		t.Fatalf("esett not retried after the latch: %d calls %s", fe.calls, rec.Body.String())
	}
}

// "Nothing published", an unknown area and rate limits are answers, not an
// outage.
func TestEsettLatchIgnoresAnswers(t *testing.T) {
	for _, e := range []error{esett.ErrNotPublished, esett.ErrUnknownArea, esett.ErrRateLimited} {
		_, fe, d, _ := completeSetup(t)
		d, _ = withStore(t, d, true) // the latch only works with storage on
		fe.err = e
		r := NewRouter(d)
		get(t, r, "/api/period?home=h1&month=2026-11")
		get(t, r, "/api/period?home=h1&month=2026-10")
		if fe.calls != 2 {
			t.Fatalf("%v: %d esett calls, want 2", e, fe.calls)
		}
	}
}

// Homes derived from the saved folders are remembered, and the real list
// replaces them when Tibber answers again.
func TestSavedFolderHomesRememberedUntilTibberAnswers(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	d, st := withStore(t, d, true)
	get(t, NewRouter(d), novPath)

	ft2, _, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = st
	ft2.homesErr = errors.New("dial failed")
	s := New(d2)
	r := s.Handler()
	if rec := get(t, r, "/api/homes"); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"id":"h1"`) {
		t.Fatalf("homes %d %s", rec.Code, rec.Body.String())
	}
	s.h.homesMu.Lock()
	last := s.h.lastHomes
	s.h.homesMu.Unlock()
	if len(last) != 1 || last[0].ID != "h1" {
		t.Fatalf("saved-folder homes not remembered: %+v", last)
	}

	clk2.t = clk2.t.Add(outageLatch)
	ft2.homesErr = nil
	if rec := get(t, r, "/api/homes"); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Storgatan 1") {
		t.Fatalf("real list did not replace saved homes: %d %s", rec.Code, rec.Body.String())
	}
}

// The collector skips its pass while Tibber is latched: no Tibber call, the
// status says tibber_unreachable with the next hourly try, and no log lines.
func TestCollectorSkipsPassWhileLatched(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	log, hook := newTestLogger()
	s.h.d.Log = log
	ht.homesErr = errors.New("dial failed")
	s.h.collectPass(context.Background()) // fails and starts the latch
	if !s.h.tibberDown.active(s.h.d.Now()) {
		t.Fatal("not latched after the failed pass")
	}
	before := ht.calls
	hook.Reset()
	if err := s.h.collectPass(context.Background()); err != nil {
		t.Fatalf("skipped pass returned %v", err)
	}
	if ht.calls != before {
		t.Fatalf("Tibber called while latched: %d -> %d", before, ht.calls)
	}
	le := s.h.collectorStatus().LastError
	now := s.h.d.Now()
	if le == nil || le.Code != "tibber_unreachable" || !le.At.Equal(now) || !le.RetryAt.Equal(now.Add(collectorInterval)) {
		t.Fatalf("%+v", le)
	}
	if n := len(hook.AllEntries()); n != 0 {
		t.Fatalf("%d log lines for a skipped pass: %v", n, hook.LastEntry().Message)
	}
}

// With storage off there is no saved data to fall back on, so a failure must
// not latch: the next request (or "Try again") asks Tibber and eSett at once.
func TestNoLatchWhenStorageOff(t *testing.T) {
	ft, fe, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	s := New(d)
	r := s.Handler()
	ft.homesErr = errors.New("dial failed")
	for i := 1; i <= 2; i++ {
		if rec := get(t, r, "/api/homes"); rec.Code != 502 {
			t.Fatalf("try %d: %d", i, rec.Code)
		}
		if ft.homesCalls != i {
			t.Fatalf("try %d: %d Tibber calls", i, ft.homesCalls)
		}
	}
	ft.homesErr = nil
	fe.err = errors.New("esett request failed: dial tcp: i/o timeout")
	get(t, r, "/api/period?home=h1&month=2026-11")
	get(t, r, "/api/period?home=h1&month=2026-10")
	if fe.calls != 2 {
		t.Fatalf("%d esett calls, want 2", fe.calls)
	}
	if s.h.tibberDown.active(d.Now()) || s.h.esettDown.active(d.Now()) {
		t.Fatal("latched with storage off")
	}
}

// Switching storage off clears an active latch, so Tibber is asked at once.
func TestSwitchingStorageOffClearsLatch(t *testing.T) {
	ft, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, true)
	s := New(d)
	r := s.Handler()
	ft.homesErr = errors.New("dial failed")
	get(t, r, "/api/homes")
	if !s.h.tibberDown.active(d.Now()) {
		t.Fatal("not latched with storage on")
	}
	if rec := send(t, r, "PUT", "/api/storage", `{"enabled":false}`, ""); rec.Code != 200 {
		t.Fatalf("switch off %d", rec.Code)
	}
	before := ft.homesCalls
	get(t, r, "/api/homes")
	if ft.homesCalls != before+1 {
		t.Fatalf("Tibber not asked after switching storage off: %d -> %d", before, ft.homesCalls)
	}
}
