// Package esett fetches the load profile (the average household consumption
// pattern) for a grid area from eSett's open data API.
package esett

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"time"

	"github.com/calzonswe/off-peak/server/internal/series"
)

const DefaultEndpoint = "https://api.opendata.esett.com"

var (
	ErrNotPublished = errors.New("esett profile not published")
	ErrUnknownArea  = errors.New("unknown price area")
)

// mba maps Swedish price areas to their eSett market balance area codes.
var mba = map[string]string{
	"SE1": "10Y1001A1001A44P",
	"SE2": "10Y1001A1001A45N",
	"SE3": "10Y1001A1001A46L",
	"SE4": "10Y1001A1001A47J",
}

type Client struct {
	endpoint string
	http     *http.Client
}

func New(endpoint string) *Client {
	return &Client{endpoint: endpoint, http: &http.Client{Timeout: 15 * time.Second}}
}

// Profile returns the profile values and the time step between them.
func (c *Client) Profile(ctx context.Context, priceArea, gridArea string, from, to time.Time) ([]series.Profile, time.Duration, error) {
	code, ok := mba[priceArea]
	if !ok {
		return nil, 0, fmt.Errorf("%w: %q", ErrUnknownArea, priceArea)
	}
	q := url.Values{}
	q.Set("start", iso(from))
	q.Set("end", iso(to))
	q.Set("mba", code)
	q.Set("mga", gridArea)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.endpoint+"/EXP18/LoadProfile?"+q.Encode(), nil)
	if err != nil {
		return nil, 0, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, 0, fmt.Errorf("esett request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("esett returned HTTP %d", resp.StatusCode)
	}

	var rows []struct {
		Timestamp string   `json:"timestamp"`
		Quantity  *float64 `json:"quantity"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 32<<20)).Decode(&rows); err != nil {
		return nil, 0, fmt.Errorf("esett sent invalid JSON: %w", err)
	}

	out := []series.Profile{}
	for _, r := range rows {
		if r.Quantity == nil {
			continue
		}
		t, err := parseTime(r.Timestamp)
		if err != nil {
			return nil, 0, fmt.Errorf("esett timestamp %q: %w", r.Timestamp, err)
		}
		out = append(out, series.Profile{Start: t, Value: math.Abs(*r.Quantity)})
	}
	if len(out) == 0 {
		return nil, 0, ErrNotPublished
	}
	step := time.Hour
	if len(out) >= 2 && out[1].Start.Sub(out[0].Start) > 0 {
		step = out[1].Start.Sub(out[0].Start)
	}
	return out, step, nil
}

func iso(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }

// parseTime accepts RFC 3339 with or without a zone; no zone means UTC.
func parseTime(s string) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t, nil
	}
	return time.ParseInLocation("2006-01-02T15:04:05", s, time.UTC)
}
