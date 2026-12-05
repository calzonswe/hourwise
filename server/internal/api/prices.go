package api

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/calzonswe/hourwise/server/internal/period"
	"github.com/calzonswe/hourwise/server/internal/series"
	"github.com/calzonswe/hourwise/server/internal/tibber"
	"github.com/gin-gonic/gin"
)

type pricesResponse struct {
	Day        string         `json:"day"`
	Resolution string         `json:"resolution"`
	Prices     []series.Price `json:"prices"`
}

// dayPrices returns one day of 15-minute prices for the Day chart. They are
// only for show (the calculation uses the hourly prices of the month), so
// they are kept in memory and never saved to disk. A day before yesterday
// is final and cached until restart; yesterday and today for an hour.
func (h *handlers) dayPrices(c *gin.Context) {
	p, err := period.Day(c.Query("day"), h.d.Now())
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

	key := "prices15:" + home.ID + ":" + p.Label
	b, err := h.fetchOnce(ctx, key, func() ([]byte, time.Duration, error) {
		count := int(p.To.Sub(p.From) / tibber.QuarterHourly.Step())
		prices, err := h.tibberPrices(ctx, home.ID, p.From, count, tibber.QuarterHourly)
		if err != nil {
			return nil, 0, upstreamError{err}
		}
		prices = series.Within(prices, func(x series.Price) time.Time { return x.Start }, p.From, p.To)
		ttl := time.Duration(0) // until restart
		if p.Partial || len(prices) < count {
			ttl = time.Hour
		}
		b, err := json.Marshal(pricesResponse{Day: p.Label, Resolution: "PT15M", Prices: nonNil(prices)})
		return b, ttl, err
	})
	if err != nil {
		h.fail(c, err)
		return
	}
	c.Data(http.StatusOK, jsonContentType, b)
}
