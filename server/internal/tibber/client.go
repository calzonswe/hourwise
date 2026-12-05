// Package tibber talks to Tibber's GraphQL API with a personal access token.
// The token is only ever placed in the Authorization header.
package tibber

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/calzonswe/off-peak/server/internal/series"
	"github.com/sirupsen/logrus"
)

const DefaultEndpoint = "https://api.tibber.com/v1-beta/gql"

var (
	ErrNoToken      = errors.New("tibber token not set")
	ErrUnauthorized = errors.New("tibber rejected token")
	ErrRateLimited  = errors.New("tibber rate limited")
)

type Resolution string

const (
	Hourly        Resolution = "HOURLY"
	QuarterHourly Resolution = "QUARTER_HOURLY"
)

// Step is the duration of one data point.
func (r Resolution) Step() time.Duration {
	if r == QuarterHourly {
		return 15 * time.Minute
	}
	return time.Hour
}

type Home struct {
	ID        string `json:"id"`
	Address   string `json:"address"`
	PriceArea string `json:"priceArea"`
	GridArea  string `json:"gridArea"`
}

type Client struct {
	endpoint   string
	token      string
	http       *http.Client
	RetryDelay time.Duration
	log        logrus.FieldLogger
}

func New(endpoint, token string, log logrus.FieldLogger) *Client {
	return &Client{
		endpoint:   endpoint,
		token:      token,
		http:       &http.Client{Timeout: 15 * time.Second},
		RetryDelay: 2 * time.Second,
		log:        log,
	}
}

const homesQuery = `{ viewer { homes { id address { address1 postalCode city } meteringPointData { priceAreaCode gridAreaCode } } } }`

// The resolution is inserted with %s, but only after checking it against the
// two constants above; every user-influenced value goes in as a variable.
const consumptionQuery = `query Consumption($homeId: ID!, $after: String, $first: Int) {
  viewer { home(id: $homeId) { consumption(resolution: %s, after: $after, first: $first) {
    nodes { from consumption cost } } } } }`

const pricesQuery = `query Prices($homeId: ID!, $after: String, $first: Int) {
  viewer { home(id: $homeId) { currentSubscription {
    priceInfoRange(resolution: %s, after: $after, first: $first) { nodes { startsAt total } } } } } }`

func (c *Client) Homes(ctx context.Context) ([]Home, error) {
	var out struct {
		Viewer struct {
			Homes []struct {
				ID      string
				Address struct {
					Address1   string
					PostalCode string
					City       string
				}
				MeteringPointData *struct {
					PriceAreaCode string
					GridAreaCode  string
				}
			}
		}
	}
	if err := c.query(ctx, homesQuery, nil, &out); err != nil {
		return nil, err
	}
	homes := []Home{}
	for _, h := range out.Viewer.Homes {
		if h.MeteringPointData == nil || h.MeteringPointData.PriceAreaCode == "" || h.MeteringPointData.GridAreaCode == "" {
			c.log.Warnf("tibber home %s has incomplete metering point data, skipping it", h.ID)
			continue
		}
		parts := []string{}
		for _, p := range []string{h.Address.Address1, h.Address.City} {
			if p != "" {
				parts = append(parts, p)
			}
		}
		homes = append(homes, Home{
			ID:        h.ID,
			Address:   strings.Join(parts, ", "),
			PriceArea: h.MeteringPointData.PriceAreaCode,
			GridArea:  h.MeteringPointData.GridAreaCode,
		})
	}
	return homes, nil
}

// maxPage is Tibber's cap on items per request: 744 (31 days) for HOURLY and
// 672 (7 days) for QUARTER_HOURLY prices. Longer ranges are fetched in pages.
func (r Resolution) maxPage() int {
	if r == QuarterHourly {
		return 672
	}
	return 744
}

// paged splits count slots starting at from into requests no larger than
// Tibber's cap and joins the results in order. Pages are cut by time, not by
// the nodes returned, so a page with missing nodes cannot shift the next one.
func paged[T any](res Resolution, from time.Time, count int, fetch func(from time.Time, count int) ([]T, error)) ([]T, error) {
	var all []T
	for done := 0; done < count; {
		n := min(count-done, res.maxPage())
		page, err := fetch(from.Add(time.Duration(done)*res.Step()), n)
		if err != nil {
			return nil, err
		}
		all = append(all, page...)
		done += n
	}
	return all, nil
}

func (c *Client) Consumption(ctx context.Context, homeID string, from time.Time, count int, res Resolution) ([]series.Consumption, error) {
	if err := checkResolution(res); err != nil {
		return nil, err
	}
	return paged(res, from, count, func(from time.Time, count int) ([]series.Consumption, error) {
		return c.consumptionPage(ctx, homeID, from, count, res)
	})
}

