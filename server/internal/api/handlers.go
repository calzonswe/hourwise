package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/calzonswe/hourwise/server/internal/esett"
	"github.com/calzonswe/hourwise/server/internal/period"
	"github.com/calzonswe/hourwise/server/internal/series"
	"github.com/calzonswe/hourwise/server/internal/storage"
	"github.com/calzonswe/hourwise/server/internal/tibber"
	"github.com/gin-gonic/gin"
)

const jsonContentType = "application/json; charset=utf-8"

type handlers struct {
	d      Deps
	flight flight

	stMu sync.Mutex // guards st
	st   storage.Settings

	colMu      sync.Mutex // guards col and writeFails
	col        CollectorStatus
	writeFails int           // counts failed saves; the collector stops a pass when it grows
	passFails  int           // writeFails when the running pass started
	wake       chan struct{} // buffered 1: asks the collector to start a pass now
	// sleep pauses between months; tests replace it.
	sleep func(ctx context.Context, d time.Duration) error
	// onEnable runs after storage is switched on; the Server sets it to Wake.
	onEnable func()

	homesMu   sync.Mutex    // guards lastHomes
	lastHomes []tibber.Home // last list Tibber returned (or derived from saved folders); outlives the 5-min cache

	tibberDown outage // skips Tibber calls for a while after it was unreachable
	esettDown  outage // the same for eSett
}

type statusResponse struct {
	TokenConfigured bool   `json:"tokenConfigured"`
	TokenValid      *bool  `json:"tokenValid"`
	Version         string `json:"version"`
}

type periodInfo struct {
	From         time.Time `json:"from"`
	To           time.Time `json:"to"`
	Label        string    `json:"label"`
	Partial      bool      `json:"partial"`
	ExpectedDays int       `json:"expectedDays"`
}

type periodResponse struct {
	Period           periodInfo           `json:"period"`
	Resolution       string               `json:"resolution"`
	Consumption      []series.Consumption `json:"consumption"`
	Prices           []series.Price       `json:"prices"`
	Profile          []series.Profile     `json:"profile"`
	ProfileAvailable bool                 `json:"profileAvailable"`
	// ProfileCorrections lists eSett values replaced by SmoothSpikes.
	ProfileCorrections []series.Correction `json:"profileCorrections"`
	Gaps               []string            `json:"gaps"`
	Source             source              `json:"source"`
}

// source tells the browser where a period came from: "live" (just fetched),
// "saved-settled" (a finished month read from disk) or "saved" (a fallback
// from disk because live data was unavailable).
type source struct {
	Kind    string     `json:"kind"`
	SavedAt *time.Time `json:"savedAt,omitempty"`
	Reason  string     `json:"reason,omitempty"`
}

// noCache is a TTL for build results that must not be cached (saved fallbacks).
const noCache = -1 * time.Second

func (h *handlers) status(c *gin.Context) {
	resp := statusResponse{TokenConfigured: h.d.TokenConfigured, Version: h.d.Version}
	if h.d.TokenConfigured {
		// Ask Tibber itself: a saved home list must not claim the token is valid.
		_, err := h.liveHomes(c.Request.Context())
		switch {
		case err == nil:
			resp.TokenValid = boolPtr(true)
		case errors.Is(err, tibber.ErrUnauthorized):
			h.d.Log.Error("tibber rejected token (401)")
			resp.TokenValid = boolPtr(false)
		default:
			h.d.Log.Warnf("could not verify tibber token: %v", err)
		}
	}
	c.JSON(http.StatusOK, resp)
}

func (h *handlers) homes(c *gin.Context) {
	homes, err := h.loadHomes(c.Request.Context())
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, homes)
}

func (h *handlers) period(c *gin.Context) {
	month, rng := c.Query("month"), c.Query("range")
	var p period.Period
	var err error
	switch {
	case month != "" && rng == "":
		p, err = period.Month(month, h.d.Now())
	case month == "" && rng == "last32":
		p = period.Last32(h.d.Now())
	default:
		err = errors.New("give either month=YYYY-MM or range=last32")
	}
	if err != nil {
		h.badRequest(c, err.Error())
		return
	}

	ctx := c.Request.Context()
	homes, err := h.loadHomes(ctx)
	if err != nil {
		h.fail(c, err)
		return
	}
	var home *tibber.Home
	for i := range homes {
		if homes[i].ID == c.Query("home") {
			home = &homes[i]
		}
	}
	if home == nil {
		h.badRequest(c, "unknown home")
		return
	}

	key := "period:" + home.ID + ":" + p.Label
	if p.Label == "last32" {
		key += ":" + p.From.Format("2006-01-02")
	}
	b, err := h.monthResponse(ctx, *home, p, key)
	if err != nil {
		if saved, ok := h.savedFallback(*home, p, err); ok {
			c.Data(http.StatusOK, jsonContentType, saved)
			return
		}
		h.fail(c, err)
		return
	}
	c.Data(http.StatusOK, jsonContentType, b)
}

