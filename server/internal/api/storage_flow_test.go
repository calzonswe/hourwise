package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/storage"
	"github.com/calzonswe/off-peak/server/internal/tibber"
	"github.com/sirupsen/logrus"
)

func withStore(t *testing.T, d Deps, enabled bool) (Deps, *storage.Store) {
	t.Helper()
	st, err := storage.Open(t.TempDir(), logrus.New())
	if err != nil {
		t.Fatal(err)
	}
	st.SaveSettings(storage.Settings{Enabled: enabled})
	d.Store = st
	return d, st
}

type srcResp struct {
	Source struct {
		Kind    string     `json:"kind"`
		SavedAt *time.Time `json:"savedAt"`
		Reason  string     `json:"reason"`
	} `json:"source"`
	Consumption []json.RawMessage `json:"consumption"`
}

// Step 3: a settled month fetched live is saved as settled.
func TestLiveMonthIsSaved(t *testing.T) {
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, true)
	get(t, NewRouter(d), novPath)
	m, ok := st.ReadMonth("h1", "2026-11")
	if !ok || !m.Settled {
		t.Fatalf("saved = %+v ok=%v", m, ok)
	}
}

// Step 2: a settled saved month is served without upstream calls.
func TestSettledMonthServedFromDisk(t *testing.T) {
	ft, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, true)
	get(t, NewRouter(d), novPath) // fills the file
	ft2, fe2, d2, _ := completeSetup(t)
	d2.Store = d.Store
	before := ft2.dataCalls
	var r srcResp
	decode(t, get(t, NewRouter(d2), novPath).Body.String(), &r)
	if ft2.dataCalls != before || fe2.calls != 0 || r.Source.Kind != "saved-settled" {
		t.Fatalf("upstream calls %d/%d, source %+v", ft2.dataCalls-before, fe2.calls, r.Source)
	}
	_ = ft
}

// Step 4: Tibber down and a saved copy exists.
func TestSavedCopyWhenTibberDown(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC) // November not settled yet
	d, _ = withStore(t, d, true)
	get(t, NewRouter(d), novPath)
	ft2, _, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = d.Store
	ft2.dataErr = errors.New("dial failed")
	ft2.generate = false
	rec := get(t, NewRouter(d2), novPath)
	var r srcResp
	decode(t, rec.Body.String(), &r)
	if rec.Code != 200 || r.Source.Kind != "saved" || r.Source.Reason != "tibber_unreachable" || r.Source.SavedAt == nil || len(r.Consumption) == 0 {
		t.Fatalf("%d %+v", rec.Code, r.Source)
	}
}

func TestSavedCopyWhenRateLimited(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	d, _ = withStore(t, d, true)
	get(t, NewRouter(d), novPath)
	ft2, _, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = d.Store
	ft2.dataErr, ft2.generate = tibber.ErrRateLimited, false
	var r srcResp
	decode(t, get(t, NewRouter(d2), novPath).Body.String(), &r)
	if r.Source.Reason != "rate_limited" {
		t.Fatalf("%+v", r.Source)
	}
}

// eSett down: keep the saved copy that has a profile instead of a live one without.
func TestSavedCopyWhenEsettDown(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	d, st := withStore(t, d, true)
	get(t, NewRouter(d), novPath)
	_, fe2, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = st
	fe2.generate, fe2.err = false, errors.New("esett down")
	var r srcResp
	decode(t, get(t, NewRouter(d2), novPath).Body.String(), &r)
	if r.Source.Kind != "saved" || r.Source.Reason != "esett_unreachable" {
		t.Fatalf("%+v", r.Source)
	}
	if m, _ := st.ReadMonth("h1", "2026-11"); !strings.Contains(string(m.Response), `"profileAvailable":true`) {
		t.Fatal("saved copy with profile was overwritten")
	}
}

// Step 5: no saved copy → the usual error.
func TestNoSavedCopyGivesError(t *testing.T) {
	ft, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, true)
	ft.dataErr, ft.generate = errors.New("dial failed"), false
	if rec := get(t, NewRouter(d), novPath); rec.Code != 502 {
		t.Fatalf("%d", rec.Code)
	}
}

func TestStorageOffNeitherReadsNorWrites(t *testing.T) {
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, false)
	get(t, NewRouter(d), novPath)
	if _, ok := st.ReadMonth("h1", "2026-11"); ok {
		t.Fatal("wrote while off")
	}
}

func TestEmptyMonthIsNotSaved(t *testing.T) {
	ft, fe, d, _ := setupClock(t)
	d, st := withStore(t, d, true)
	ft.consumption, ft.prices = nil, nil
	fe.err = esett.ErrNotPublished
	get(t, NewRouter(d), "/api/period?home=h1&month=2021-01")
	if _, ok := st.ReadMonth("h1", "2021-01"); ok {
		t.Fatal("empty month saved")
	}
}

