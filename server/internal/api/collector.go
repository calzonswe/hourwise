package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/calzonswe/off-peak/server/internal/period"
	"github.com/calzonswe/off-peak/server/internal/storage"
	"github.com/calzonswe/off-peak/server/internal/tibber"
)

const (
	collectorFirstDelay = 30 * time.Second
	collectorInterval   = time.Hour
	collectorPause      = 10 * time.Second
)

// CollectorStatus is what the UI shows about the background collector.
type CollectorStatus struct {
	Downloading *Progress  `json:"downloading"`
	LastUpdate  *time.Time `json:"lastUpdate"`
	LastError   *PassError `json:"lastError"`
	WriteError  string     `json:"writeError,omitempty"`
}

// Progress counts months fetched during the running pass. Total is nil while
// the start of the history is not yet known.
type Progress struct {
	Done  int  `json:"done"`
	Total *int `json:"total"`
}

// PassError describes why the last pass ended early and when the next
// automatic attempt happens.
type PassError struct {
	At      time.Time `json:"at"`
	Code    string    `json:"code"`
	RetryAt time.Time `json:"retryAt"`
}

func realSleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// RunCollector downloads history and keeps unsettled months fresh until ctx
// is done. The first pass starts after a short delay, then hourly, or at once
// when Wake is called.
func (s *Server) RunCollector(ctx context.Context) {
	h := s.h
	wait := func(d time.Duration) bool {
		t := time.NewTimer(d)
		defer t.Stop()
		select {
		case <-ctx.Done():
			return false
		case <-t.C:
		case <-h.wake:
		}
		return true
	}
	if !wait(collectorFirstDelay) {
		return
	}
	for {
		if h.storageOn() {
			if err := h.collectPass(ctx); err != nil && ctx.Err() == nil {
				h.d.Log.Warnf("storage update stopped: %v", err)
			}
		}
		if !wait(collectorInterval) {
			return
		}
	}
}

// Wake starts a pass now. It never blocks.
func (s *Server) Wake() {
	select {
	case s.h.wake <- struct{}{}:
	default:
	}
}

func (h *handlers) collectorStatus() CollectorStatus {
	h.colMu.Lock()
	defer h.colMu.Unlock()
	st := h.col
	if st.Downloading != nil {
		p := *st.Downloading
		if p.Total != nil {
			n := *p.Total
			p.Total = &n
		}
		st.Downloading = &p
	}
	if st.LastUpdate != nil {
		t := *st.LastUpdate
		st.LastUpdate = &t
	}
	if st.LastError != nil {
		e := *st.LastError
		st.LastError = &e
	}
	return st
}

func (h *handlers) setDownloading(done int, total *int) {
	h.colMu.Lock()
	h.col.Downloading = &Progress{Done: done, Total: total}
	h.colMu.Unlock()
}

// shiftMonth moves "YYYY-MM" by delta months.
func shiftMonth(ym string, delta int) string {
	var y, m int
	fmt.Sscanf(ym, "%d-%d", &y, &m)
	n := y*12 + (m - 1) + delta
	return fmt.Sprintf("%04d-%02d", n/12, n%12+1)
}

func monthIndex(ym string) int {
	var y, m int
	fmt.Sscanf(ym, "%d-%d", &y, &m)
	return y*12 + (m - 1)
}

func errorCode(err error) string {
	var ue upstreamError
	switch {
	case errors.Is(err, tibber.ErrRateLimited):
		return "rate_limited"
	case errors.Is(err, tibber.ErrUnauthorized):
		return "token_rejected"
	case errors.As(err, &ue):
		return "tibber_unreachable"
	}
	return "internal"
}

func (h *handlers) pause(ctx context.Context) error {
	if h.sleep == nil {
		return realSleep(ctx, collectorPause)
	}
	return h.sleep(ctx, collectorPause)
}

// responseHasConsumption reports whether a month response holds any reading.
func responseHasConsumption(b []byte) (bool, error) {
	var r periodResponse
	if err := json.Unmarshal(b, &r); err != nil {
		return false, err
	}
	return hasConsumption(r), nil
}

// collectPass runs one pass. It does nothing when storage is off. A Tibber
// error ends the pass and is recorded in the status.
func (h *handlers) collectPass(ctx context.Context) error {
	if !h.storageOn() {
		return nil
	}
	if now := h.d.Now(); h.tibberDown.active(now) {
		// Tibber just failed as unreachable: skip quietly (the outage was
		// already logged) and try again at the next hourly tick.
		h.colMu.Lock()
		h.col.Downloading = nil
		h.col.LastError = &PassError{At: now, Code: "tibber_unreachable", RetryAt: now.Add(collectorInterval)}
		h.colMu.Unlock()
		return nil
	}
	h.d.Log.Info("storage update started")
	fetched, skipped := 0, 0
	err := h.runPass(ctx, &fetched, &skipped)
	now := h.d.Now()
	if errors.Is(err, errWriteStopped) {
		h.colMu.Lock()
		h.col.Downloading = nil
		h.colMu.Unlock()
		h.d.Log.Warn("storage update stopped: saving to disk failed (see the error above); next try in an hour")
		return nil
	}
	if errors.Is(err, errSwitchedOff) {
		h.colMu.Lock()
		h.col.Downloading = nil
		h.colMu.Unlock()
		h.d.Log.Info("storage update stopped: storage switched off")
		return nil
	}
	if err != nil {
		h.colMu.Lock()
		h.col.Downloading = nil
		if ctx.Err() == nil {
			h.col.LastError = &PassError{At: now, Code: errorCode(err), RetryAt: now.Add(collectorInterval)}
		}
		h.colMu.Unlock()
		return err
	}
	h.colMu.Lock()
	h.col.LastError = nil
	h.col.LastUpdate = &now
	h.col.Downloading = nil
	h.colMu.Unlock()
	h.d.Log.Infof("storage update finished: %d months fetched, %d already saved", fetched, skipped)
	return nil
}