// settleWindow is how long after a month ends Tibber and eSett may still
// correct or add data. Until then the cached month is refreshed hourly.
const settleWindow = 72 * time.Hour

// finalAfter is when a saved month is treated as final even if it never
// became complete. Months before eSett profiles exist (before Nov 2023) never
// get a profile, so without this they would be downloaded again every hour.
const finalAfter = 30 * 24 * time.Hour

// settledOnDisk decides the Settled flag of a month file: complete (periodTTL
// 0) or old enough to be final. A month whose profile is missing because
// eSett failed (outage, error, bad answer) is never final, so the next pass
// retries it; only "eSett has nothing for this month" may become final.
func (h *handlers) settledOnDisk(p period.Period, ttl time.Duration, es esettResult) bool {
	return ttl == 0 || (es != esettFailed && !h.d.Now().Before(p.To.Add(finalAfter)))
}

// esettResult says how the eSett profile request went.
type esettResult int

const (
	esettOK       esettResult = iota // profile received
	esettNotAsked                    // no complete day to ask about
	esettNoData                      // eSett answered: nothing published (or area not covered)
	esettFailed                      // outage, error or unusable answer: try again later
)

// periodTTL decides how long a built period may be cached. 0 means "until
// restart", which is only safe for a settled, complete month. A profile slot
// of 0 means eSett (or a late grid operator) has not published that hour yet,
// so such a month is not complete; the 30-day rule in settledOnDisk still
// finalises it later.
func (h *handlers) periodTTL(p period.Period, resp periodResponse) time.Duration {
	slots := p.Hours() * int(time.Hour/stepOf(resp.Resolution))
	complete := !p.Partial &&
		!h.d.Now().Before(p.To.Add(settleWindow)) &&
		len(resp.Gaps) == 0 &&
		resp.ProfileAvailable &&
		len(resp.Profile) == len(resp.Consumption) &&
		len(resp.Profile) == slots &&
		!hasZeroProfile(resp.Profile)
	if complete {
		return 0
	}
	return time.Hour
}

// hasZeroProfile reports whether any profile slot is 0 (not yet published).
func hasZeroProfile(pr []series.Profile) bool {
	for _, x := range pr {
		if x.Value == 0 {
			return true
		}
	}
	return false
}

func stepOf(resolution string) time.Duration {
	if resolution == "PT15M" {
		return 15 * time.Minute
	}
	return time.Hour
}

// buildPeriod fetches and assembles a period live and says how the eSett
// request went.
func (h *handlers) buildPeriod(ctx context.Context, home tibber.Home, p period.Period) (periodResponse, esettResult, error) {
	res := h.d.Resolution
	count := p.Hours() * int(time.Hour/res.Step())

	consumption, err := h.tibberConsumption(ctx, home.ID, p.From, count, res)
	if err != nil {
		return periodResponse{}, esettNotAsked, upstreamError{err}
	}
	prices, err := h.tibberPrices(ctx, home.ID, p.From, count, res)
	if err != nil {
		return periodResponse{}, esettNotAsked, upstreamError{err}
	}
	if err := ctx.Err(); err != nil {
		return periodResponse{}, esettNotAsked, err
	}
	consumption = series.Within(consumption, func(x series.Consumption) time.Time { return x.Start }, p.From, p.To)
	prices = series.Within(prices, func(x series.Price) time.Time { return x.Start }, p.From, p.To)

	profile, profileStep, profileAvailable, es := h.loadProfile(ctx, home, p)
	if err := ctx.Err(); err != nil {
		return periodResponse{}, esettNotAsked, err
	}
	// Obvious publishing errors in the eSett profile are smoothed and every
	// change is reported, so the UI can say so (transparency).
	profile, corrections := series.SmoothSpikes(profile, period.Stockholm)
	for _, c := range corrections {
		h.d.Log.Infof("esett profile spike smoothed for %s at %s: %.3f -> %.3f", home.GridArea, c.Start.Format(time.RFC3339), c.Original, c.Replacement)
	}

	aligned, err := series.Align(consumption, res.Step(), prices, res.Step(), profile, profileStep)
	if err != nil {
		return periodResponse{}, esettNotAsked, err
	}

	days := p.CompleteDays(h.d.Now())
	gaps := series.MissingDays(days, aligned.Consumption, period.Stockholm)
	if len(gaps) > 0 {
		h.d.Log.Infof("period has gaps: %v", gaps)
	}

	return periodResponse{
		Period:             periodInfo{From: p.From, To: p.To, Label: p.Label, Partial: p.Partial, ExpectedDays: len(days)},
		Resolution:         series.ResolutionName(aligned.Step),
		Consumption:        nonNil(aligned.Consumption),
		Prices:             nonNil(aligned.Prices),
		Profile:            nonNil(aligned.Profile),
		ProfileAvailable:   profileAvailable,
		ProfileCorrections: corrections,
		Gaps:               nonNil(gaps),
		Source:             source{Kind: "live"},
	}, es, nil
}

