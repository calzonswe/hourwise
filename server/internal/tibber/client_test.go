package tibber

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/sirupsen/logrus"
)

const secret = "super-secret-token-123"

type captured struct {
	Query     string         `json:"query"`
	Variables map[string]any `json:"variables"`
}

func server(t *testing.T, handler func(w http.ResponseWriter, req captured, auth string)) *httptest.Server {
	t.Helper()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var c captured
		body, _ := io.ReadAll(r.Body)
		json.Unmarshal(body, &c)
		handler(w, c, r.Header.Get("Authorization"))
	}))
	t.Cleanup(s.Close)
	return s
}

func newClient(url string) (*Client, *bytes.Buffer) {
	buf := &bytes.Buffer{}
	log := logrus.New()
	log.SetOutput(buf)
	c := New(url, secret, log)
	c.RetryDelay = time.Millisecond
	return c, buf
}

func TestHomesSendsTokenAndParses(t *testing.T) {
	s := server(t, func(w http.ResponseWriter, req captured, auth string) {
		if auth != "Bearer "+secret {
			t.Errorf("auth header = %q", auth)
		}
		io.WriteString(w, `{"data":{"viewer":{"homes":[
			{"id":"h1","address":{"address1":"Storgatan 1","postalCode":"11122","city":"Stockholm"},
			 "meteringPointData":{"priceAreaCode":"SE3","gridAreaCode":"STH"}},
			{"id":"h2","address":{"address1":"Nowhere"},"meteringPointData":null},
			{"id":"h3","address":{"address1":"Nogrid"},"meteringPointData":{"priceAreaCode":"SE3","gridAreaCode":""}}]}}}`)
	})
	c, _ := newClient(s.URL)
	homes, err := c.Homes(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(homes) != 1 || homes[0] != (Home{ID: "h1", Address: "Storgatan 1, Stockholm", PriceArea: "SE3", GridArea: "STH"}) {
		t.Fatalf("homes = %+v", homes)
	}
}

func TestConsumptionUsesVariables(t *testing.T) {
	var got captured
	s := server(t, func(w http.ResponseWriter, req captured, _ string) {
		got = req
		io.WriteString(w, `{"data":{"viewer":{"home":{"consumption":{"nodes":[
			{"from":"2026-11-01T00:00:00+01:00","consumption":1.5,"cost":2.25},
			{"from":"2026-11-01T01:00:00+01:00","consumption":null,"cost":null}]}}}}}`)
	})
	c, _ := newClient(s.URL)
	from := time.Date(2026, 10, 31, 23, 0, 0, 0, time.UTC)
	nodes, err := c.Consumption(context.Background(), `h1") { evil }`, from, 720, Hourly)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(got.Query, "evil") {
		t.Fatal("home id was pasted into the query text")
	}
	if got.Variables["homeId"] != `h1") { evil }` || got.Variables["first"] != float64(720) {
		t.Fatalf("variables = %v", got.Variables)
	}
	// after = base64("2026-10-31T22:59:59.999Z")
	if got.Variables["after"] != "MjAyNi0xMC0zMVQyMjo1OTo1OS45OTla" {
		t.Fatalf("after = %v", got.Variables["after"])
	}
	if !strings.Contains(got.Query, "resolution: HOURLY") {
		t.Fatalf("query = %s", got.Query)
	}
	// unitCost is deprecated by Tibber ("use cost instead").
	if strings.Contains(got.Query, "unitCost") || !strings.Contains(got.Query, " cost ") {
		t.Fatalf("query must ask for cost, not unitCost: %s", got.Query)
	}
	if len(nodes) != 2 || *nodes[0].KWh != 1.5 || *nodes[0].Cost != 2.25 || nodes[1].KWh != nil {
		t.Fatalf("nodes = %+v", nodes)
	}
}

func TestPrices(t *testing.T) {
	var got captured
	s := server(t, func(w http.ResponseWriter, req captured, _ string) {
		got = req
		io.WriteString(w, `{"data":{"viewer":{"home":{"currentSubscription":{"priceInfoRange":{"nodes":[
			{"startsAt":"2026-11-01T00:00:00+01:00","total":1.23}]}}}}}}`)
	})
	c, _ := newClient(s.URL)
	p, err := c.Prices(context.Background(), "h1", time.Now(), 24, QuarterHourly)
	if err != nil || len(p) != 1 || p[0].Total != 1.23 {
		t.Fatalf("p=%+v err=%v", p, err)
	}
	// priceInfo.range is deprecated by Tibber ("use Subscription.priceInfoRange").
	if !strings.Contains(got.Query, "priceInfoRange(resolution: QUARTER_HOURLY") || strings.Contains(got.Query, "priceInfo {") {
		t.Fatalf("query must use priceInfoRange: %s", got.Query)
	}
}

func TestNoToken(t *testing.T) {
	c := New("http://127.0.0.1:1", "", logrus.New())
	if _, err := c.Homes(context.Background()); !errors.Is(err, ErrNoToken) {
		t.Fatalf("err = %v", err)
	}
}

func TestUnauthorizedStatusAndGraphQLCode(t *testing.T) {
	s := server(t, func(w http.ResponseWriter, _ captured, _ string) { w.WriteHeader(401) })
	c, _ := newClient(s.URL)
	if _, err := c.Homes(context.Background()); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("401: err = %v", err)
	}
	s2 := server(t, func(w http.ResponseWriter, _ captured, _ string) {
		io.WriteString(w, `{"errors":[{"message":"bad","extensions":{"code":"UNAUTHENTICATED"}}]}`)
	})
	c2, _ := newClient(s2.URL)
	if _, err := c2.Homes(context.Background()); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("gql: err = %v", err)
	}
}

