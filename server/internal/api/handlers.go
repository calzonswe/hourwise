package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/calzonswe/off-peak/server/internal/period"
	"github.com/calzonswe/off-peak/server/internal/series"
	"github.com/calzonswe/off-peak/server/internal/tibber"
	"github.com/gin-gonic/gin"
)

const jsonContentType = "application/json; charset=utf-8"

type handlers struct{ d Deps }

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
	Gaps             []string             `json:"gaps"`
}

func (h *handlers) status(c *gin.Context) {
	resp := statusResponse{TokenConfigured: h.d.TokenConfigured, Version: h.d.Version}
	if h.d.TokenConfigured {
		_, err := h.loadHomes(c.Request.Context())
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
	if b, ok := h.d.Cache.Get(key); ok {
		c.Data(http.StatusOK, jsonContentType, b)
		return
	}

	resp, err := h.buildPeriod(ctx, *home, p)
	if err != nil {
		h.fail(c, err)
		return
	}
	b, err := json.Marshal(resp)
	if err != nil {
		h.fail(c, err)
		return
	}
	// Complete past periods are kept until restart (ttl 0). The current
	// month, last32 and periods without a profile are refreshed hourly.
	ttl := time.Duration(0)
	if p.Partial || !resp.ProfileAvailable {
		ttl = time.Hour
	}
	h.d.Cache.Set(key, b, ttl)
	c.Data(http.StatusOK, jsonContentType, b)
}

func (h *handlers) buildPeriod(ctx context.Context, home tibber.Home, p period.Period) (periodResponse, error) {
	res := h.d.Resolution
	count := p.Hours() * int(time.Hour/res.Step())

	consumption, err := h.d.Tibber.Consumption(ctx, home.ID, p.From, count, res)
	if err != nil {
		return periodResponse{}, err
	}
	prices, err := h.d.Tibber.Prices(ctx, home.ID, p.From, count, res)
	if err != nil {
		return periodResponse{}, err
	}

	// Any eSett error means "profile unavailable": the user still gets their own data.
	profileAvailable := true
	profile, profileStep, err := h.d.Esett.Profile(ctx, home.PriceArea, home.GridArea, p.From, p.To)
	if err != nil {
		h.d.Log.Warnf("esett profile missing for %s %s: %v", home.GridArea, p.Label, err)
		profileAvailable, profile, profileStep = false, nil, 0
	}

	aligned, err := series.Align(consumption, res.Step(), prices, res.Step(), profile, profileStep)
	if err != nil {
		return periodResponse{}, err
	}

	days := p.CompleteDays(h.d.Now())
	gaps := series.MissingDays(days, aligned.Consumption, period.Stockholm)
	if len(gaps) > 0 {
		h.d.Log.Infof("period has gaps: %v", gaps)
	}

	return periodResponse{
		Period:           periodInfo{From: p.From, To: p.To, Label: p.Label, Partial: p.Partial, ExpectedDays: len(days)},
		Resolution:       series.ResolutionName(aligned.Step),
		Consumption:      nonNil(aligned.Consumption),
		Prices:           nonNil(aligned.Prices),
		Profile:          nonNil(aligned.Profile),
		ProfileAvailable: profileAvailable,
		Gaps:             nonNil(gaps),
	}, nil
}

func (h *handlers) loadHomes(ctx context.Context) ([]tibber.Home, error) {
	if b, ok := h.d.Cache.Get("homes"); ok {
		var homes []tibber.Home
		if json.Unmarshal(b, &homes) == nil {
			return homes, nil
		}
	}
	homes, err := h.d.Tibber.Homes(ctx)
	if err != nil {
		return nil, err
	}
	if b, err := json.Marshal(homes); err == nil {
		h.d.Cache.Set("homes", b, 5*time.Minute)
	}
	return homes, nil
}

// fail maps an upstream error to an error code. Raw error text goes to the
// log only, never to the browser.
func (h *handlers) fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, tibber.ErrNoToken):
		h.d.Log.Error(`tibber token not set – see README "Setup"`)
		c.JSON(http.StatusServiceUnavailable, apiError{Error: "token_missing"})
	case errors.Is(err, tibber.ErrUnauthorized):
		h.d.Log.Error("tibber rejected token (401)")
		c.JSON(http.StatusUnauthorized, apiError{Error: "token_rejected"})
	case errors.Is(err, tibber.ErrRateLimited):
		h.d.Log.Warn("tibber rate limited, retried")
		c.JSON(http.StatusServiceUnavailable, apiError{Error: "rate_limited"})
	default:
		h.d.Log.Warnf("tibber request failed: %v", err)
		c.JSON(http.StatusBadGateway, apiError{Error: "tibber_unreachable"})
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
