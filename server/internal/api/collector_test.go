package api

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/calzonswe/hourwise/server/internal/esett"
	"github.com/calzonswe/hourwise/server/internal/period"
	"github.com/calzonswe/hourwise/server/internal/series"
	"github.com/calzonswe/hourwise/server/internal/storage"
	"github.com/calzonswe/hourwise/server/internal/tibber"
	"github.com/sirupsen/logrus"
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
	return collectorSetupE(t, nil)
}

// collectorSetupE is collectorSetup with a chosen eSett error.
func collectorSetupE(t *testing.T, esettErr error) (*Server, *historyTibber, *[]time.Duration) {
	ft, fe, d, _ := completeSetup(t)
	fe.err = esettErr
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
	if le := s.h.collectorStatus().LastError; le == nil || le.Code != "rate_limited" {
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

func TestMemoryCachedMonthIsSavedWhenStorageSwitchedOn(t *testing.T) {
	s, _, _ := collectorSetup(t)
	s.h.st.Enabled = false
	p, _ := period.Month("2026-11", s.h.d.Now())
	if _, err := s.h.monthResponse(context.Background(), tibber.Home{ID: "h1"}, p, "period:h1:2026-11"); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.h.d.Store.ReadMonth("h1", "2026-11"); ok {
		t.Fatal("saved while off")
	}
	s.h.st.Enabled = true
	s.h.collectPass(context.Background())
	if _, ok := s.h.d.Store.ReadMonth("h1", "2026-11"); !ok {
		t.Fatal("cached month not written once storage is on")
	}
}

func TestOldMonthWithoutProfileIsFinal(t *testing.T) {
	s, ht, _ := collectorSetupE(t, esett.ErrNotPublished)
	s.h.collectPass(context.Background())
	// Oct ended 33 days ago, Nov 3 days ago: Oct is final, Nov is not.
	oct, _ := s.h.d.Store.ReadMonth("h1", "2026-10")
	nov, _ := s.h.d.Store.ReadMonth("h1", "2026-11")
	if !oct.Settled || nov.Settled {
		t.Fatalf("oct settled=%v nov settled=%v", oct.Settled, nov.Settled)
	}
	s.h.d.Cache = newEmptyCache(s.h.d.Now)
	ht.fetched = nil
	s.h.collectPass(context.Background())
	oct0 := time.Date(2026, 10, 1, 0, 0, 0, 0, period.Stockholm)
	novSeen := false
	for _, f := range ht.fetched {
		if f.Before(oct0.AddDate(0, 1, 0)) {
			t.Fatalf("final month refetched: %s", f)
		}
		if f.Equal(oct0.AddDate(0, 1, 0)) {
			novSeen = true
		}
	}
	if !novSeen {
		t.Fatal("unsettled month was not refetched")
	}
}

func TestMonthEndedFiveDaysAgoWithoutProfileStaysUnsettled(t *testing.T) {
	ft, fe, d, clk := completeSetup(t)
	fe.err = esett.ErrNotPublished
	clk.t = time.Date(2026, 12, 6, 12, 0, 0, 0, period.Stockholm)
	ht := &historyTibber{fakeTibber: ft, firstData: time.Date(2026, 8, 31, 0, 0, 0, 0, time.UTC)}
	d.Tibber = ht
	d, _ = withStore(t, d, true)
	s := New(d)
	s.h.sleep = func(ctx context.Context, p time.Duration) error { return ctx.Err() }
	s.h.collectPass(context.Background())
	nov, ok := s.h.d.Store.ReadMonth("h1", "2026-11")
	if !ok || nov.Settled {
		t.Fatalf("nov ok=%v settled=%v", ok, nov.Settled)
	}
}

func TestNoDownloadingStatusOnPureRefresh(t *testing.T) {
	s, _, _ := collectorSetup(t)
	s.h.collectPass(context.Background())
	s.h.d.Cache = newEmptyCache(s.h.d.Now)
	var seen []*Progress
	s.h.sleep = func(ctx context.Context, p time.Duration) error {
		seen = append(seen, s.h.collectorStatus().Downloading)
		return nil
	}
	s.h.collectPass(context.Background())
	for _, p := range seen {
		if p != nil {
			t.Fatalf("downloading shown on refresh: %+v", p)
		}
	}
}

func TestEveryFetchIsPacedAcrossHomes(t *testing.T) {
	s, ht, pauses := collectorSetup(t)
	ht.homes = append(ht.homes, tibber.Home{ID: "h2", Address: "x", PriceArea: "SE3", GridArea: "STH"})
	s.h.collectPass(context.Background())
	if len(ht.fetched) == 0 || len(*pauses) < len(ht.fetched) {
		t.Fatalf("%d fetches but %d pauses", len(ht.fetched), len(*pauses))
	}
}

func TestSettingsWriteFailureIsAWriteErrorNotAPassError(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permissions are not enforced for root")
	}
	s, _, _ := collectorSetup(t)
	dir := t.TempDir()
	store, err := storage.Open(dir, logrus.New())
	if err != nil {
		t.Fatal(err)
	}
	store.SaveSettings(storage.Settings{Enabled: true})
	s.h.d.Store = store
	if err := os.Chmod(dir, 0o500); err != nil { // month files go to dir/homes, settings.json to dir
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(dir, 0o700) })
	s.h.collectPass(context.Background())
	st := s.h.collectorStatus()
	if st.LastError != nil || st.WriteError != "write_failed" {
		t.Fatalf("%+v", st)
	}
}

