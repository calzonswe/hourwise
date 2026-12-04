// Package cache is a small, size-capped, in-memory cache. It is lost on
// restart, which is fine: everything in it can be fetched again.
package cache

import (
	"sync"
	"time"
)

type entry struct {
	value   []byte
	expires time.Time // zero = never
}

type Cache struct {
	mu      sync.Mutex
	entries map[string]entry
	order   []string // insertion order, oldest first
	max     int
	now     func() time.Time
}

func New(max int, now func() time.Time) *Cache {
	return &Cache{entries: map[string]entry{}, max: max, now: now}
}

func (c *Cache) Get(key string) ([]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok {
		return nil, false
	}
	if !e.expires.IsZero() && !c.now().Before(e.expires) {
		c.remove(key)
		return nil, false
	}
	return e.value, true
}

// Set stores value. ttl == 0 keeps it until restart or eviction.
func (c *Cache) Set(key string, value []byte, ttl time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	var expires time.Time
	if ttl > 0 {
		expires = c.now().Add(ttl)
	}
	if _, exists := c.entries[key]; !exists {
		c.order = append(c.order, key)
	}
	c.entries[key] = entry{value: value, expires: expires}
	if len(c.order) > c.max {
		c.sweepExpired()
	}
	for len(c.order) > c.max {
		c.remove(c.order[0])
	}
}

// sweepExpired drops entries past their expiry, so a size limit never evicts a
// live entry while a dead one is still taking up room. Caller holds c.mu.
func (c *Cache) sweepExpired() {
	now := c.now()
	for _, k := range append([]string(nil), c.order...) {
		if e := c.entries[k]; !e.expires.IsZero() && !now.Before(e.expires) {
			c.remove(k)
		}
	}
}

func (c *Cache) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.entries)
}

func (c *Cache) remove(key string) {
	delete(c.entries, key)
	for i, k := range c.order {
		if k == key {
			c.order = append(c.order[:i], c.order[i+1:]...)
			break
		}
	}
}
