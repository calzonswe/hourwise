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
	"sort"
	"time"

	"github.com/calzonswe/hourwise/server/internal/period"
	"github.com/calzonswe/hourwise/server/internal/series"
)

const DefaultEndpoint = "https://api.opendata.esett.com"

var (
	ErrNotPublished = errors.New("esett profile not published")
	ErrUnknownArea  = errors.New("unknown price area")
	ErrRateLimited  = errors.New("esett rate limited")
)

// mba maps Swedish price areas to their eSett market balance area codes.
var mba = map[string]string{
	"SE1": "10Y1001A1001A44P",
	"SE2": "10Y1001A1001A45N",
	"SE3": "10Y1001A1001A46L",
	"SE4": "10Y1001A1001A47J",
}

type Client struct {
	endpoint   string
	http       *http.Client
	RetryDelay time.Duration
}

func New(endpoint string) *Client {
	return &Client{endpoint: endpoint, http: &http.Client{Timeout: 15 * time.Second}, RetryDelay: 2 * time.Second}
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

	resp, err := c.get(ctx, c.endpoint+"/EXP18/LoadProfile?"+q.Encode())
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, 0, fmt.Errorf("esett returned HTTP %d", resp.StatusCode)
	}

	var rows []struct {
		Timestamp    string   `json:"timestamp"`
		TimestampUTC string   `json:"timestampUTC"`
		Quantity     *float64 `json:"quantity"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 32<<20)).Decode(&rows); err != nil {
		return nil, 0, fmt.Errorf("esett sent invalid JSON: %w", err)
	}

	out := []series.Profile{}
	for _, r := range rows {
		if r.Quantity == nil {
			continue
		}
		// timestampUTC is unambiguous; "timestamp" is Swedish local time
		// without a zone and repeats 02:00 on the autumn clock change.
		raw := r.TimestampUTC
		if raw == "" {
			raw = r.Timestamp
		}
		t, err := parseTime(raw)
		if err != nil {
			return nil, 0, fmt.Errorf("esett timestamp %q: %w", raw, err)
		}
		out = append(out, series.Profile{Start: t, Value: math.Abs(*r.Quantity)})
	}
	if len(out) == 0 {
		return nil, 0, ErrNotPublished
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Start.Before(out[j].Start) })
	// The step is the smallest gap between consecutive points; gaps from
	// dropped null rows are larger and therefore ignored.
	step := time.Duration(0)
	for i := 1; i < len(out); i++ {
		if d := out[i].Start.Sub(out[i-1].Start); d > 0 && (step == 0 || d < step) {
			step = d
		}
	}
	if step == 0 {
		step = time.Hour
	}
	return out, step, nil
}

// get performs the request, retrying once after RetryDelay on HTTP 429. The
// caller closes the body of a returned response.
func (c *Client) get(ctx context.Context, u string) (*http.Response, error) {
	for attempt := 0; ; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return nil, err
		}
		resp, err := c.http.Do(req)
		if err != nil {
			return nil, fmt.Errorf("esett request failed: %w", err)
		}
		if resp.StatusCode != http.StatusTooManyRequests {
			return resp, nil
		}
		resp.Body.Close()
		if attempt > 0 {
			return nil, ErrRateLimited
		}
		select {
		case <-time.After(c.RetryDelay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func iso(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000Z") }

// parseTime accepts RFC 3339 with or without a zone; no zone means UTC.
func parseTime(s string) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t, nil
	}
	// No zone given: eSett means Swedish local time.
	return time.ParseInLocation("2006-01-02T15:04:05", s, period.Stockholm)
}