// loadProfile asks eSett for the load profile. Any problem there means "profile
// unavailable": the user still gets their own data. A cancelled request is
// caught by the caller (ctx.Err) before anything is cached. The last result
// tells a real "nothing published" apart from a failed request.
func (h *handlers) loadProfile(ctx context.Context, home tibber.Home, p period.Period) ([]series.Profile, time.Duration, bool, esettResult) {
	// Never ask for the future: stop at the start of today (Stockholm).
	n := h.d.Now().In(period.Stockholm)
	today := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, period.Stockholm)
	end := p.To
	if today.Before(end) {
		end = today
	}
	if !p.From.Before(end) {
		h.d.Log.Infof("no complete day to ask eSett about for %s", p.Label)
		return nil, 0, false, esettNotAsked
	}
	profile, step, err := h.esettProfile(ctx, home.PriceArea, home.GridArea, p.From, end)
	if err != nil {
		h.d.Log.Warnf("esett profile missing for %s %s: %v", home.GridArea, p.Label, err)
		// An unknown area is a real answer only for an area Tibber gave us;
		// a home from the saved folders (outage fallback) has none.
		if errors.Is(err, esett.ErrNotPublished) || (errors.Is(err, esett.ErrUnknownArea) && home.PriceArea != "") {
			return nil, 0, false, esettNoData
		}
		return nil, 0, false, esettFailed
	}
	if len(profile) > 0 && step != 15*time.Minute && step != 30*time.Minute && step != time.Hour {
		h.d.Log.Warnf("esett profile has unsupported step %s", step)
		return nil, 0, false, esettFailed
	}
	return profile, step, true, esettOK
}

// upstreamError marks an error from a Tibber call, so fail() can tell an
// outage apart from a bug in our own code.
type upstreamError struct{ err error }

func (e upstreamError) Error() string { return e.err.Error() }
func (e upstreamError) Unwrap() error { return e.err }

