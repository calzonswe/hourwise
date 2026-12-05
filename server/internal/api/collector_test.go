package api

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/series"
	"github.com/calzonswe/off-peak/server/internal/tibber"
)

// historyTibber has data only from firstData onward, like a real account.
type historyTibber struct {
	*fakeTibber
	firstData time.Time
	fetched   []time.Time
}

func (h *historyTibber) Consumption(ctx context.Context, id string, from time.Time, n int, r tibber.Resolution) ([]series.Consumption, error) {
	h.fetched = append(h.fetched, from)
	c, err := h.fakeTibber.Consumption(ctx, id, from, n, r)
	if from.Before(h.firstData) {
		return nil, err
	}
	return c, err
}

func collectorSetup(t *testing.T) (*Server, *historyTibber, *[]time.Duration) {
	ft, fe, d, _ := completeSetup(t)
	fe.err = nil
	// September starts 2026-08-31T22:00Z (Stockholm midnight), August before that.
	ht := &historyTibber{fakeTibber: ft, firstData: time.Date(2026, 8, 31, 0, 0, 0, 0, time.UTC)}
	d.Tibber = ht
	d, _ = withStore(t, d, true)
	s := New(d)
	var pauses []time.Duration
	s.h.sleep = func(ctx context.Context, p time.Duration) error { pauses = append(pauses, p); return ctx.Err() }
	return s, ht, &pauses
}

func TestPassDownloadsBackwardsAndStopsAtFirstEmptyMonth(t *testing.T) {
	s, _, pauses := collectorSetup(t)
	if err := s.h.collectPass(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, ym := range []string{"2026-12", "2026-11", "2026-10", "2026-09"} {
		if _, ok := s.h.d.Store.ReadMonth("h1", ym); !ok {
			t.Errorf("%s not saved", ym)
		}
	}
	if _, ok := s.h.d.Store.ReadMonth("h1", "2026-08"); ok {
		t.Error("empty month saved")
	}
	st, _ := s.h.d.Store.Settings()
	if st.FirstEmptyMonth["h1"] != "2026-08" {
		t.Errorf("firstEmptyMonth = %v", st.FirstEmptyMonth)
	}
	if !st.Enabled || !s.h.settings().Enabled || s.h.settings().FirstEmptyMonth["h1"] != "2026-08" {
		t.Errorf("settings not merged: %+v / %+v", st, s.h.settings())
	}
	for _, p := range *pauses {
		if p != collectorPause {
			t.Fatalf("pause %s", p)
		}
	}
	if len(*pauses) == 0 {
		t.Fatal("no pacing")
	}
	cs := s.h.collectorStatus()
	if cs.LastError != nil || cs.LastUpdate == nil || cs.Downloading != nil {
		t.Fatalf("status after success: %+v", cs)
	}
}

func TestSecondPassDoesNotRefetchSettledMonths(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	s.h.collectPass(context.Background())
	s.h.d.Cache = newEmptyCache(s.h.d.Now) // simulate a restart: memory gone, files kept
	ht.fetched = nil
	s.h.collectPass(context.Background())
	for _, f := range ht.fetched {
		if f.Before(time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)) {
			t.Fatalf("refetched settled month starting %s", f)
		}
	}
}

func TestPassIdleWhenOff(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	s.h.st.Enabled = false
	s.h.collectPass(context.Background())
	if len(ht.fetched) != 0 {
		t.Fatal("fetched while off")
	}
}

func TestPassRecordsTibberFailure(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	ht.dataErr, ht.generate = errors.New("dial failed"), false
	s.h.collectPass(context.Background())
	st := s.h.collectorStatus()
	if st.LastError == nil || st.LastError.Code != "tibber_unreachable" || !st.LastError.RetryAt.After(st.LastError.At) {
		t.Fatalf("%+v", st.LastError)
	}
}

func TestRateLimitEndsPass(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	ht.dataErr, ht.generate = tibber.ErrRateLimited, false
	s.h.collectPass(context.Background())
	if len(ht.fetched) != 1 {
		t.Fatalf("kept going after rate limit: %d fetches", len(ht.fetched))
	}
	if s.h.collectorStatus().LastError.Code != "rate_limited" {
		t.Fatal("wrong code")
	}
}

func TestSwitchOffStopsAtMonthBoundary(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	n := 0
	s.h.sleep = func(ctx context.Context, p time.Duration) error {
		n++
		if n == 2 {
			s.h.stMu.Lock()
			s.h.st.Enabled = false
			s.h.stMu.Unlock()
		}
		return nil
	}
	s.h.collectPass(context.Background())
	if len(ht.fetched) > 2 {
		t.Fatalf("kept fetching after switch-off: %d", len(ht.fetched))
	}
}

func TestWriteErrorIsRecordedAndCleared(t *testing.T) {
	s, _, _ := collectorSetup(t)
	s.h.recordWriteError(errors.New("disk full"))
	if s.h.collectorStatus().WriteError != "write_failed" {
		t.Fatal("not recorded")
	}
	s.h.collectPass(context.Background())
	if s.h.collectorStatus().WriteError != "" {
		t.Fatal("not cleared by a successful write")
	}
}

func TestShiftMonth(t *testing.T) {
	for _, c := range []struct {
		in    string
		delta int
		want  string
	}{{"2026-01", -1, "2025-12"}, {"2026-12", 1, "2027-01"}, {"2026-03", -14, "2025-01"}} {
		if got := shiftMonth(c.in, c.delta); got != c.want {
			t.Errorf("shiftMonth(%s,%d)=%s want %s", c.in, c.delta, got, c.want)
		}
	}
}

var _ = esett.ErrNotPublished