func TestLast32FromSavedMonths(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	d, st := withStore(t, d, true)
	r := NewRouter(d)
	get(t, r, "/api/period?home=h1&month=2026-11")
	get(t, r, "/api/period?home=h1&month=2026-12")
	// Make the two saved months differ in age.
	old := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	nov, _ := st.ReadMonth("h1", "2026-11")
	nov.FetchedAt = old
	if err := st.WriteMonth(nov); err != nil {
		t.Fatal(err)
	}
	ft2, _, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = d.Store
	ft2.dataErr, ft2.generate = errors.New("dial failed"), false
	var resp struct {
		Period struct {
			From time.Time `json:"from"`
			To   time.Time `json:"to"`
		} `json:"period"`
		Source struct {
			Kind    string     `json:"kind"`
			SavedAt *time.Time `json:"savedAt"`
		} `json:"source"`
		Consumption []struct {
			Start time.Time `json:"start"`
		} `json:"consumption"`
		Gaps []string `json:"gaps"`
	}
	rec := get(t, NewRouter(d2), "/api/period?home=h1&range=last32")
	body := rec.Body.String()
	decode(t, body, &resp)
	if rec.Code != 200 || resp.Source.Kind != "saved" || len(resp.Consumption) == 0 {
		t.Fatalf("%d %s", rec.Code, body)
	}
	if resp.Gaps == nil {
		t.Fatalf("gaps must be an array: %s", body)
	}
	first, last := resp.Consumption[0].Start, resp.Consumption[len(resp.Consumption)-1].Start
	if first.Before(resp.Period.From) || !last.Before(resp.Period.To) {
		t.Fatalf("consumption %s..%s outside %s..%s", first, last, resp.Period.From, resp.Period.To)
	}
	if !first.Equal(resp.Period.From) {
		t.Fatalf("first consumption %s, want period start %s", first, resp.Period.From)
	}
	if resp.Source.SavedAt == nil || !resp.Source.SavedAt.Equal(old) {
		t.Fatalf("savedAt %v, want oldest %v", resp.Source.SavedAt, old)
	}
}

// A saved copy must never hide a token problem or a cancelled request.
func TestNoSavedFallbackForTokenErrorsOrCancel(t *testing.T) {
	cases := []struct {
		name string
		err  error
		code int
	}{
		{"unauthorized", tibber.ErrUnauthorized, 401},
		{"no token", tibber.ErrNoToken, 503},
		{"cancelled", fmt.Errorf("get: %w", context.Canceled), 499},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, _, d, clk := completeSetup(t)
			clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
			d, _ = withStore(t, d, true)
			get(t, NewRouter(d), novPath)
			ft2, _, d2, clk2 := completeSetup(t)
			clk2.t = clk.t
			d2.Store = d.Store
			ft2.dataErr, ft2.generate = tc.err, false
			rec := get(t, NewRouter(d2), novPath)
			if rec.Code != tc.code || strings.Contains(rec.Body.String(), `"saved"`) {
				t.Fatalf("%d %s", rec.Code, rec.Body.String())
			}
		})
	}
}

// A failed save is logged at error level; the request still succeeds.
func TestWriteFailureIsLoggedAndRequestSucceeds(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permissions are not enforced for root")
	}
	_, _, d, _ := completeSetup(t)
	log, hook := newTestLogger()
	d.Log = log
	dir := t.TempDir()
	st, err := storage.Open(dir, logrus.New())
	if err != nil {
		t.Fatal(err)
	}
	st.SaveSettings(storage.Settings{Enabled: true})
	d.Store = st
	if err := os.Chmod(filepath.Join(dir, "homes"), 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(filepath.Join(dir, "homes"), 0o700) })
	rec := get(t, NewRouter(d), novPath)
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	found := false
	for _, e := range hook.AllEntries() {
		if e.Level == logrus.ErrorLevel && strings.Contains(e.Message, "could not save") {
			found = true
		}
	}
	if !found {
		t.Fatal("no error log for failed save")
	}
}

// A settled file whose response cannot be read is set aside and the month is
// fetched live (and saved again) instead of failing every time.
func TestUnreadableSettledResponseIsSetAside(t *testing.T) {
	ft, _, d, _ := completeSetup(t)
	log, hook := newTestLogger()
	d.Log = log
	dir := t.TempDir()
	st, err := storage.Open(dir, logrus.New())
	if err != nil {
		t.Fatal(err)
	}
	st.SaveSettings(storage.Settings{Enabled: true})
	d.Store = st
	if err := st.WriteMonth(storage.Month{Home: "h1", Month: "2026-11", FetchedAt: time.Now(), Settled: true, Response: json.RawMessage(`[1,2]`)}); err != nil {
		t.Fatal(err)
	}
	before := ft.dataCalls
	var r srcResp
	rec := get(t, NewRouter(d), novPath)
	decode(t, rec.Body.String(), &r)
	if rec.Code != 200 || r.Source.Kind != "live" || ft.dataCalls == before {
		t.Fatalf("%d %+v", rec.Code, r.Source)
	}
	m, ok := st.ReadMonth("h1", "2026-11")
	if !ok || !strings.Contains(string(m.Response), `"consumption"`) {
		t.Fatal("not saved again")
	}
	matches, _ := filepath.Glob(filepath.Join(dir, "homes", "h1", "2026-11.json.corrupt"))
	if len(matches) != 1 {
		t.Fatal("bad file not set aside")
	}
	warned := false
	for _, e := range hook.AllEntries() {
		if e.Level == logrus.WarnLevel && strings.Contains(e.Message, "set aside") {
			warned = true
		}
	}
	if !warned {
		t.Fatal("no warning")
	}
}
