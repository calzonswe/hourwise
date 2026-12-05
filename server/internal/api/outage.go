package api

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/series"
	"github.com/calzonswe/off-peak/server/internal/tibber"
)

// outageLatch is how long a service that just failed as unreachable is left
// alone. Without it every request during an outage waits for the full HTTP
// timeout (15 s, plus a retry) before it falls back to saved data.
const outageLatch = 2 * time.Minute

var (
	errTibberDown = errors.New("tibber unreachable (not asked again until the outage latch ends)")
	errEsettDown  = errors.New("esett unreachable (not asked again until the outage latch ends)")
)

// outage remembers that a service was unreachable. While active, calls to it
// are skipped and fail at once. down stays true from the first failure until
// a success, so one outage gives one warning and one recovery line, even
// when the latch runs out and is started again several times.
type outage struct {
	mu    sync.Mutex
	until time.Time
	down  bool
}

// active is true while calls should be skipped.
func (o *outage) active(now time.Time) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	return now.Before(o.until)
}

// failed (re)starts the latch and reports whether this begins a new outage.
func (o *outage) failed(now time.Time) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.until = now.Add(outageLatch)
	started := !o.down
	o.down = true
	return started
}

// recovered clears the latch and reports whether an outage just ended.
func (o *outage) recovered() bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.until = time.Time{}
	ended := o.down
	o.down = false
	return ended
}

// The latch is only recorded and honoured while storage is on: with storage
// off there is no saved data to fall back on, so every request (and "Try
// again") must reach Tibber and eSett at once, as before.

// tibberCall runs one Tibber request through the latch.
func (h *handlers) tibberCall(ctx context.Context, call func() error) error {
	if h.storageOn() && h.tibberDown.active(h.d.Now()) {
		return errTibberDown
	}
	err := call()
	h.noteTibber(ctx, err)
	return err
}

// noteTibber updates the latch from the result of a Tibber request. Token
// problems, rate limits and cancelled requests are not outages.
func (h *handlers) noteTibber(ctx context.Context, err error) {
	switch {
	case err == nil:
		if h.tibberDown.recovered() {
			h.d.Log.Info("tibber reachable again")
		}
	case ctx.Err() != nil,
		errors.Is(err, context.Canceled),
		errors.Is(err, tibber.ErrUnauthorized),
		errors.Is(err, tibber.ErrNoToken),
		errors.Is(err, tibber.ErrRateLimited):
	case !h.storageOn():
	default:
		if h.tibberDown.failed(h.d.Now()) {
			h.d.Log.Warnf("tibber unreachable; using saved data for 2 minutes (%v)", err)
		}
	}
}

func (h *handlers) tibberHomes(ctx context.Context) ([]tibber.Home, error) {
	var homes []tibber.Home
	err := h.tibberCall(ctx, func() (err error) {
		homes, err = h.d.Tibber.Homes(ctx)
		return err
	})
	return homes, err
}

func (h *handlers) tibberConsumption(ctx context.Context, homeID string, from time.Time, count int, res tibber.Resolution) ([]series.Consumption, error) {
	var c []series.Consumption
	err := h.tibberCall(ctx, func() (err error) {
		c, err = h.d.Tibber.Consumption(ctx, homeID, from, count, res)
		return err
	})
	return c, err
}

func (h *handlers) tibberPrices(ctx context.Context, homeID string, from time.Time, count int, res tibber.Resolution) ([]series.Price, error) {
	var p []series.Price
	err := h.tibberCall(ctx, func() (err error) {
		p, err = h.d.Tibber.Prices(ctx, homeID, from, count, res)
		return err
	})
	return p, err
}

// esettProfile runs one eSett request through the latch. "Nothing published",
// an unknown area and a rate limit are answers, not outages.
func (h *handlers) esettProfile(ctx context.Context, priceArea, gridArea string, from, to time.Time) ([]series.Profile, time.Duration, error) {
	if h.storageOn() && h.esettDown.active(h.d.Now()) {
		return nil, 0, errEsettDown
	}
	profile, step, err := h.d.Esett.Profile(ctx, priceArea, gridArea, from, to)
	switch {
	case err == nil:
		if h.esettDown.recovered() {
			h.d.Log.Info("esett reachable again")
		}
	case ctx.Err() != nil,
		errors.Is(err, context.Canceled),
		errors.Is(err, esett.ErrNotPublished),
		errors.Is(err, esett.ErrUnknownArea),
		errors.Is(err, esett.ErrRateLimited):
	case !h.storageOn():
	default:
		if h.esettDown.failed(h.d.Now()) {
			h.d.Log.Warnf("esett unreachable; load profiles skipped for 2 minutes (%v)", err)
		}
	}
	return profile, step, err
}

// clearOutages ends both latches quietly; used when storage is switched off.
func (h *handlers) clearOutages() {
	h.tibberDown.recovered()
	h.esettDown.recovered()
}