func TestCachedResponseNeverOverwritesExistingFile(t *testing.T) {
	s, _, _ := collectorSetup(t)
	s.h.collectPass(context.Background()) // fills cache and disk; December is unsettled
	m, ok := s.h.d.Store.ReadMonth("h1", "2026-12")
	if !ok || m.Settled {
		t.Fatalf("setup: ok=%v settled=%v", ok, m.Settled)
	}
	m.FetchedAt = m.FetchedAt.Add(-30 * time.Minute)
	// A different body than the cached response, so a rewrite would show.
	other, err := withSource(m.Response, source{Kind: "saved", Reason: "test"})
	if err != nil {
		t.Fatal(err)
	}
	m.Response = other
	if err := s.h.d.Store.WriteMonth(m); err != nil {
		t.Fatal(err)
	}
	p, _ := period.Month("2026-12", s.h.d.Now())
	for i := 0; i < 3; i++ {
		if _, err := s.h.monthResponse(context.Background(), tibber.Home{ID: "h1"}, p, "period:h1:2026-12"); err != nil {
			t.Fatal(err)
		}
	}
	got, _ := s.h.d.Store.ReadMonth("h1", "2026-12")
	if !got.FetchedAt.Equal(m.FetchedAt) || !bytes.Equal(got.Response, m.Response) {
		t.Fatalf("file rewritten from cache: %s -> %s", m.FetchedAt, got.FetchedAt)
	}
}

// eSett failing (not "nothing published") must never make a month final:
// the next pass retries it and saves the profile.
func TestEsettOutageDoesNotMakeOldMonthFinal(t *testing.T) {
	s, _, _ := collectorSetupE(t, errors.New("esett returned HTTP 503"))
	s.h.collectPass(context.Background())
	oct, ok := s.h.d.Store.ReadMonth("h1", "2026-10")
	if !ok || oct.Settled {
		t.Fatalf("oct ok=%v settled=%v", ok, oct.Settled)
	}
	fe := s.h.d.Esett.(*fakeEsett)
	fe.err = nil
	s.h.esettDown.recovered() // the 2-minute eSett outage latch has run out
	s.h.d.Cache = newEmptyCache(s.h.d.Now)
	s.h.collectPass(context.Background())
	oct, _ = s.h.d.Store.ReadMonth("h1", "2026-10")
	if !oct.Settled || !savedHasProfile(oct) {
		t.Fatalf("oct settled=%v profile=%v", oct.Settled, savedHasProfile(oct))
	}
}