func (c *Client) consumptionPage(ctx context.Context, homeID string, from time.Time, count int, res Resolution) ([]series.Consumption, error) {
	var out struct {
		Viewer struct {
			Home *struct {
				Consumption *struct {
					Nodes []struct {
						From        time.Time
						Consumption *float64
						Cost        *float64
					}
				}
			}
		}
	}
	if err := c.query(ctx, fmt.Sprintf(consumptionQuery, res), rangeVars(homeID, from, count), &out); err != nil {
		return nil, err
	}
	if out.Viewer.Home == nil || out.Viewer.Home.Consumption == nil {
		return nil, errors.New("tibber returned no consumption data")
	}
	nodes := make([]series.Consumption, 0, len(out.Viewer.Home.Consumption.Nodes))
	for _, n := range out.Viewer.Home.Consumption.Nodes {
		if n.From.IsZero() {
			continue
		}
		nodes = append(nodes, series.Consumption{Start: n.From, KWh: n.Consumption, Cost: n.Cost})
	}
	return nodes, nil
}

func (c *Client) Prices(ctx context.Context, homeID string, from time.Time, count int, res Resolution) ([]series.Price, error) {
	if err := checkResolution(res); err != nil {
		return nil, err
	}
	return paged(res, from, count, func(from time.Time, count int) ([]series.Price, error) {
		return c.pricesPage(ctx, homeID, from, count, res)
	})
}

func (c *Client) pricesPage(ctx context.Context, homeID string, from time.Time, count int, res Resolution) ([]series.Price, error) {
	var out struct {
		Viewer struct {
			Home *struct {
				CurrentSubscription *struct {
					PriceInfoRange *struct {
						Nodes []struct {
							StartsAt time.Time
							Total    *float64
						}
					}
				}
			}
		}
	}
	if err := c.query(ctx, fmt.Sprintf(pricesQuery, res), rangeVars(homeID, from, count), &out); err != nil {
		return nil, err
	}
	h := out.Viewer.Home
	if h == nil || h.CurrentSubscription == nil || h.CurrentSubscription.PriceInfoRange == nil {
		return nil, errors.New("tibber returned no price data")
	}
	prices := make([]series.Price, 0, len(h.CurrentSubscription.PriceInfoRange.Nodes))
	for _, n := range h.CurrentSubscription.PriceInfoRange.Nodes {
		if n.Total == nil || n.StartsAt.IsZero() {
			continue
		}
		prices = append(prices, series.Price{Start: n.StartsAt, Total: *n.Total})
	}
	return prices, nil
}

func checkResolution(r Resolution) error {
	if r != Hourly && r != QuarterHourly {
		return fmt.Errorf("unsupported resolution %q", string(r))
	}
	return nil
}

// rangeVars builds the paging variables. Checked against the live API: Tibber
// starts at the slot that contains the "after" instant, so the cursor is the
// exact period start. (The old app stepped back one millisecond, which made
// every period begin one hour early and lose its last hour.)
func rangeVars(homeID string, from time.Time, count int) map[string]any {
	after := from.UTC().Format("2006-01-02T15:04:05.000Z")
	return map[string]any{
		"homeId": homeID,
		"after":  base64.StdEncoding.EncodeToString([]byte(after)),
		"first":  count,
	}
}

type gqlResponse struct {
	Data   json.RawMessage `json:"data"`
	Errors []struct {
		Message    string `json:"message"`
		Extensions struct {
			Code string `json:"code"`
		} `json:"extensions"`
	} `json:"errors"`
}

func (c *Client) query(ctx context.Context, q string, vars map[string]any, out any) error {
	if c.token == "" {
		return ErrNoToken
	}
	payload, err := json.Marshal(map[string]any{"query": q, "variables": vars})
	if err != nil {
		return err
	}

	for attempt := 0; ; attempt++ {
		status, body, err := c.post(ctx, payload)
		if err != nil {
			return err
		}
		switch {
		case status == http.StatusTooManyRequests && attempt == 0:
			c.log.Warn("tibber rate limited, retrying once")
			select {
			case <-time.After(c.RetryDelay):
				continue
			case <-ctx.Done():
				return ctx.Err()
			}
		case status == http.StatusTooManyRequests:
			return ErrRateLimited
		case status == http.StatusUnauthorized || status == http.StatusForbidden:
			return ErrUnauthorized
		case status != http.StatusOK:
			return fmt.Errorf("tibber returned HTTP %d", status)
		}

		var resp gqlResponse
		if err := json.Unmarshal(body, &resp); err != nil {
			return fmt.Errorf("tibber sent invalid JSON: %w", err)
		}
		if len(resp.Errors) > 0 {
			e := resp.Errors[0]
			if e.Extensions.Code == "UNAUTHENTICATED" {
				return ErrUnauthorized
			}
			// The message is not logged: servers may echo our input (even the token) in it.
			return fmt.Errorf("tibber query error %s", e.Extensions.Code)
		}
		if err := json.Unmarshal(resp.Data, out); err != nil {
			return fmt.Errorf("tibber data had an unexpected shape: %w", err)
		}
		return nil
	}
}

func (c *Client) post(ctx context.Context, payload []byte) (int, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint, bytes.NewReader(payload))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	return resp.StatusCode, body, err
}