// fetchOnce returns the cached value for key or builds it, letting only one
// request per key build at a time. Others wait and re-check the cache. Errors
// are never cached.
func (h *handlers) fetchOnce(ctx context.Context, key string, build func() ([]byte, time.Duration, error)) ([]byte, error) {
	for {
		if b, ok := h.d.Cache.Get(key); ok {
			return b, nil
		}
		wait, release := h.flight.acquire(key)
		if wait != nil {
			select {
			case <-wait:
				continue
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		// We are the leader. release also runs if build panics, so the key
		// can never stay stuck. Someone may have finished just before we
		// got here.
		defer release()
		if b, ok := h.d.Cache.Get(key); ok {
			return b, nil
		}
		b, ttl, err := build()
		if err == nil && ttl >= 0 {
			h.d.Cache.Set(key, b, ttl)
		}
		return b, err
	}
}

// flight tracks which keys are being built right now.
type flight struct {
	mu sync.Mutex
	m  map[string]chan struct{}
}

// acquire returns a channel to wait on if someone else is building key, or
// otherwise a release function the new leader must call when done.
func (f *flight) acquire(key string) (<-chan struct{}, func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if ch, ok := f.m[key]; ok {
		return ch, nil
	}
	if f.m == nil {
		f.m = map[string]chan struct{}{}
	}
	ch := make(chan struct{})
	f.m[key] = ch
	return nil, func() {
		f.mu.Lock()
		delete(f.m, key)
		f.mu.Unlock()
		close(ch)
	}
}

// liveHomes returns the home list from Tibber (cached for 5 minutes) and
// remembers it as the last good list.
func (h *handlers) liveHomes(ctx context.Context) ([]tibber.Home, error) {
	b, err := h.fetchOnce(ctx, "homes", func() ([]byte, time.Duration, error) {
		homes, err := h.tibberHomes(ctx)
		if err != nil {
			return nil, 0, upstreamError{err}
		}
		b, err := json.Marshal(homes)
		return b, 5 * time.Minute, err
	})
	if err != nil {
		return nil, err
	}
	var homes []tibber.Home
	if err := json.Unmarshal(b, &homes); err != nil {
		return nil, err
	}
	h.homesMu.Lock()
	h.lastHomes = homes
	h.homesMu.Unlock()
	return homes, nil
}

// loadHomes is liveHomes with a fallback for outages: when Tibber cannot be
// reached (or rate limits) and storage is on, it uses the last good list, or
// after a restart the homes that have saved months. Token problems and
// cancelled requests never fall back, so the setup screen still shows.
func (h *handlers) loadHomes(ctx context.Context) ([]tibber.Home, error) {
	homes, err := h.liveHomes(ctx)
	if err == nil || !h.storageOn() || !fallbackAllowed(err) {
		return homes, err
	}
	h.homesMu.Lock()
	last := h.lastHomes
	h.homesMu.Unlock()
	if last != nil {
		h.d.Log.Warnf("tibber home list unavailable (%v); using the last known list", err)
		return last, nil
	}
	ids, serr := h.d.Store.HomeIDs()
	if serr != nil {
		h.d.Log.Errorf("cannot list saved homes: %v", serr)
		return nil, err
	}
	if len(ids) == 0 {
		return nil, err
	}
	saved := make([]tibber.Home, 0, len(ids))
	for _, id := range ids {
		saved = append(saved, tibber.Home{ID: id})
	}
	h.d.Log.Warnf("tibber home list unavailable (%v); using the %d home(s) with saved data", err, len(saved))
	// Remember them so they are not derived again on every request; a real
	// list from Tibber replaces them (liveHomes).
	h.homesMu.Lock()
	if h.lastHomes == nil {
		h.lastHomes = saved
	}
	h.homesMu.Unlock()
	return saved, nil
}

// fallbackAllowed is true for outages (network, upstream, rate limit) but
// never for token problems or a cancelled request.
func fallbackAllowed(err error) bool {
	if errors.Is(err, context.Canceled) || errors.Is(err, tibber.ErrUnauthorized) || errors.Is(err, tibber.ErrNoToken) {
		return false
	}
	return errors.Is(err, tibber.ErrRateLimited) || errors.As(err, new(upstreamError))
}

// fail maps an upstream error to an error code. Raw error text goes to the
// log only, never to the browser.
func (h *handlers) fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, context.Canceled):
		h.d.Log.Info("client went away")
		c.AbortWithStatus(499)
	case errors.Is(err, tibber.ErrNoToken):
		h.d.Log.Error(`tibber token not set – see README "Setup"`)
		c.JSON(http.StatusServiceUnavailable, apiError{Error: "token_missing"})
	case errors.Is(err, tibber.ErrUnauthorized):
		h.d.Log.Error("tibber rejected token (401)")
		c.JSON(http.StatusUnauthorized, apiError{Error: "token_rejected"})
	case errors.Is(err, tibber.ErrRateLimited):
		h.d.Log.Warn("tibber rate limited, retried")
		c.JSON(http.StatusServiceUnavailable, apiError{Error: "rate_limited"})
	case errors.As(err, new(upstreamError)):
		h.d.Log.Warnf("tibber request failed: %v", err)
		c.JSON(http.StatusBadGateway, apiError{Error: "tibber_unreachable"})
	default:
		h.d.Log.Errorf("internal error: %v", err)
		c.JSON(http.StatusInternalServerError, apiError{Error: "internal"})
	}
}

func (h *handlers) badRequest(c *gin.Context, msg string) {
	h.d.Log.Warnf("bad request: %s", msg)
	c.JSON(http.StatusBadRequest, apiError{Error: "bad_request", Message: msg})
}

func boolPtr(b bool) *bool { return &b }

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