func TestRateLimitRetriesOnceThenSucceeds(t *testing.T) {
	var calls int32
	s := server(t, func(w http.ResponseWriter, _ captured, _ string) {
		if atomic.AddInt32(&calls, 1) == 1 {
			w.WriteHeader(429)
			return
		}
		io.WriteString(w, `{"data":{"viewer":{"homes":[]}}}`)
	})
	c, _ := newClient(s.URL)
	if _, err := c.Homes(context.Background()); err != nil || calls != 2 {
		t.Fatalf("err=%v calls=%d", err, calls)
	}
}

func TestRateLimitTwiceFails(t *testing.T) {
	var calls int32
	s := server(t, func(w http.ResponseWriter, _ captured, _ string) {
		atomic.AddInt32(&calls, 1)
		w.WriteHeader(429)
	})
	c, _ := newClient(s.URL)
	if _, err := c.Homes(context.Background()); !errors.Is(err, ErrRateLimited) || calls != 2 {
		t.Fatalf("err=%v calls=%d", err, calls)
	}
}

func TestTokenNeverInErrorsOrLogs(t *testing.T) {
	s := server(t, func(w http.ResponseWriter, _ captured, _ string) {
		w.WriteHeader(500)
		io.WriteString(w, "boom")
	})
	c, logs := newClient(s.URL)
	_, err := c.Homes(context.Background())
	if err == nil {
		t.Fatal("expected error")
	}
	if strings.Contains(err.Error(), secret) || strings.Contains(logs.String(), secret) {
		t.Fatal("token leaked")
	}
}

func TestTimeout(t *testing.T) {
	s := server(t, func(w http.ResponseWriter, _ captured, _ string) { time.Sleep(200 * time.Millisecond) })
	c, _ := newClient(s.URL)
	c.http.Timeout = 50 * time.Millisecond
	if _, err := c.Homes(context.Background()); err == nil {
		t.Fatal("expected timeout error")
	}
}

func TestRejectsUnknownResolution(t *testing.T) {
	c, _ := newClient("http://127.0.0.1:1")
	if _, err := c.Consumption(context.Background(), "h", time.Now(), 1, Resolution("DAILY) { x }")); err == nil {
		t.Fatal("expected error")
	}
}

func TestPricesSkipsIncompleteNodes(t *testing.T) {
	s := server(t, func(w http.ResponseWriter, req captured, _ string) {
		io.WriteString(w, `{"data":{"viewer":{"home":{"currentSubscription":{"priceInfoRange":{"nodes":[
			{"startsAt":"2026-11-01T00:00:00+01:00","total":null},
			{"startsAt":null,"total":5},
			{"startsAt":"2026-11-01T01:00:00+01:00","total":1.5}]}}}}}}`)
	})
	c, _ := newClient(s.URL)
	p, err := c.Prices(context.Background(), "h1", time.Now(), 24, Hourly)
	if err != nil || len(p) != 1 || p[0].Total != 1.5 {
		t.Fatalf("p=%+v err=%v", p, err)
	}
}

func TestConsumptionSkipsNodesWithoutStart(t *testing.T) {
	s := server(t, func(w http.ResponseWriter, req captured, _ string) {
		io.WriteString(w, `{"data":{"viewer":{"home":{"consumption":{"nodes":[
			{"from":null,"consumption":1,"cost":1},
			{"from":"2026-11-01T01:00:00+01:00","consumption":2,"cost":3}]}}}}}`)
	})
	c, _ := newClient(s.URL)
	n, err := c.Consumption(context.Background(), "h1", time.Now(), 24, Hourly)
	if err != nil || len(n) != 1 || *n[0].KWh != 2 {
		t.Fatalf("n=%+v err=%v", n, err)
	}
}