func (h *handlers) runPass(ctx context.Context, fetched, skipped *int) error {
	// Only Tibber's own list: there is nothing to download while it is down.
	homes, err := h.liveHomes(ctx)
	if err != nil {
		return err
	}
	now := h.d.Now()
	current := now.In(period.Stockholm).Format("2006-01")
	h.colMu.Lock()
	h.passFails = h.writeFails
	h.colMu.Unlock()
	for _, home := range homes {
		if !storage.ValidHomeID(home.ID) {
			continue
		}
		if err := h.collectHome(ctx, home, current, fetched, skipped); err != nil {
			return err
		}
	}
	return nil
}

// fetchMonth runs the normal month flow and returns the response.
func (h *handlers) fetchMonth(ctx context.Context, home tibber.Home, ym string) ([]byte, error) {
	p, err := period.Month(ym, h.d.Now())
	if err != nil {
		return nil, err
	}
	return h.monthResponse(ctx, home, p, "period:"+home.ID+":"+p.Label)
}

// canContinue is checked before each month: switching storage off or
// shutting down stops the pass at the month boundary.
func (h *handlers) canContinue(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !h.storageOn() {
		return errSwitchedOff
	}
	return nil
}

// errSwitchedOff ends a pass quietly; it is not a failure.
var errSwitchedOff = errors.New("storage switched off")

// errWriteStopped ends a pass after a failed save: the job stops writing
// until the next pass. It is shown as writeError, not as a Tibber error.
var errWriteStopped = errors.New("saving to disk failed")

// writeFailedThisPass is true when a save failed since the pass started.
func (h *handlers) writeFailedThisPass() bool {
	h.colMu.Lock()
	defer h.colMu.Unlock()
	return h.writeFails != h.passFails
}

func (h *handlers) collectHome(ctx context.Context, home tibber.Home, current string, fetched, skipped *int) error {
	now := h.d.Now()
	// Step 1: keep unsettled months fresh.
	refresh := []string{current}
	if prev := shiftMonth(current, -1); prevStillOpen(prev, now) {
		refresh = append(refresh, prev)
	}
	saved, err := h.d.Store.SavedMonths(home.ID)
	if err != nil {
		return err
	}
	handled := map[string]bool{current: true, shiftMonth(current, -1): len(refresh) == 2}
	settled := map[string]bool{}
	for _, m := range saved {
		if m.Settled {
			settled[m.Month] = true
			continue
		}
		if !handled[m.Month] {
			refresh = append(refresh, m.Month)
			handled[m.Month] = true
		}
	}
	for _, ym := range refresh {
		if err := h.canContinue(ctx); err != nil {
			return err
		}
		if _, err := h.fetchMonth(ctx, home, ym); err != nil {
			return err
		}
		if h.writeFailedThisPass() {
			return errWriteStopped
		}
		if err := h.pause(ctx); err != nil {
			return err
		}
	}

	// Step 2: history, newest to oldest.
	first := h.settings().FirstEmptyMonth[home.ID]
	var total *int
	if first != "" {
		n := 0
		for ym := shiftMonth(current, -1); ym > first; ym = shiftMonth(ym, -1) {
			if !settled[ym] && !handled[ym] {
				n++
			}
		}
		total = &n
	}
	done := 0
	for ym := shiftMonth(current, -1); first == "" || ym > first; ym = shiftMonth(ym, -1) {
		if err := h.canContinue(ctx); err != nil {
			return err
		}
		if settled[ym] || handled[ym] {
			*skipped++
			continue
		}
		h.setDownloading(done, total)
		b, err := h.fetchMonth(ctx, home, ym)
		if errors.Is(err, period.ErrBadMonth) {
			return nil // before the earliest supported month
		}
		if err != nil {
			return err
		}
		if h.writeFailedThisPass() {
			return errWriteStopped
		}
		ok, err := responseHasConsumption(b)
		if err != nil {
			return err
		}
		// Pace every upstream fetch, also the one that found the end.
		if err := h.pause(ctx); err != nil {
			return err
		}
		if !ok {
			h.saveFirstEmpty(home.ID, ym)
			return nil
		}
		*fetched++
		done++
		h.setDownloading(done, total)
	}
	return nil
}

// prevStillOpen is true while the previous month may still be corrected.
func prevStillOpen(prev string, now time.Time) bool {
	p, err := period.Month(prev, now)
	if err != nil {
		return false
	}
	return now.Before(p.To.Add(settleWindow))
}

// saveFirstEmpty remembers where the history starts, merged with the current
// settings so the on/off switch is kept. A failure is a disk problem, not a
// Tibber problem: it is logged and shown as a write error.
func (h *handlers) saveFirstEmpty(home, ym string) {
	h.stMu.Lock()
	defer h.stMu.Unlock()
	next := h.st
	next.FirstEmptyMonth = map[string]string{}
	for k, v := range h.st.FirstEmptyMonth {
		next.FirstEmptyMonth[k] = v
	}
	next.FirstEmptyMonth[home] = ym
	if err := h.d.Store.SaveSettings(next); err != nil {
		h.d.Log.Errorf("could not save storage settings: %v", err)
		h.recordWriteError(err)
		return
	}
	h.st = next
}