// monthResponse is the full flow for one period: cache, saved settled month,
// live build (saving the result), and the eSett-down keep-saved rule. Errors
// are returned to the caller, which may fall back to saved data.
func (h *handlers) monthResponse(ctx context.Context, home tibber.Home, p period.Period, key string) ([]byte, error) {
	isMonth := p.Label != "last32"
	b, err := h.fetchOnce(ctx, key, func() ([]byte, time.Duration, error) {
		on := h.storageOn() && isMonth
		var saved storage.Month
		var haveSaved bool
		if on {
			saved, haveSaved = h.d.Store.ReadMonth(home.ID, p.Label)
			if haveSaved && saved.Settled {
				b, err := withSource(saved.Response, source{Kind: "saved-settled"})
				if err == nil {
					return b, 0, nil
				}
				// Unusable content: set it aside and fetch live instead of
				// failing on every request.
				if serr := h.d.Store.SetAsideMonth(home.ID, p.Label); serr != nil {
					h.d.Log.Warnf("saved %s %s is unreadable (%v) and could not be set aside: %v; fetching live", home.ID, p.Label, err, serr)
				} else {
					h.d.Log.Warnf("saved %s %s is unreadable (%v); set aside as .corrupt, fetching live", home.ID, p.Label, err)
				}
				haveSaved = false
			}
		}
		resp, es, err := h.buildPeriod(ctx, home, p)
		if err != nil {
			return nil, 0, err
		}
		if on && (es == esettNoData || es == esettFailed) && haveSaved && savedHasProfile(saved) {
			at := saved.FetchedAt
			b, err := withSource(saved.Response, source{Kind: "saved", SavedAt: &at, Reason: "esett_unreachable"})
			return b, noCache, err
		}
		b, err := json.Marshal(resp)
		if err != nil {
			return nil, 0, err
		}
		ttl := h.periodTTL(p, resp)
		if on && hasConsumption(resp) {
			if err := h.d.Store.WriteMonth(storage.Month{Home: home.ID, Month: p.Label, FetchedAt: h.d.Now().UTC(), Settled: h.settledOnDisk(p, ttl, es), Response: b}); err != nil {
				h.d.Log.Errorf("could not save %s %s: %v", home.ID, p.Label, err)
				h.recordWriteError(err)
			} else {
				h.clearWriteError()
			}
		}
		return b, ttl, nil
	})
	if err == nil && isMonth && h.storageOn() {
		h.ensureSaved(home, p, b)
	}
	return b, err
}

// ensureSaved writes a month to disk when it came from the memory cache and
// no file exists yet: a live month viewed while storage was off, or a settled
// month read from disk earlier whose file was removed by "Delete saved data".
func (h *handlers) ensureSaved(home tibber.Home, p period.Period, b []byte) {
	var resp periodResponse
	if json.Unmarshal(b, &resp) != nil || !hasConsumption(resp) {
		return
	}
	kind := resp.Source.Kind
	if kind != "live" && kind != "saved-settled" {
		return
	}
	// Any existing file wins: unsettled files are updated only by live builds,
	// never by a possibly older cached response.
	if _, ok := h.d.Store.ReadMonth(home.ID, p.Label); ok {
		return
	}
	var settled bool
	if kind == "saved-settled" {
		// It was settled on disk; store it as stored responses are (live).
		live, err := withSource(b, source{Kind: "live"})
		if err != nil {
			h.d.Log.Errorf("could not re-save %s %s: %v", home.ID, p.Label, err)
			return
		}
		b, settled = live, true
	} else {
		// How eSett answered is not known for a cached response: without a
		// profile it is saved unsettled, so the next pass decides properly.
		es := esettOK
		if !resp.ProfileAvailable {
			es = esettFailed
		}
		settled = h.settledOnDisk(p, h.periodTTL(p, resp), es)
	}
	m := storage.Month{Home: home.ID, Month: p.Label, FetchedAt: h.d.Now().UTC(), Settled: settled, Response: b}
	if err := h.d.Store.WriteMonth(m); err != nil {
		h.d.Log.Errorf("could not save %s %s: %v", home.ID, p.Label, err)
		h.recordWriteError(err)
		return
	}
	h.clearWriteError()
}

// recordWriteError marks the storage status so the UI can show that saving
// to disk is failing. The detail is in the log, not in the status.
func (h *handlers) recordWriteError(err error) {
	h.colMu.Lock()
	h.col.WriteError = "write_failed"
	h.writeFails++
	h.colMu.Unlock()
}

// clearWriteError is called after a successful save.
func (h *handlers) clearWriteError() {
	h.colMu.Lock()
	h.col.WriteError = ""
	h.colMu.Unlock()
}

// withSource returns a saved response with only its source replaced.
func withSource(raw json.RawMessage, s source) ([]byte, error) {
	var r periodResponse
	if err := json.Unmarshal(raw, &r); err != nil {
		return nil, err
	}
	r.Source = s
	return json.Marshal(r)
}

