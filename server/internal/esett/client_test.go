package esett

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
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
		io.WriteString(w, `[
			{"timestamp":"2026-11-01T00:00:00.000Z","quantity":-1200.5},
			{"timestamp":"2026-11-01T01:00:00","quantity":1100},
			{"timestamp":"2026-11-01T02:00:00Z","quantity":null}]`)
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