// "Delete saved data" while settled months are in the memory cache (as
// saved-settled): the next pass writes them back and the pass after that
// has nothing to download.
func TestDeleteWhileCachedRecreatesFiles(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	s.h.collectPass(context.Background())
	s.h.d.Cache = newEmptyCache(s.h.d.Now) // restart: settled months now come from disk
	for _, ym := range []string{"2026-09", "2026-10"} {
		b, err := s.h.fetchMonth(context.Background(), tibber.Home{ID: "h1"}, ym) // viewed: cached as saved-settled
		if err != nil || !strings.Contains(string(b), `"saved-settled"`) {
			t.Fatalf("setup %s: %v", ym, err)
		}
	}
	if _, err := s.h.d.Store.DeleteMonths(); err != nil {
		t.Fatal(err)
	}
	s.h.collectPass(context.Background())
	oct, ok := s.h.d.Store.ReadMonth("h1", "2026-10")
	if !ok || !oct.Settled || !strings.Contains(string(oct.Response), `"kind":"live"`) {
		t.Fatalf("oct not recreated: ok=%v settled=%v", ok, oct.Settled)
	}
	ht.fetched = nil
	var seen []*Progress
	s.h.sleep = func(ctx context.Context, p time.Duration) error {
		seen = append(seen, s.h.collectorStatus().Downloading)
		return nil
	}
	s.h.collectPass(context.Background())
	for _, p := range seen {
		if p != nil {
			t.Fatalf("still downloading after files were recreated: %+v", p)
		}
	}
}

// The same through a request: a month viewed after the delete is saved again.
func TestDeleteThenViewRecreatesFile(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, true)
	r := NewRouter(d)
	get(t, r, novPath)
	d.Cache = newEmptyCache(d.Now)
	r = NewRouter(d)
	get(t, r, novPath) // cached as saved-settled
	if rec := send(t, r, "DELETE", "/api/storage/data", "", ""); rec.Code != 200 {
		t.Fatalf("%d", rec.Code)
	}
	get(t, r, novPath)
	if m, ok := st.ReadMonth("h1", "2026-11"); !ok || !m.Settled {
		t.Fatalf("not recreated: ok=%v", ok)
	}
}

// A write failure stops the pass: no more upstream fetches until the next
// pass. It is a write error, not a Tibber error.
func TestWriteFailureStopsThePass(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permissions are not enforced for root")
	}
	s, ht, _ := collectorSetup(t)
	dir := t.TempDir()
	store, err := storage.Open(dir, logrus.New())
	if err != nil {
		t.Fatal(err)
	}
	store.SaveSettings(storage.Settings{Enabled: true})
	s.h.d.Store = store
	homes := filepath.Join(dir, "homes")
	if err := os.Chmod(homes, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(homes, 0o700) })
	if err := s.h.collectPass(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(ht.fetched) != 1 {
		t.Fatalf("kept fetching after a write failure: %d fetches", len(ht.fetched))
	}
	st := s.h.collectorStatus()
	if st.WriteError != "write_failed" || st.LastError != nil || st.Downloading != nil {
		t.Fatalf("%+v", st)
	}
	// The next pass tries again (and succeeds once the disk is fine).
	os.Chmod(homes, 0o700)
	s.h.collectPass(context.Background())
	if _, ok := store.ReadMonth("h1", "2026-10"); !ok || s.h.collectorStatus().WriteError != "" {
		t.Fatal("next pass did not write")
	}
}

// An older month saved unsettled (e.g. eSett was down) is refreshed by the
// next pass, even though it is outside the 72-hour window.
func TestSavedUnsettledOlderMonthIsRefreshed(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	s.h.collectPass(context.Background())
	sep, ok := s.h.d.Store.ReadMonth("h1", "2026-09")
	if !ok || !sep.Settled {
		t.Fatal("setup")
	}
	sep.Settled = false
	sep.FetchedAt = sep.FetchedAt.Add(-48 * time.Hour)
	if err := s.h.d.Store.WriteMonth(sep); err != nil {
		t.Fatal(err)
	}
	s.h.d.Cache = newEmptyCache(s.h.d.Now)
	ht.fetched = nil
	s.h.collectPass(context.Background())
	sep0 := time.Date(2026, 9, 1, 0, 0, 0, 0, period.Stockholm)
	seen := false
	for _, f := range ht.fetched {
		if f.Equal(sep0) {
			seen = true
		}
	}
	got, _ := s.h.d.Store.ReadMonth("h1", "2026-09")
	if !seen || !got.Settled || !got.FetchedAt.After(sep.FetchedAt) {
		t.Fatalf("not refreshed: fetched=%v settled=%v", seen, got.Settled)
	}
}