func savedHasProfile(m storage.Month) bool {
	var r periodResponse
	if err := json.Unmarshal(m.Response, &r); err != nil {
		return false
	}
	return r.ProfileAvailable
}

func hasConsumption(r periodResponse) bool {
	for _, c := range r.Consumption {
		if c.KWh != nil {
			return true
		}
	}
	return false
}

// savedFallback serves saved data when Tibber is unreachable or rate limiting.
// Token errors and cancelled requests never fall back.
func (h *handlers) savedFallback(home tibber.Home, p period.Period, err error) ([]byte, bool) {
	if !h.storageOn() {
		return nil, false
	}
	if !fallbackAllowed(err) {
		return nil, false
	}
	var reason string
	var ue upstreamError
	switch {
	case errors.Is(err, tibber.ErrRateLimited):
		reason = "rate_limited"
	case errors.As(err, &ue):
		reason = "tibber_unreachable"
	default:
		return nil, false
	}
	var b []byte
	var ok bool
	if p.Label == "last32" {
		b, ok = h.combineSaved(home, p, reason)
	} else if m, found := h.d.Store.ReadMonth(home.ID, p.Label); found {
		at := m.FetchedAt
		var werr error
		b, werr = withSource(m.Response, source{Kind: "saved", SavedAt: &at, Reason: reason})
		ok = werr == nil
		if werr != nil {
			h.d.Log.Errorf("saved %s %s is unreadable: %v", home.ID, p.Label, werr)
		}
	}
	if !ok {
		return nil, false
	}
	h.d.Log.Warnf("serving saved data for %s %s: %s", home.ID, p.Label, reason)
	return b, true
}

// combineSaved builds a last-32-days response from the saved months the range
// spans. It needs every one of them.
func (h *handlers) combineSaved(home tibber.Home, p period.Period, reason string) ([]byte, bool) {
	first := p.From.In(period.Stockholm)
	last := p.To.Add(-time.Nanosecond).In(period.Stockholm)
	var months []string
	for y, m := first.Year(), first.Month(); y < last.Year() || (y == last.Year() && m <= last.Month()); {
		months = append(months, time.Date(y, m, 1, 0, 0, 0, 0, period.Stockholm).Format("2006-01"))
		if m == time.December {
			y, m = y+1, time.January
		} else {
			m++
		}
	}
	out := periodResponse{
		Consumption:        []series.Consumption{},
		Prices:             []series.Price{},
		Profile:            []series.Profile{},
		ProfileCorrections: []series.Correction{},
		ProfileAvailable:   true,
	}
	var oldest time.Time
	for i, ym := range months {
		m, ok := h.d.Store.ReadMonth(home.ID, ym)
		if !ok {
			return nil, false
		}
		var r periodResponse
		if err := json.Unmarshal(m.Response, &r); err != nil {
			h.d.Log.Errorf("saved %s %s is unreadable: %v", home.ID, ym, err)
			return nil, false
		}
		if i == 0 || m.FetchedAt.Before(oldest) {
			oldest = m.FetchedAt
		}
		if i == 0 {
			out.Resolution = r.Resolution
		}
		out.ProfileAvailable = out.ProfileAvailable && r.ProfileAvailable
		out.Consumption = append(out.Consumption, series.Within(r.Consumption, func(x series.Consumption) time.Time { return x.Start }, p.From, p.To)...)
		out.Prices = append(out.Prices, series.Within(r.Prices, func(x series.Price) time.Time { return x.Start }, p.From, p.To)...)
		out.Profile = append(out.Profile, series.Within(r.Profile, func(x series.Profile) time.Time { return x.Start }, p.From, p.To)...)
		out.ProfileCorrections = append(out.ProfileCorrections, series.Within(r.ProfileCorrections, func(x series.Correction) time.Time { return x.Start }, p.From, p.To)...)
	}
	days := p.CompleteDays(h.d.Now())
	out.Gaps = nonNil(series.MissingDays(days, out.Consumption, period.Stockholm))
	out.Period = periodInfo{From: p.From, To: p.To, Label: p.Label, Partial: p.Partial, ExpectedDays: len(days)}
	out.Source = source{Kind: "saved", SavedAt: &oldest, Reason: reason}
	b, err := json.Marshal(out)
	if err != nil {
		h.d.Log.Errorf("cannot build saved %s %s: %v", home.ID, p.Label, err)
		return nil, false
	}
	return b, true
}
