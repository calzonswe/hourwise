package cache

import (
	"testing"
	"time"
)

type clock struct{ t time.Time }

func (c *clock) now() time.Time { return c.t }

func TestGetSet(t *testing.T) {
	c := New(10, time.Now)
	if _, ok := c.Get("a"); ok {
		t.Fatal("empty cache returned a value")
	}
	c.Set("a", []byte("1"), 0)
	if v, ok := c.Get("a"); !ok || string(v) != "1" {
		t.Fatalf("got %q %v", v, ok)
	}
}

func TestTTLExpires(t *testing.T) {
	clk := &clock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	c := New(10, clk.now)
	c.Set("a", []byte("1"), time.Hour)
	clk.t = clk.t.Add(59 * time.Minute)
	if _, ok := c.Get("a"); !ok {
		t.Fatal("expired too early")
	}
	clk.t = clk.t.Add(2 * time.Minute)
	if _, ok := c.Get("a"); ok {
		t.Fatal("did not expire")
	}
}

func TestZeroTTLNeverExpires(t *testing.T) {
	clk := &clock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	c := New(10, clk.now)
	c.Set("a", []byte("1"), 0)
	clk.t = clk.t.AddDate(5, 0, 0)
	if _, ok := c.Get("a"); !ok {
		t.Fatal("entry without TTL expired")
	}
}

func TestEvictsOldestBeyondMax(t *testing.T) {
	c := New(2, time.Now)
	c.Set("a", []byte("1"), 0)
	c.Set("b", []byte("2"), 0)
	c.Set("c", []byte("3"), 0)
	if _, ok := c.Get("a"); ok {
		t.Fatal("oldest entry not evicted")
	}
	if c.Len() != 2 {
		t.Fatalf("len = %d", c.Len())
	}
}

func TestOverwriteKeepsSize(t *testing.T) {
	c := New(2, time.Now)
	c.Set("a", []byte("1"), 0)
	c.Set("a", []byte("2"), 0)
	if v, _ := c.Get("a"); string(v) != "2" || c.Len() != 1 {
		t.Fatalf("v=%q len=%d", v, c.Len())
	}
}

func TestSetSweepsExpiredBeforeEvictingBySize(t *testing.T) {
	clk := &clock{t: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	c := New(2, clk.now)
	c.Set("old-forever", []byte("1"), 0)
	c.Set("short", []byte("2"), time.Minute)
	clk.t = clk.t.Add(2 * time.Minute)
	c.Set("new", []byte("3"), 0)
	if _, ok := c.Get("old-forever"); !ok {
		t.Fatal("a live entry was evicted while an expired one was available")
	}
	if c.Len() != 2 {
		t.Fatalf("len = %d, want 2", c.Len())
	}
}
