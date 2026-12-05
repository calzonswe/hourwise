package esett

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestProfileRequestAndParse(t *testing.T) {
	var query string
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		query = r.URL.RawQuery
		if r.URL.Path != "/EXP18/LoadProfile" {
			t.Errorf("path = %s", r.URL.Path)
		}
		// Live eSett rows: "timestamp" is Swedish local time without a zone,
		// "timestampUTC" is the same instant in UTC.
		io.WriteString(w, `[
			{"timestamp":"2026-11-01T01:00:00","timestampUTC":"2026-11-01T00:00:00Z","quantity":-1200.5},
			{"timestamp":"2026-11-01T02:00:00","timestampUTC":"2026-11-01T01:00:00Z","quantity":1100},
			{"timestamp":"2026-11-01T03:00:00","timestampUTC":"2026-11-01T02:00:00Z","quantity":null}]`)
	}))
	defer s.Close()

	from := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	p, step, err := New(s.URL).Profile(context.Background(), "SE3", "STH", from, from.Add(3*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if query != "end=2026-11-01T03%3A00%3A00.000Z&mba=10Y1001A1001A46L&mga=STH&start=2026-11-01T00%3A00%3A00.000Z" {
		t.Fatalf("query = %s", query)
	}
	if step != time.Hour || len(p) != 2 || p[0].Value != 1200.5 || !p[1].Start.Equal(from.Add(time.Hour)) {
		t.Fatalf("step=%s p=%+v", step, p)
	}
}

func TestEmptyMeansNotPublished(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, `[]`) }))
	defer s.Close()
	_, _, err := New(s.URL).Profile(context.Background(), "SE1", "X", time.Now(), time.Now())
	if !errors.Is(err, ErrNotPublished) {
		t.Fatalf("err = %v", err)
	}
}

func TestUnknownArea(t *testing.T) {
	_, _, err := New("http://127.0.0.1:1").Profile(context.Background(), "SE9", "X", time.Now(), time.Now())
	if !errors.Is(err, ErrUnknownArea) {
		t.Fatalf("err = %v", err)
	}
}

func TestHTTPError(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) }))
	defer s.Close()
	if _, _, err := New(s.URL).Profile(context.Background(), "SE4", "X", time.Now(), time.Now()); err == nil {
		t.Fatal("expected error")
	}
}

func TestRateLimitRetriesOnceThenSucceeds(t *testing.T) {
	var calls int32
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if atomic.AddInt32(&calls, 1) == 1 {
			w.WriteHeader(429)
			return
		}
		io.WriteString(w, `[{"timestamp":"2026-11-01T00:00:00Z","quantity":1}]`)
	}))
	defer s.Close()
	c := New(s.URL)
	c.RetryDelay = time.Millisecond
	if _, _, err := c.Profile(context.Background(), "SE3", "X", time.Now(), time.Now()); err != nil || calls != 2 {
		t.Fatalf("err=%v calls=%d", err, calls)
	}
}

func TestRateLimitTwiceFails(t *testing.T) {
	var calls int32
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		w.WriteHeader(429)
	}))
	defer s.Close()
	c := New(s.URL)
	c.RetryDelay = time.Millisecond
	_, _, err := c.Profile(context.Background(), "SE3", "X", time.Now(), time.Now())
	if !errors.Is(err, ErrRateLimited) || calls != 2 {
		t.Fatalf("err=%v calls=%d", err, calls)
	}
}

func TestStepFromSortedPointsAfterNullFirstRow(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[
			{"timestamp":"2026-11-01T00:00:00Z","quantity":null},
			{"timestamp":"2026-11-01T00:30:00Z","quantity":3},
			{"timestamp":"2026-11-01T00:15:00Z","quantity":2},
			{"timestamp":"2026-11-01T00:45:00Z","quantity":4}]`)
	}))
	defer s.Close()
	p, step, err := New(s.URL).Profile(context.Background(), "SE3", "X", time.Now(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if step != 15*time.Minute || len(p) != 3 || p[0].Value != 2 || p[1].Value != 3 || p[2].Value != 4 {
		t.Fatalf("step=%s p=%+v", step, p)
	}
}

// Seen live: reading the zone-less local "timestamp" as UTC shifted the whole
// profile 1 h (winter) or 2 h (summer) late. timestampUTC is the truth, and it
// also keeps the repeated 02:00 hour apart on the autumn clock change.
func TestUsesTimestampUTC(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[
			{"timestamp":"2026-10-25T02:00:00","timestampUTC":"2026-10-25T00:00:00Z","quantity":-1},
			{"timestamp":"2026-10-25T02:00:00","timestampUTC":"2026-10-25T01:00:00Z","quantity":-2},
			{"timestamp":"2026-12-04T00:00:00","timestampUTC":"2026-12-03T23:00:00Z","quantity":-3}]`)
	}))
	defer s.Close()
	p, _, err := New(s.URL).Profile(context.Background(), "SE3", "VBG", time.Now(), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	want := []time.Time{
		time.Date(2026, 10, 25, 0, 0, 0, 0, time.UTC),
		time.Date(2026, 10, 25, 1, 0, 0, 0, time.UTC),
		time.Date(2026, 12, 3, 23, 0, 0, 0, time.UTC),
	}
	if len(p) != 3 {
		t.Fatalf("p = %+v", p)
	}
	for i := range want {
		if !p[i].Start.Equal(want[i]) {
			t.Fatalf("row %d start = %v, want %v", i, p[i].Start, want[i])
		}
	}
}

// Without timestampUTC, a zone-less "timestamp" is Swedish local time.
func TestLocalTimestampFallback(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `[{"timestamp":"2026-12-04T00:00:00","quantity":-3}]`)
	}))
	defer s.Close()
	p, _, err := New(s.URL).Profile(context.Background(), "SE3", "VBG", time.Now(), time.Now())
	if err != nil || len(p) != 1 || !p[0].Start.Equal(time.Date(2026, 12, 3, 23, 0, 0, 0, time.UTC)) {
		t.Fatalf("p=%+v err=%v", p, err)
	}
}
