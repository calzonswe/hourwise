# Day and Week Views Implementation Plan

**Status (2026-12-05):** All 9 tasks done on branch `day-week-view` and reviewed (per-task reviews, one final whole-branch review with one fix wave). Live-checked with fake data (screenshots, outage fallback) and real data (November days sum to the month: 82.77 kr). Not yet merged into master or pushed. Rulings and deferred items are in `docs/decisions.md` (2026-12-05, Day and Week views).

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add **Day** and **Week** tabs. The Day tab shows Tibber's 15-minute prices. The savings for a day or week use the month's contract price.

**Architecture:**
- The browser cuts a day or a Monday–Sunday week out of the ordinary month answers (`/api/period?month=`). It works out the savings with each month's contract price (the month view's profile-weighted average).
- One new server request, `GET /api/prices?home=&day=`, returns a day of 15-minute prices for the Day chart. It is cached in memory only.

**Tech Stack:**
- Go 1.25 + gin (server, tests run in Docker via `make -C server test`).
- React 19 + TypeScript + Vite + Chart.js 4 / react-chartjs-2 (frontend).
- Vitest + Testing Library. `yarn test` runs in Europe/Stockholm; `yarn test:utc` runs `src/calc` in UTC.

**Spec:** `docs/specs/2026-12-05-day-week-view-design.md` (read it; this plan argues from it).

## Global Constraints

- **No new dependencies**, in Go or npm.
- **All calendar logic is in Europe/Stockholm time.** Days are `"YYYY-MM-DD"`. Weeks are ISO-8601 `"YYYY-Www"`, which is the Swedish week numbering.
- **Every user-visible string goes in both `src/i18n/en.ts` and `src/i18n/sv.ts`, with the same keys and placeholders.** `src/i18n/i18n.test.ts` enforces this.
- **Usage, cost and savings stay hourly.** Only the Day chart's price line uses 15-minute data.
- **15-minute prices are never written to disk.**
- **Every server failure leaves one clear log line.** Raw error text never reaches the browser; use the existing `h.fail` and `h.badRequest`.
- **Amounts under 10 kr show one decimal in Day and Week only.** Everywhere else stays in whole kronor.
- **Tests come first** in every task: write the test, watch it fail, then implement.
- **Commit after each task** with a clear message ending in:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- **Commands:**
  - Run frontend tests with `yarn test` (one file: `yarn test src/path/file.test.ts`).
  - Run Go tests with `make -C server test` and vet with `make -C server vet`.
  - Type-check with `yarn tsc --noEmit -p .`.
  - The whole suite: `make test`.
- **Work on branch `day-week-view`.** Never force-push or rewrite history.

## File map

| File | Task | Responsibility |
|---|---|---|
| `server/internal/period/period.go` (+ `_test`) | 1 | `Day(d, now)`: one Stockholm day as a `Period` |
| `server/internal/api/prices.go` (new) + `prices_test.go` (new) | 1 | `GET /api/prices` handler |
| `server/internal/api/router.go` | 1 | route |
| `server/internal/api/handlers_test.go` | 1 | fake Tibber records the price resolution |
| `server/cmd/fakeapis/main.go` | 1 | fake API answers `QUARTER_HOURLY` prices |
| `src/calc/calendar.ts` (new) + test | 2 | days, ISO weeks, Stockholm day boundaries |
| `src/calc/range.ts` (new) + test, `src/test/rangeFixture.ts` (new) | 3 | `slicePeriod`, `summarizeRange` |
| `src/state/viewState.ts`, `src/state/usePeriodData.ts`, `src/api/client.ts`, `src/api/types.ts` | 4 | `day`/`week` selections, `getDayPrices` |
| `src/state/useRangeData.ts` (new), `src/state/useDayPrices.ts` (new) + tests | 4 | loading for Day/Week |
| `src/i18n/en.ts`, `src/i18n/sv.ts`, `src/i18n/format.ts` (+ test), `src/components/verdictText.ts`, `src/components/Sidebar.tsx` (+ test) | 5 | text, formats, one-decimal amounts |
| `src/components/StepNav.tsx` (new), `src/components/periodLabels.ts` (new), `src/components/PeriodMenu.tsx`, `src/components/TopBar.tsx`, `src/App.tsx` | 6 | tabs and arrows |
| `src/components/dayChartData.ts` (new) + test, `src/components/DayChart.tsx` (new), `src/components/ChartCard.tsx`/`.css`, `src/components/RangeContent.tsx` (new), `src/App.tsx` | 7 | Day page |
| `src/components/RangeContent.tsx`, `src/App.test.tsx` | 8 | Week page, app tests |
| `README.md`, `docs/decisions.md`, `docs/screenshots/`, this plan | 9 | docs, screenshots, live checks (controller) |

**Checkpoints:**
- **After Task 1:** a short report, then a code review of the server.
- **After Task 4:** a short report.
- **After Task 8:** a full review using `requesting-code-review`. Fix the findings, then Task 9.

---

### Task 1: Server — one day of 15-minute prices

**Files:**
- Modify: `server/internal/period/period.go` (add `Day`, errors)
- Test: `server/internal/period/period_test.go`
- Create: `server/internal/api/prices.go`
- Create: `server/internal/api/prices_test.go`
- Modify: `server/internal/api/router.go` (one route, next to `/api/period`)
- Modify: `server/internal/api/handlers_test.go` (`fakeTibber.Prices`)
- Modify: `server/cmd/fakeapis/main.go` (price branch)

**Interfaces:**
- Produces `period.Day(d string, now time.Time) (period.Period, error)`, with `period.ErrBadDay` and `period.ErrFutureDay`.
- Produces HTTP `GET /api/prices?home=<id>&day=YYYY-MM-DD`. The answer `200` is `{"day":"2026-11-20","resolution":"PT15M","prices":[{"start":"…","total":1.23}, …]}`, using the same JSON shape as `series.Price` in `/api/period`. Errors are `400 {"error":"bad_request","message":…}`, or the usual `h.fail` codes (`token_rejected`, `rate_limited`, `tibber_unreachable`, …).

- [x] **Step 1: Write the failing `period.Day` test** (append to `server/internal/period/period_test.go`)

```go
func TestDay(t *testing.T) {
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, Stockholm)
	cases := []struct {
		in      string
		hours   int
		partial bool
		err     error
	}{
		{"2026-11-20", 24, false, nil},
		{"2026-03-29", 23, false, nil}, // clock forward
		{"2026-10-25", 25, false, nil}, // clock back
		{"2026-12-03", 24, true, nil},  // yesterday may still change
		{"2026-12-04", 24, true, nil},  // today is allowed
		{"2026-12-05", 0, false, ErrFutureDay},
		{"2026-11-31", 0, false, ErrBadDay},
		{"20261120", 0, false, ErrBadDay},
		{"2014-12-31", 0, false, ErrBadDay},
		{"", 0, false, ErrBadDay},
	}
	for _, c := range cases {
		p, err := Day(c.in, now)
		if !errors.Is(err, c.err) {
			t.Errorf("%q: err %v, want %v", c.in, err, c.err)
			continue
		}
		if err != nil {
			continue
		}
		if p.Hours() != c.hours || p.Partial != c.partial || p.Label != c.in {
			t.Errorf("%q: hours %d partial %v label %q", c.in, p.Hours(), p.Partial, p.Label)
		}
		if p.From.In(Stockholm).Format("2006-01-02 15:04") != c.in+" 00:00" {
			t.Errorf("%q: from %v", c.in, p.From)
		}
	}
}
```

Add `"errors"` to the test file's imports if it is not there.

- [x] **Step 2: Run it and see it fail**

Run: `make -C server test`
Expected: FAIL, `undefined: Day` (and `ErrBadDay`, `ErrFutureDay`).

- [x] **Step 3: Implement `Day`** in `server/internal/period/period.go`

Add to the `var (...)` error block:

```go
	ErrBadDay    = errors.New("day must look like 2026-12-04")
	ErrFutureDay = errors.New("day is in the future")
```

Add after `Last32`:

```go
var dayPattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// Day returns the Stockholm calendar day d ("YYYY-MM-DD"). Today is allowed,
// later days are not. Yesterday and today are Partial: Tibber may still add
// or correct values.
func Day(d string, now time.Time) (Period, error) {
	if !dayPattern.MatchString(d) {
		return Period{}, ErrBadDay
	}
	from, err := time.ParseInLocation("2006-01-02", d, Stockholm)
	if err != nil || from.Year() < 2015 {
		return Period{}, ErrBadDay
	}
	today := startOfDay(now)
	if from.After(today) {
		return Period{}, ErrFutureDay
	}
	return Period{
		From:    from,
		To:      from.AddDate(0, 0, 1),
		Label:   d,
		Partial: !from.Before(today.AddDate(0, 0, -1)),
	}, nil
}
```

(`time.ParseInLocation` rejects 2026-11-31 on its own.)

- [x] **Step 4: Run it and see it pass**

Run: `make -C server test`
Expected: `ok  github.com/calzonswe/hourwise/server/internal/period`

- [x] **Step 5: Make the fake Tibber record the price resolution** (`server/internal/api/handlers_test.go`)

Add fields to `fakeTibber`:

```go
	priceCalls     int
	lastPriceFrom  time.Time
	lastPriceCount int
	lastPriceRes   tibber.Resolution
```

Replace `fakeTibber.Prices` with:

```go
func (f *fakeTibber) Prices(_ context.Context, _ string, from time.Time, count int, res tibber.Resolution) ([]series.Price, error) {
	f.mu.Lock()
	f.calls++
	f.priceCalls++
	f.lastPriceFrom, f.lastPriceCount, f.lastPriceRes = from, count, res
	f.mu.Unlock()
	if f.generate {
		var p []series.Price
		for i := 0; i < count; i++ {
			p = append(p, series.Price{Start: from.Add(time.Duration(i) * res.Step()), Total: 1.5})
		}
		return p, f.dataErr
	}
	return f.prices, f.dataErr
}
```

Run `make -C server test`. Expected: all still pass, because the existing tests use `tibber.Hourly`, whose `Step()` is one hour.

- [x] **Step 6: Write the failing handler tests** (`server/internal/api/prices_test.go`)

```go
package api

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/calzonswe/hourwise/server/internal/period"
	"github.com/calzonswe/hourwise/server/internal/tibber"
)

type pricesBody struct {
	Day        string `json:"day"`
	Resolution string `json:"resolution"`
	Prices     []struct {
		Start time.Time `json:"start"`
		Total float64   `json:"total"`
	} `json:"prices"`
}

func TestPricesQuarterHourDay(t *testing.T) {
	ft, _, d := setup(t)
	ft.generate = true
	rec := get(t, NewRouter(d), "/api/prices?home=h1&day=2026-11-20")
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	var b pricesBody
	decode(t, rec.Body.String(), &b)
	from := time.Date(2026, 11, 20, 0, 0, 0, 0, period.Stockholm)
	if b.Day != "2026-11-20" || b.Resolution != "PT15M" || len(b.Prices) != 96 || !b.Prices[0].Start.Equal(from) {
		t.Fatalf("body %+v", b)
	}
	if ft.lastPriceRes != tibber.QuarterHourly || ft.lastPriceCount != 96 || !ft.lastPriceFrom.Equal(from) {
		t.Fatalf("tibber asked res=%s count=%d from=%v", ft.lastPriceRes, ft.lastPriceCount, ft.lastPriceFrom)
	}
}

func TestPricesClockChangeDays(t *testing.T) {
	for day, want := range map[string]int{"2026-03-29": 92, "2026-10-25": 100} {
		ft, _, d := setup(t)
		ft.generate = true
		rec := get(t, NewRouter(d), "/api/prices?home=h1&day="+day)
		var b pricesBody
		decode(t, rec.Body.String(), &b)
		if rec.Code != 200 || len(b.Prices) != want || ft.lastPriceCount != want {
			t.Errorf("%s: code %d, %d prices, asked %d, want %d", day, rec.Code, len(b.Prices), ft.lastPriceCount, want)
		}
	}
}

func TestPricesBadRequests(t *testing.T) {
	ft, _, d := setup(t)
	ft.generate = true
	r := NewRouter(d)
	for _, q := range []string{
		"/api/prices?home=h1",
		"/api/prices?home=h1&day=2026-11-31",
		"/api/prices?home=h1&day=20261120",
		"/api/prices?home=h1&day=2026-12-05", // testNow is 2026-12-04
		"/api/prices?home=nope&day=2026-11-20",
	} {
		rec := get(t, r, q)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"error":"bad_request"`) {
			t.Errorf("%s: %d %s", q, rec.Code, rec.Body.String())
		}
	}
	if rec := get(t, r, "/api/prices?home=h1&day=2026-12-04"); rec.Code != 200 {
		t.Errorf("today: %d %s", rec.Code, rec.Body.String())
	}
}

func TestPricesCaching(t *testing.T) {
	ft, _, d, clk := setupClock(t)
	ft.generate = true
	r := NewRouter(d)
	get(t, r, "/api/prices?home=h1&day=2026-11-20")
	get(t, r, "/api/prices?home=h1&day=2026-11-20")
	clk.t = clk.t.Add(2 * time.Hour)
	get(t, r, "/api/prices?home=h1&day=2026-11-20")
	if ft.priceCalls != 1 {
		t.Fatalf("a past day is final: %d Tibber calls, want 1", ft.priceCalls)
	}
	get(t, r, "/api/prices?home=h1&day=2026-12-03")
	clk.t = clk.t.Add(2 * time.Hour)
	get(t, r, "/api/prices?home=h1&day=2026-12-03")
	if ft.priceCalls != 3 {
		t.Fatalf("yesterday is kept one hour: %d Tibber calls, want 3", ft.priceCalls)
	}
}

func TestPricesTibberErrors(t *testing.T) {
	ft, _, d := setup(t)
	log, hook := newTestLogger()
	d.Log = log
	ft.dataErr = errors.New("dial tcp: secret-detail")
	rec := get(t, NewRouter(d), "/api/prices?home=h1&day=2026-11-20")
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "tibber_unreachable") || strings.Contains(rec.Body.String(), "secret-detail") {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	found := false
	for _, e := range hook.AllEntries() {
		if strings.Contains(e.Message, "tibber request failed") {
			found = true
		}
	}
	if !found {
		t.Fatal("no log line for the failed request")
	}

	ft.dataErr = tibber.ErrUnauthorized
	rec = get(t, NewRouter(d), "/api/prices?home=h1&day=2026-11-21")
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), "token_rejected") {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}
```

- [x] **Step 7: Run them and see them fail**

Run: `make -C server test`
Expected: FAIL with 404s (route missing).

- [x] **Step 8: Implement the handler** (`server/internal/api/prices.go`)

```go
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
```

Add the route in `server/internal/api/router.go`, right after `r.GET("/api/period", h.period)`:

```go
	r.GET("/api/prices", h.dayPrices)
```

- [x] **Step 9: Run them and see them pass**

Run: `make -C server vet test`
Expected: `ok` for every package. If `TestPricesTibberErrors` fails because the outage latch swallows the second call, use a fresh `setup(t)` for the token part (same assertions).

- [x] **Step 10: The fake API answers `QUARTER_HOURLY` prices** (`server/cmd/fakeapis/main.go`, the `default:` price branch)

Replace the loop in the `default:` branch with:

```go
		from, n := rangeOf(q)
		step := time.Hour
		if strings.Contains(q.Query, "QUARTER_HOURLY") {
			step = 15 * time.Minute
		}
		nodes := []map[string]any{}
		for i := 0; i < n; i++ {
			t := from.Add(time.Duration(i) * step)
			if t.After(time.Now().Add(24 * time.Hour)) {
				break
			}
			v := price(t)
			if step < time.Hour {
				// Quarter-hour prices swing a little within the hour, as on the real market.
				v = math.Max(0.05, v+0.08*math.Sin(float64(t.In(stockholm).Minute())/60*2*math.Pi))
			}
			nodes = append(nodes, map[string]any{"startsAt": t.In(stockholm).Format(time.RFC3339), "total": round(v, 4)})
		}
```

Run `make -C server vet`. Expected: no output, exit 0.

- [x] **Step 11: Commit**

```bash
git add server/
git commit -m "feat(server): GET /api/prices returns one day of 15-minute prices

Cached in memory only (past days until restart, yesterday/today one hour),
through the existing Tibber outage handling. The fake API answers
QUARTER_HOURLY prices.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Calendar helpers (days, ISO weeks, Stockholm boundaries)

**Files:**
- Create: `src/calc/calendar.ts`
- Test: `src/calc/calendar.test.ts`

**Interfaces:**
- Consumes `stockholmDateKey(d: Date): string` and `stockholmHour(d: Date): number` from `src/calc/time.ts`.
- Produces (all exported from `src/calc/calendar.ts`):
  - `isValidDay(day: string): boolean`
  - `isValidWeek(week: string): boolean`
  - `shiftDay(day: string, delta: number): string`
  - `shiftWeek(week: string, delta: number): string`
  - `todayKey(now: Date): string`
  - `yesterdayKey(now: Date): string`
  - `isoWeekOf(day: string): string`
  - `weekMonday(week: string): string`
  - `weekDays(week: string): string[]` (7 days, Monday first)
  - `currentWeek(now: Date): string`
  - `weekNumber(week: string): number`
  - `dayStart(day: string): Date`
  - `dayRange(day: string): { from: Date; to: Date }`
  - `weekRange(week: string): { from: Date; to: Date }`
  - `monthsInRange(first: string, last: string): string[]`

- [x] **Step 1: Write the failing test** (`src/calc/calendar.test.ts`)

```ts
import { expect, test } from 'vitest'
import {
  currentWeek, dayRange, dayStart, isoWeekOf, isValidDay, isValidWeek, monthsInRange, shiftDay,
  shiftWeek, todayKey, weekDays, weekMonday, weekNumber, weekRange, yesterdayKey,
} from './calendar'

const HOUR = 3_600_000

test('ISO week numbers, also across year ends', () => {
  expect(isoWeekOf('2026-12-04')).toBe('2026-W49')
  expect(isoWeekOf('2026-12-28')).toBe('2026-W53')
  expect(isoWeekOf('2027-01-03')).toBe('2026-W53')
  expect(isoWeekOf('2027-01-04')).toBe('2027-W01')
  expect(isoWeekOf('2024-12-30')).toBe('2025-W01') // week 1 starting in December
  expect(isoWeekOf('2021-01-03')).toBe('2020-W53')
})

test('Monday and days of a week', () => {
  expect(weekMonday('2026-W49')).toBe('2026-11-30')
  expect(weekMonday('2026-W53')).toBe('2026-12-28')
  expect(weekMonday('2025-W01')).toBe('2024-12-30')
  expect(weekDays('2026-W49')).toEqual([
    '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06',
  ])
  expect(weekNumber('2026-W09')).toBe(9)
})

test('validation', () => {
  expect(isValidDay('2028-02-29')).toBe(true)
  expect(isValidDay('2026-02-29')).toBe(false)
  expect(isValidDay('2026-13-01')).toBe(false)
  expect(isValidDay('2026-1-01')).toBe(false)
  expect(isValidWeek('2026-W53')).toBe(true)
  expect(isValidWeek('2027-W53')).toBe(false) // 2027 has 52 weeks
  expect(isValidWeek('2026-W00')).toBe(false)
  expect(isValidWeek('2026-W5')).toBe(false)
})

test('stepping days and weeks', () => {
  expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
  expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
  expect(shiftWeek('2026-W53', 1)).toBe('2027-W01')
  expect(shiftWeek('2027-W01', -1)).toBe('2026-W53')
})

test('Stockholm day boundaries, including clock changes', () => {
  expect(dayStart('2026-12-04').toISOString()).toBe('2026-12-03T23:00:00.000Z')
  expect(dayStart('2026-07-01').toISOString()).toBe('2026-06-30T22:00:00.000Z')
  const spring = dayRange('2026-03-29')
  expect(spring.to.getTime() - spring.from.getTime()).toBe(23 * HOUR)
  const autumn = dayRange('2026-10-25')
  expect(autumn.to.getTime() - autumn.from.getTime()).toBe(25 * HOUR)
  const w = weekRange('2026-W49')
  expect(w.from.toISOString()).toBe('2026-11-29T23:00:00.000Z')
  expect(w.to.toISOString()).toBe('2026-12-06T23:00:00.000Z')
})

test('today, yesterday and current week follow Stockholm midnight', () => {
  const justAfter = new Date('2026-12-04T23:30:00Z') // 00:30 on 5 Dec in Stockholm
  const justBefore = new Date('2026-12-04T22:30:00Z') // 23:30 on 4 Dec
  expect(todayKey(justAfter)).toBe('2026-12-05')
  expect(yesterdayKey(justAfter)).toBe('2026-12-04')
  expect(yesterdayKey(justBefore)).toBe('2026-12-03')
  expect(currentWeek(new Date('2026-12-06T22:59:00Z'))).toBe('2026-W49') // Sunday 23:59
  expect(currentWeek(new Date('2026-12-06T23:00:00Z'))).toBe('2026-W50') // Monday 00:00
})

test('months touched by a range of days', () => {
  expect(monthsInRange('2026-11-30', '2026-12-06')).toEqual(['2026-11', '2026-12'])
  expect(monthsInRange('2026-12-28', '2027-01-03')).toEqual(['2026-12', '2027-01'])
  expect(monthsInRange('2026-12-01', '2026-12-07')).toEqual(['2026-12'])
})
```

- [x] **Step 2: Run it and see it fail**

Run: `yarn test src/calc/calendar.test.ts`
Expected: FAIL, cannot resolve `./calendar`.

- [x] **Step 3: Implement** (`src/calc/calendar.ts`)

```ts
// Calendar days and ISO weeks in Swedish time. Days are "YYYY-MM-DD", weeks
// "YYYY-Www" (ISO 8601, which is also the Swedish week numbering).
import { stockholmDateKey, stockholmHour } from './time'

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const WEEK = /^(\d{4})-W(\d{2})$/

function parts(day: string): [number, number, number] {
  const m = DAY.exec(day)
  if (!m) throw new Error(`not a day: ${day}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** The calendar date at UTC midnight: for date arithmetic only, never an instant. */
function utcDate(day: string): Date {
  const [y, m, d] = parts(day)
  return new Date(Date.UTC(y, m - 1, d))
}

const keyOfUtc = (d: Date) => d.toISOString().slice(0, 10)

export const isValidDay = (day: string): boolean => DAY.test(day) && keyOfUtc(utcDate(day)) === day

export function shiftDay(day: string, delta: number): string {
  const d = utcDate(day)
  d.setUTCDate(d.getUTCDate() + delta)
  return keyOfUtc(d)
}

export const todayKey = (now: Date): string => stockholmDateKey(now)
export const yesterdayKey = (now: Date): string => shiftDay(todayKey(now), -1)

/** Monday of ISO week 1: the week that contains 4 January. */
function week1Monday(year: number): Date {
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const dow = (jan4.getUTCDay() + 6) % 7 // Monday = 0
  return new Date(Date.UTC(year, 0, 4 - dow))
}

export function isoWeekOf(day: string): string {
  const d = utcDate(day)
  const dow = (d.getUTCDay() + 6) % 7
  // A week belongs to the year that holds its Thursday.
  const thursday = new Date(d.getTime() + (3 - dow) * DAY_MS)
  const year = thursday.getUTCFullYear()
  const monday = thursday.getTime() - 3 * DAY_MS
  const week = 1 + Math.round((monday - week1Monday(year).getTime()) / (7 * DAY_MS))
  return `${year}-W${String(week).padStart(2, '0')}`
}

export function weekMonday(week: string): string {
  const m = WEEK.exec(week)
  if (!m) throw new Error(`not a week: ${week}`)
  return keyOfUtc(new Date(week1Monday(Number(m[1])).getTime() + (Number(m[2]) - 1) * 7 * DAY_MS))
}

export function isValidWeek(week: string): boolean {
  const m = WEEK.exec(week)
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 53) return false
  return isoWeekOf(weekMonday(week)) === week
}

export function weekDays(week: string): string[] {
  const monday = weekMonday(week)
  return Array.from({ length: 7 }, (_, i) => shiftDay(monday, i))
}

export const shiftWeek = (week: string, delta: number): string => isoWeekOf(shiftDay(weekMonday(week), 7 * delta))
export const currentWeek = (now: Date): string => isoWeekOf(todayKey(now))
export const weekNumber = (week: string): number => Number(week.slice(6))

/** The instant Stockholm's calendar day begins (23- and 25-hour days included). */
export function dayStart(day: string): Date {
  const [y, m, d] = parts(day)
  const utcMidnight = Date.UTC(y, m - 1, d)
  // Stockholm is UTC+1 in winter and UTC+2 in summer; midnight is never skipped.
  for (const offset of [1, 2]) {
    const t = new Date(utcMidnight - offset * HOUR_MS)
    if (stockholmDateKey(t) === day && stockholmHour(t) === 0) return t
  }
  throw new Error(`cannot find Stockholm midnight for ${day}`)
}

export const dayRange = (day: string) => ({ from: dayStart(day), to: dayStart(shiftDay(day, 1)) })

export function weekRange(week: string) {
  const monday = weekMonday(week)
  return { from: dayStart(monday), to: dayStart(shiftDay(monday, 7)) }
}

/** "YYYY-MM" months touched by the days first..last (both included), in order. */
export function monthsInRange(first: string, last: string): string[] {
  const out: string[] = []
  for (let d = first; d <= last; d = shiftDay(d, 1)) {
    const m = d.slice(0, 7)
    if (out[out.length - 1] !== m) out.push(m)
  }
  return out
}
```

- [x] **Step 4: Run it in both time zones and see it pass**

Run: `yarn test src/calc/calendar.test.ts && yarn test:utc`
Expected: all pass in both (the UTC run covers `src/calc`).

- [x] **Step 5: Commit**

```bash
git add src/calc/calendar.ts src/calc/calendar.test.ts
git commit -m "feat(calc): calendar helpers for days and ISO weeks in Stockholm time

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Cutting out a range and working out its savings

**Files:**
- Create: `src/test/rangeFixture.ts`
- Create: `src/calc/range.ts`
- Test: `src/calc/range.test.ts`

**Interfaces:**
- Consumes:
  - from Task 2: `dayStart`, `dayRange`, `weekRange`, `shiftDay`, `todayKey`
  - `summarize(p: ApiPeriod): Summary` from `src/calc/summary.ts`
  - `Verdict` from `src/calc/verdict.ts`
- Produces:
  - `slicePeriod(months: ApiPeriod[], from: Date, to: Date, now: Date): ApiPeriod`
  - `summarizeRange(months: ApiPeriod[], from: Date, to: Date, now: Date): RangeSummary`
  - `interface RangeSummary extends Summary { contractMonths: string[]; data: ApiPeriod }`
  - `makeMonth(label: string, days: string[], opts: { price: number; paidPerKwh: number; profile?: number; source?: ApiSource }): ApiPeriod` (test helper)

**Rules (from the spec):**
- A month's **contract price** is `summarize(month).verdict.areaAvgPrice`, worked out from the **whole** month answer, when that verdict is `saved` or `cost-more`.
- **Range savings** = Σ over the range's complete days that have a contract price: kWh × that month's price − cost paid.
- The verdict's `consumption` and `totalCost` cover all complete days in the range.
- `daysCovered` = the number of days priced. Then `Sidebar` shows "Based on n of N days" when that is fewer than `expectedDays`.

- [x] **Step 1: Write the test helper** (`src/test/rangeFixture.ts`)

```ts
import type { ApiPeriod, ApiSource } from '../api/types'
import { dayRange } from '../calc/calendar'

const HOUR = 3_600_000

/**
 * A month answer covering `days`: 1 kWh every hour, a flat price and a flat
 * profile, so the month's contract price equals `price` exactly. A profile
 * of 0 means "eSett has not published": no contract price.
 */
export function makeMonth(
  label: string,
  days: string[],
  opts: { price: number; paidPerKwh: number; profile?: number; source?: ApiSource }
): ApiPeriod {
  const consumption: ApiPeriod['consumption'] = []
  const prices: ApiPeriod['prices'] = []
  const profile: ApiPeriod['profile'] = []
  for (const day of days) {
    const { from, to } = dayRange(day)
    for (let t = from.getTime(); t < to.getTime(); t += HOUR) {
      const start = new Date(t).toISOString()
      consumption.push({ start, kwh: 1, cost: opts.paidPerKwh })
      prices.push({ start, total: opts.price })
      profile.push({ start, value: opts.profile ?? 1 })
    }
  }
  return {
    period: {
      from: dayRange(days[0]).from.toISOString(),
      to: dayRange(days[days.length - 1]).to.toISOString(),
      label,
      partial: false,
      expectedDays: days.length,
    },
    resolution: 'PT1H',
    consumption,
    prices,
    profile,
    profileAvailable: true,
    profileCorrections: [],
    gaps: [],
    source: opts.source ?? { kind: 'live' },
  }
}
```

- [x] **Step 2: Write the failing tests** (`src/calc/range.test.ts`)

```ts
import { expect, test } from 'vitest'
import { dayRange, weekRange } from './calendar'
import { slicePeriod, summarizeRange } from './range'
import { summarize } from './summary'
import { octoberApiPeriod } from '../test/apiFixture'
import { makeMonth } from '../test/rangeFixture'

const LATER = new Date('2026-12-20T12:00:00Z')
const pad = (n: number) => String(n).padStart(2, '0')
const days = (prefix: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}-${pad(from + i)}`)

test('slicing a day keeps exactly its hours, also on clock-change days', () => {
  const oct = octoberApiPeriod()
  const normal = dayRange('2026-10-24')
  const autumn = dayRange('2026-10-25')
  expect(slicePeriod([oct], normal.from, normal.to, LATER).consumption).toHaveLength(24)
  const s = slicePeriod([oct], autumn.from, autumn.to, LATER)
  expect(s.consumption).toHaveLength(25)
  expect(s.prices).toHaveLength(25)
  expect(s.period).toEqual({
    from: autumn.from.toISOString(), to: autumn.to.toISOString(), label: '2026-10-25', partial: false, expectedDays: 1,
  })
  const gapDay = dayRange('2026-10-12')
  expect(slicePeriod([oct], gapDay.from, gapDay.to, LATER).gaps).toEqual(['2026-10-12'])
  expect(s.gaps).toEqual([])
})

test('slicing a week joins two months in time order and carries notes', () => {
  const nov = makeMonth('2026-11', ['2026-11-29', '2026-11-30'], { price: 1, paidPerKwh: 1.2 })
  nov.profileCorrections = [
    { start: '2026-11-30T05:00:00.000Z', original: 800, replacement: 5 },
    { start: '2026-11-29T05:00:00.000Z', original: 900, replacement: 6 },
  ]
  const dec = makeMonth('2026-12', days('2026-12', 1, 6), {
    price: 2, paidPerKwh: 1.8, source: { kind: 'saved', savedAt: '2026-12-07T10:00:00Z', reason: 'tibber' },
  })
  const { from, to } = weekRange('2026-W49')
  const s = slicePeriod([dec, nov], from, to, LATER)
  expect(s.consumption).toHaveLength(168)
  expect(s.consumption[0].start).toBe(from.toISOString())
  expect(s.profileCorrections.map((c) => c.start)).toEqual(['2026-11-30T05:00:00.000Z'])
  expect(s.source?.kind).toBe('saved')
  expect(s.period.expectedDays).toBe(7)
  expect(s.period.partial).toBe(false)
})

test('the current week is partial and expects only the days before today', () => {
  const dec = makeMonth('2026-12', days('2026-12', 1, 3), { price: 2, paidPerKwh: 1.8 })
  const { from, to } = weekRange('2026-W49')
  const s = slicePeriod([dec], from, to, new Date('2026-12-04T12:00:00Z'))
  expect(s.period.partial).toBe(true)
  expect(s.period.expectedDays).toBe(4) // 30 Nov – 3 Dec
})

test('a week spanning two months uses each month’s contract price', () => {
  const nov = makeMonth('2026-11', ['2026-11-30'], { price: 1, paidPerKwh: 1.2 })
  const dec = makeMonth('2026-12', days('2026-12', 1, 6), { price: 2, paidPerKwh: 1.8 })
  const { from, to } = weekRange('2026-W49')
  const r = summarizeRange([nov, dec], from, to, LATER)
  // Contract: 24 kWh × 1 + 144 kWh × 2 = 312 kr. Paid: 24 × 1.2 + 144 × 1.8 = 288 kr.
  expect(r.verdict.kind).toBe('saved')
  expect(r.verdict.potentialCost).toBeCloseTo(312, 9)
  expect(r.verdict.totalCost).toBeCloseTo(288, 9)
  expect(r.verdict.difference).toBeCloseTo(24, 9)
  expect(r.verdict.consumption).toBeCloseTo(168, 9)
  expect(r.verdict.areaAvgPrice).toBeCloseTo(312 / 168, 9)
  expect(r.verdict.percent).toBeCloseTo((24 / 312) * 100, 9)
  expect(r.contractMonths).toEqual(['2026-11', '2026-12'])
  expect(r.daysCovered).toBe(7)
  expect(r.expectedDays).toBe(7)
})

test('a month without a contract price yet: only the other month’s days count', () => {
  const nov = makeMonth('2026-11', ['2026-11-30'], { price: 1, paidPerKwh: 1.2 })
  const dec = makeMonth('2026-12', days('2026-12', 1, 6), { price: 2, paidPerKwh: 1.8, profile: 0 })
  const { from, to } = weekRange('2026-W49')
  const r = summarizeRange([nov, dec], from, to, LATER)
  expect(r.verdict.kind).toBe('cost-more')
  expect(r.verdict.difference).toBeCloseTo(24 - 28.8, 9)
  expect(r.verdict.consumption).toBeCloseTo(168, 9) // all days still count as used
  expect(r.contractMonths).toEqual(['2026-11'])
  expect(r.daysCovered).toBe(1)
})

test('no contract price at all: own numbers, no comparison', () => {
  const dec = makeMonth('2026-12', ['2026-12-01'], { price: 2, paidPerKwh: 1.8, profile: 0 })
  const { from, to } = dayRange('2026-12-01')
  const r = summarizeRange([dec], from, to, LATER)
  expect(r.verdict.kind).toBe('unavailable')
  expect(r.verdict.difference).toBeNull()
  expect(r.verdict.consumption).toBeCloseTo(24, 9)
  expect(r.contractMonths).toEqual([])
})

test('a day uses the month’s price even when its own profile is not published yet', () => {
  const dec = makeMonth('2026-12', days('2026-12', 1, 4), { price: 2, paidPerKwh: 1.8 })
  for (const p of dec.profile) if (p.start >= dayRange('2026-12-04').from.toISOString()) p.value = 0
  const { from, to } = dayRange('2026-12-04')
  const r = summarizeRange([dec], from, to, LATER)
  expect(r.verdict.kind).toBe('saved')
  expect(r.verdict.difference).toBeCloseTo(24 * 2 - 24 * 1.8, 9)
})

test('no usage: empty', () => {
  const dec = makeMonth('2026-12', ['2026-12-01'], { price: 2, paidPerKwh: 1.8 })
  const { from, to } = dayRange('2026-12-02')
  expect(summarizeRange([dec], from, to, LATER).verdict.kind).toBe('empty')
})

test('cross-check: October’s days and weeks add up to the October verdict', () => {
  const oct = octoberApiPeriod()
  const month = summarize(oct).verdict
  let dayDiff = 0
  let dayKwh = 0
  for (const day of days('2026-10', 1, 31)) {
    const { from, to } = dayRange(day)
    const v = summarizeRange([oct], from, to, LATER).verdict
    dayDiff += v.difference ?? 0
    dayKwh += v.consumption
  }
  expect(dayDiff).toBeCloseTo(month.difference!, 2)
  expect(dayKwh).toBeCloseTo(month.consumption, 6)

  // Weeks 40–44 limited to October's days (the fixture has only October).
  let weekDiff = 0
  for (const w of ['2026-W40', '2026-W41', '2026-W42', '2026-W43', '2026-W44']) {
    const r = weekRange(w)
    const from = new Date(Math.max(r.from.getTime(), Date.parse(oct.period.from)))
    const to = new Date(Math.min(r.to.getTime(), Date.parse(oct.period.to)))
    weekDiff += summarizeRange([oct], from, to, LATER).verdict.difference ?? 0
  }
  expect(weekDiff).toBeCloseTo(month.difference!, 2)
})
```

- [x] **Step 3: Run them and see them fail**

Run: `yarn test src/calc/range.test.ts`
Expected: FAIL, cannot resolve `./range`.

- [x] **Step 4: Implement** (`src/calc/range.ts`)

```ts
import type { ApiPeriod, ApiSource } from '../api/types'
import { dayStart, shiftDay, todayKey } from './calendar'
import { summarize, type Summary } from './summary'
import { stockholmDateKey } from './time'
import type { Verdict } from './verdict'

export interface RangeSummary extends Summary {
  /** Months whose contract price the verdict uses ("YYYY-MM"), in order. */
  contractMonths: string[]
  /** The range's own data, for charts and notes. */
  data: ApiPeriod
}

/**
 * One ApiPeriod for the half-open range [from, to) cut out of month answers
 * (one or two). Slots, gaps and corrections outside the range are dropped.
 */
export function slicePeriod(months: ApiPeriod[], from: Date, to: Date, now: Date): ApiPeriod {
  const a = from.getTime()
  const b = to.getTime()
  const inside = (iso: string) => {
    const t = Date.parse(iso)
    return t >= a && t < b
  }
  const sorted = [...months].sort((x, y) => Date.parse(x.period.from) - Date.parse(y.period.from))
  const today = dayStart(todayKey(now)).getTime()
  const end = Math.min(b, today)
  let expectedDays = 0
  for (let d = stockholmDateKey(from); dayStart(d).getTime() < end; d = shiftDay(d, 1)) expectedDays++

  return {
    period: { from: from.toISOString(), to: to.toISOString(), label: stockholmDateKey(from), partial: b > today, expectedDays },
    resolution: sorted[0]?.resolution ?? 'PT1H',
    consumption: sorted.flatMap((m) => m.consumption.filter((x) => inside(x.start))),
    prices: sorted.flatMap((m) => m.prices.filter((x) => inside(x.start))),
    profile: sorted.flatMap((m) => m.profile.filter((x) => inside(x.start))),
    profileAvailable: sorted.some((m) => m.profileAvailable),
    profileCorrections: sorted.flatMap((m) => m.profileCorrections.filter((x) => inside(x.start))),
    gaps: sorted.flatMap((m) => m.gaps.filter((day) => inside(dayStart(day).toISOString()))),
    source: pickSource(sorted.map((m) => m.source ?? { kind: 'live' })),
  }
}

/** A saved fallback wins, so its note is shown; all settled stays settled. */
function pickSource(s: ApiSource[]): ApiSource {
  const saved = s.find((x) => x.kind === 'saved')
  if (saved) return saved
  if (s.length > 0 && s.every((x) => x.kind === 'saved-settled')) return s[0]
  return { kind: 'live' }
}

const comparable = (v: Verdict) => (v.kind === 'saved' || v.kind === 'cost-more') && v.areaAvgPrice !== null

/**
 * Savings for a day or week. A monthly-average contract charges one price
 * for every kWh of the month (the month's profile-weighted average over the
 * whole month), so each complete day is priced with its own month's price.
 * The days of a month therefore add up exactly to the month verdict.
 */
export function summarizeRange(months: ApiPeriod[], from: Date, to: Date, now: Date): RangeSummary {
  const data = slicePeriod(months, from, to, now)
  const base = summarize(data)

  const contractPrice = new Map<string, number>()
  for (const m of months) {
    const v = summarize(m).verdict
    if (comparable(v)) contractPrice.set(m.period.label, v.areaAvgPrice!)
  }

  let kwh = 0
  let paid = 0
  let potential = 0
  let pricedDays = 0
  const used = new Set<string>()
  for (const d of base.aggregation.days) {
    const month = stockholmDateKey(d.startTime).slice(0, 7)
    const price = contractPrice.get(month)
    if (price === undefined) continue
    pricedDays++
    used.add(month)
    kwh += d.consumption
    paid += d.totalCost
    potential += d.consumption * price
  }

  if (pricedDays === 0 || kwh <= 0) {
    const v = base.verdict
    const verdict: Verdict = comparable(v)
      ? { ...v, kind: 'unavailable', potentialCost: null, difference: null, percent: null, areaAvgPrice: null }
      : v
    return { ...base, verdict, contractMonths: [], data }
  }

  const consumption = base.aggregation.days.reduce((s, d) => s + d.consumption, 0)
  const totalCost = base.aggregation.days.reduce((s, d) => s + d.totalCost, 0)
  const difference = potential - paid
  return {
    ...base,
    verdict: {
      kind: difference >= 0 ? 'saved' : 'cost-more',
      consumption,
      totalCost,
      avgPrice: consumption > 0 ? totalCost / consumption : null,
      potentialCost: potential,
      difference,
      percent: (difference / potential) * 100,
      areaAvgPrice: potential / kwh,
    },
    daysCovered: pricedDays,
    contractMonths: [...used].sort(),
    data,
  }
}
```

- [x] **Step 5: Run them in both time zones and see them pass**

Run: `yarn test src/calc && yarn test:utc`
Expected: all pass. If the cross-check fails, do **not** loosen the tolerance. Find the slot that is dropped or double-counted (compare `slicePeriod` slot counts per day with the month's) and report it.

- [x] **Step 6: Commit**

```bash
git add src/calc/range.ts src/calc/range.test.ts src/test/rangeFixture.ts
git commit -m "feat(calc): day/week savings priced with each month's contract price

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Loading Day and Week data in the browser

**Files:**
- Modify: `src/state/viewState.ts`, `src/state/usePeriodData.ts`, `src/api/types.ts`, `src/api/client.ts`
- Create: `src/state/useRangeData.ts`, `src/state/useDayPrices.ts`
- Tests:
  - Modify `src/state/viewState.test.ts`.
  - Create `src/state/useRangeData.test.tsx` and `src/state/useDayPrices.test.tsx`.
  - Extend `src/api/client.test.ts`.

**Interfaces:**
- Consumes: Task 2 helpers, Task 3 `summarizeRange`/`RangeSummary`/`makeMonth`, and the existing `loadPeriod`/`peekPeriod`/`getPeriod`.
- Produces:
  - `PeriodSelection` gains `{ kind: 'day'; day: string }` and `{ kind: 'week'; week: string }`.
  - `parseView`/`serializeView` support `?day=YYYY-MM-DD` and `?week=YYYY-Www`.
  - `interface ApiDayPrices { day: string; resolution: Resolution; prices: ApiPrice[] }` in `src/api/types.ts`.
  - `getDayPrices(home: string, day: string, signal?: AbortSignal): Promise<ApiDayPrices>` in `src/api/client.ts`.
  - `useRangeData(home: string | null, sel: PeriodSelection, now: () => Date, fetcher?: typeof getPeriod): RangeState & { retry: () => void }`, where `RangeState = { status: 'idle' } | { status: 'loading' } | { status: 'ready'; summary: RangeSummary } | { status: 'error'; error: ApiError }`.
  - `rangePlan(home, sel, now): { key: string; months: string[]; from: Date; to: Date } | null`.
  - `useDayPrices(home: string | null, day: string | null, fetcher?: typeof getDayPrices): DayPricesState`, where `DayPricesState = { status: 'idle' } | { status: 'loading' } | { status: 'ready'; prices: ApiPrice[] } | { status: 'error' }`.
  - `clearDayPriceMemory(): void`.

- [x] **Step 1: Write the failing view-state tests** (append to `src/state/viewState.test.ts`; keep its existing imports and add `parseView`, `serializeView` if missing)

```ts
test('day and week addresses', () => {
  const now = new Date('2026-12-05T10:00:00Z')
  expect(parseView('?day=2026-12-04', now).period).toEqual({ kind: 'day', day: '2026-12-04' })
  expect(parseView('?day=2026-12-05', now).period.kind).toBe('month') // today: no usage yet
  expect(parseView('?day=2026-02-30', now).period.kind).toBe('month')
  expect(parseView('?week=2026-W49', now).period).toEqual({ kind: 'week', week: '2026-W49' })
  expect(parseView('?week=2026-W50', now).period.kind).toBe('month') // future week
  expect(parseView('?week=2027-W53', now).period.kind).toBe('month') // no such week
  expect(serializeView({ home: 'h1', period: { kind: 'day', day: '2026-12-04' } })).toBe('?home=h1&day=2026-12-04')
  expect(serializeView({ home: null, period: { kind: 'week', week: '2026-W49' } })).toBe('?week=2026-W49')
})
```

- [x] **Step 2: Run it and see it fail**

Run: `yarn test src/state/viewState.test.ts`
Expected: FAIL (the day comes back as a month).

- [x] **Step 3: Implement the view state** (`src/state/viewState.ts`)

Replace the `PeriodSelection` type:

```ts
export type PeriodSelection =
  | { kind: 'day'; day: string }
  | { kind: 'week'; week: string }
  | { kind: 'month'; month: string }
  | { kind: 'year'; year: string }
  | { kind: 'last32' }
```

Add `import { currentWeek, isValidDay, isValidWeek, yesterdayKey } from '../calc/calendar'`. In `parseView`, right after the `last32` line, add:

```ts
  const day = q.get('day')
  if (day && isValidDay(day) && day <= yesterdayKey(now)) return { home, period: { kind: 'day', day } }
  const week = q.get('week')
  if (week && isValidWeek(week) && week <= currentWeek(now)) return { home, period: { kind: 'week', week } }
```

In `serializeView`, replace the period lines with:

```ts
  if (v.period.kind === 'month') q.set('month', v.period.month)
  else if (v.period.kind === 'year') q.set('year', v.period.year)
  else if (v.period.kind === 'day') q.set('day', v.period.day)
  else if (v.period.kind === 'week') q.set('week', v.period.week)
  else q.set('range', 'last32')
```

- [x] **Step 4: Keep the month loader to month and last32** (`src/state/usePeriodData.ts`, `src/api/client.ts`)

In `usePeriodData.ts`, replace `keyOf` with:

```ts
function keyOf(home: string, sel: PeriodSelection): string {
  if (sel.kind === 'month') return `${home}|${sel.month}`
  if (sel.kind === 'last32') return `${home}|last32`
  throw new Error(`${sel.kind} is not loaded as one period`)
}
```

and in `usePeriodData` replace the `key` line with:

```ts
  // Year, week and day are built from months elsewhere; this hook stays idle for them.
  const key = home && (sel.kind === 'month' || sel.kind === 'last32') ? keyOf(home, sel) : null
```

In `client.ts`, replace the first line of `getPeriod` with:

```ts
  if (sel.kind !== 'month' && sel.kind !== 'last32') throw new Error(`${sel.kind} is built from months`)
```

Add to `src/api/types.ts`:

```ts
export interface ApiDayPrices {
  day: string
  resolution: Resolution
  prices: ApiPrice[]
}
```

Add to `client.ts` (import `ApiDayPrices`):

```ts
export const getDayPrices = (home: string, day: string, signal?: AbortSignal) =>
  getJson<ApiDayPrices>(`/api/prices?${new URLSearchParams({ home, day }).toString()}`, signal)
```

Add a client test in `src/api/client.test.ts`, following that file's existing fetch-stub pattern: call `getDayPrices('h1', '2026-12-04')` and assert the requested URL is `/api/prices?home=h1&day=2026-12-04`.

Run: `yarn test src/state src/api && yarn tsc --noEmit -p .`
Expected: pass. If `tsc` reports a `switch`/ternary over `PeriodSelection` that no longer covers every kind (for example in `TopBar.tsx` or `App.tsx`), make day and week fall into the existing `last32`/default branch for now. Task 6 gives them real UI.

- [x] **Step 5: Write the failing loader tests** (`src/state/useRangeData.test.tsx`)

```tsx
import { beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { ApiError } from '../api/types'
import { makeMonth } from '../test/rangeFixture'
import { clearPeriodMemory } from './usePeriodData'
import { rangePlan, useRangeData } from './useRangeData'

beforeEach(() => clearPeriodMemory())

const now = () => new Date('2026-12-05T10:00:00Z')
const nov = makeMonth('2026-11', ['2026-11-30'], { price: 1, paidPerKwh: 1.2 })
const dec = makeMonth('2026-12', ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], { price: 2, paidPerKwh: 1.8 })
const byMonth = (sel: { kind: string; month?: string }) => (sel.month === '2026-11' ? nov : dec)

test('plans the months a day or week needs, never a future month', () => {
  expect(rangePlan('h1', { kind: 'day', day: '2026-12-04' }, now())?.months).toEqual(['2026-12'])
  expect(rangePlan('h1', { kind: 'week', week: '2026-W49' }, now())?.months).toEqual(['2026-11', '2026-12'])
  const yearEnd = rangePlan('h1', { kind: 'week', week: '2026-W53' }, new Date('2026-12-29T10:00:00Z'))
  expect(yearEnd?.months).toEqual(['2026-12'])
  expect(rangePlan(null, { kind: 'day', day: '2026-12-04' }, now())).toBeNull()
  expect(rangePlan('h1', { kind: 'month', month: '2026-12' }, now())).toBeNull()
})

test('a week loads both months and sums with each month’s price', async () => {
  const fetcher = vi.fn(async (_h: string, sel: { kind: string; month?: string }) => byMonth(sel))
  const { result } = renderHook(() => useRangeData('h1', { kind: 'week', week: '2026-W49' }, now, fetcher))
  expect(result.current.status).toBe('loading')
  await waitFor(() => expect(result.current.status).toBe('ready'))
  expect(fetcher).toHaveBeenCalledTimes(2)
  if (result.current.status === 'ready') expect(result.current.summary.contractMonths).toEqual(['2026-11', '2026-12'])
})

test('stepping days within a loaded month needs no new request', async () => {
  const fetcher = vi.fn(async (_h: string, sel: { kind: string; month?: string }) => byMonth(sel))
  const { result, rerender } = renderHook(({ day }) => useRangeData('h1', { kind: 'day', day }, now, fetcher), {
    initialProps: { day: '2026-12-03' },
  })
  await waitFor(() => expect(result.current.status).toBe('ready'))
  rerender({ day: '2026-12-02' })
  expect(result.current.status).toBe('ready')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('error, then retry', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new ApiError('tibber_unreachable')).mockResolvedValue(dec)
  const { result } = renderHook(() => useRangeData('h1', { kind: 'day', day: '2026-12-04' }, now, fetcher))
  await waitFor(() => expect(result.current.status).toBe('error'))
  if (result.current.status === 'error') expect(result.current.error.code).toBe('tibber_unreachable')
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.status).toBe('ready'))
})

test('idle for month, year and last32', () => {
  const { result } = renderHook(() => useRangeData('h1', { kind: 'month', month: '2026-11' }, now, vi.fn()))
  expect(result.current.status).toBe('idle')
})
```

And `src/state/useDayPrices.test.tsx`:

```tsx
import { beforeEach, expect, test, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { ApiError } from '../api/types'
import { clearDayPriceMemory, useDayPrices } from './useDayPrices'

beforeEach(() => clearDayPriceMemory())

const answer = { day: '2026-12-04', resolution: 'PT15M' as const, prices: [{ start: '2026-12-03T23:00:00Z', total: 1.1 }] }

test('loads once and remembers', async () => {
  const fetcher = vi.fn(async () => answer)
  const { result } = renderHook(() => useDayPrices('h1', '2026-12-04', fetcher))
  await waitFor(() => expect(result.current.status).toBe('ready'))
  if (result.current.status === 'ready') expect(result.current.prices).toHaveLength(1)
  const again = renderHook(() => useDayPrices('h1', '2026-12-04', fetcher))
  expect(again.result.current.status).toBe('ready')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('a failure is reported, not thrown', async () => {
  const fetcher = vi.fn(async () => {
    throw new ApiError('tibber_unreachable')
  })
  const { result } = renderHook(() => useDayPrices('h1', '2026-12-04', fetcher))
  await waitFor(() => expect(result.current.status).toBe('error'))
})

test('idle without a day', () => {
  const { result } = renderHook(() => useDayPrices('h1', null, vi.fn()))
  expect(result.current.status).toBe('idle')
})
```

- [x] **Step 6: Run them and see them fail**

Run: `yarn test src/state`
Expected: FAIL, cannot resolve `./useRangeData` / `./useDayPrices`.

- [x] **Step 7: Implement** `src/state/useRangeData.ts`

```ts
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getPeriod, toApiError } from '../api/client'
import type { ApiError, ApiPeriod } from '../api/types'
import { dayRange, monthsInRange, weekDays, weekRange } from '../calc/calendar'
import { summarizeRange, type RangeSummary } from '../calc/range'
import { loadPeriod, peekPeriod } from './usePeriodData'
import { stockholmMonth, type PeriodSelection } from './viewState'

export type RangeState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; summary: RangeSummary }
  | { status: 'error'; error: ApiError }

interface Plan {
  key: string
  months: string[]
  from: Date
  to: Date
}

/** The time range of a day or week and the months to load (a future month is never asked for). */
export function rangePlan(home: string | null, sel: PeriodSelection, now: Date): Plan | null {
  if (!home) return null
  if (sel.kind === 'day') return { key: `${home}|day|${sel.day}`, months: [sel.day.slice(0, 7)], ...dayRange(sel.day) }
  if (sel.kind === 'week') {
    const days = weekDays(sel.week)
    const current = stockholmMonth(now)
    return {
      key: `${home}|week|${sel.week}`,
      months: monthsInRange(days[0], days[6]).filter((m) => m <= current),
      ...weekRange(sel.week),
    }
  }
  return null
}

function fromMemory(home: string, plan: Plan, now: Date): RangeSummary | null {
  const data = plan.months.map((month) => peekPeriod(home, { kind: 'month', month }))
  if (data.some((d) => d === undefined)) return null
  return summarizeRange(data as ApiPeriod[], plan.from, plan.to, now)
}

/** Loads the month(s) behind a day or week through the shared month memory and works out its savings. */
export function useRangeData(
  home: string | null,
  sel: PeriodSelection,
  now: () => Date,
  fetcher: typeof getPeriod = getPeriod
): RangeState & { retry: () => void } {
  const nowRef = useRef(now)
  nowRef.current = now
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const selKey = sel.kind === 'day' ? sel.day : sel.kind === 'week' ? sel.week : ''
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plan = useMemo(() => rangePlan(home, sel, nowRef.current()), [home, sel.kind, selKey])
  const key = plan?.key ?? null
  const [state, setState] = useState<RangeState & { key: string | null }>({ key: null, status: 'idle' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!home || !plan) {
      setState((prev) => (prev.status === 'idle' && prev.key === null ? prev : { key: null, status: 'idle' }))
      return
    }
    const hit = fromMemory(home, plan, nowRef.current())
    if (hit) {
      setState({ key: plan.key, status: 'ready', summary: hit })
      return
    }
    let cancelled = false
    setState({ key: plan.key, status: 'loading' })
    Promise.all(plan.months.map((month) => loadPeriod(home, { kind: 'month', month }, fetcherRef.current))).then(
      (data) => {
        if (!cancelled) {
          setState({ key: plan.key, status: 'ready', summary: summarizeRange(data, plan.from, plan.to, nowRef.current()) })
        }
      },
      (e: unknown) => {
        if (!cancelled) setState({ key: plan.key, status: 'error', error: toApiError(e) })
      }
    )
    return () => {
      cancelled = true
    }
    // `plan` is fully described by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])

  const retry = useCallback(() => setAttempt((a) => a + 1), [])

  // Never show another range's state: until the effect catches up, use memory or "loading".
  let current: RangeState
  if (state.key === key) {
    const { key: _k, ...rest } = state
    current = rest
  } else {
    const hit = home && plan ? fromMemory(home, plan, nowRef.current()) : null
    current = hit ? { status: 'ready', summary: hit } : key ? { status: 'loading' } : { status: 'idle' }
  }
  return { ...current, retry }
}
```

And `src/state/useDayPrices.ts`:

```ts
import { useEffect, useRef, useState } from 'react'
import { getDayPrices } from '../api/client'
import type { ApiPrice } from '../api/types'

export type DayPricesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; prices: ApiPrice[] }
  | { status: 'error' }

// 15-minute prices already loaded this session (a past day never changes).
const memory = new Map<string, ApiPrice[]>()
export const clearDayPriceMemory = () => memory.clear()

/** One day's 15-minute prices for the Day chart. A failure is a state, never thrown: the chart falls back to hourly prices. */
export function useDayPrices(
  home: string | null,
  day: string | null,
  fetcher: typeof getDayPrices = getDayPrices
): DayPricesState {
  const key = home && day ? `${home}|${day}` : null
  const [state, setState] = useState<DayPricesState & { key: string | null }>({ key: null, status: 'idle' })
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  useEffect(() => {
    if (!home || !day || !key) {
      setState((prev) => (prev.status === 'idle' && prev.key === null ? prev : { key: null, status: 'idle' }))
      return
    }
    const hit = memory.get(key)
    if (hit) {
      setState({ key, status: 'ready', prices: hit })
      return
    }
    let cancelled = false
    setState({ key, status: 'loading' })
    fetcherRef.current(home, day).then(
      (r) => {
        memory.set(key, r.prices)
        if (!cancelled) setState({ key, status: 'ready', prices: r.prices })
      },
      () => {
        if (!cancelled) setState({ key, status: 'error' })
      }
    )
    return () => {
      cancelled = true
    }
  }, [home, day, key])

  if (state.key !== key) {
    const hit = key ? memory.get(key) : undefined
    return hit ? { status: 'ready', prices: hit } : key ? { status: 'loading' } : { status: 'idle' }
  }
  const { key: _k, ...rest } = state
  return rest
}
```

- [x] **Step 8: Run everything and see it pass**

Run: `yarn test && yarn tsc --noEmit -p .`
Expected: all tests pass, no type errors.

- [x] **Step 9: Commit**

```bash
git add src/state src/api
git commit -m "feat(state): day/week selections, range loader and 15-minute price loader

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Text, formats and one-decimal amounts

**Files:**
- Modify: `src/i18n/en.ts`, `src/i18n/sv.ts`, `src/i18n/format.ts`, `src/components/verdictText.ts`, `src/components/Sidebar.tsx`
- Tests:
  - Modify `src/i18n/format.test.ts`.
  - Create `src/components/Sidebar.range.test.tsx`.

**Interfaces:**
- Produces:
  - **Message keys** (EN and SV): `period.day`, `period.week`, `period.weekLabel`, `period.weekSoFar`, `nav.previousDay`, `nav.nextDay`, `nav.previousWeek`, `nav.nextWeek`, `metrics.contractPrice`, `verdict.waitingArea`, `state.emptyDay`, `state.emptyWeek`, `chart.day.title`, `chart.day.usage`, `chart.day.price15`, `chart.day.priceHourly`, `chart.day.typical`, `chart.day.explain`, `chart.day.priceFallback`, `chart.day.summary`.
  - **Formatters:**
    - `formatKrSmall(v: number, lang: Lang): string`: one decimal when |v| rounds below 10, else `formatKr`.
    - `formatDayLong(day: string, lang: Lang): string`: "Friday 4 December 2026" / "fredag 4 december 2026".
    - `formatDayShort(day: string, lang: Lang): string`: "30 Nov" / "30 nov.".
  - **`verdictText`** gets a 6th parameter `range = false`. When true, amounts use `formatKrSmall` and the unavailable detail is `verdict.waitingArea`.
  - **`Sidebar`** gets the prop `range?: boolean`. It is passed on to `verdictText`, and the energy cost uses `formatKrSmall`.

- [x] **Step 1: Add the strings.** In `src/i18n/en.ts`, insert next to the related keys:

```ts
  'nav.previousDay': 'Previous day',
  'nav.nextDay': 'Next day',
  'nav.previousWeek': 'Previous week',
  'nav.nextWeek': 'Next week',
  'period.day': 'Day',
  'period.week': 'Week',
  'period.weekLabel': 'Week {week} · {range}',
  'period.weekSoFar': 'Week {week} so far ({range})',
  'metrics.contractPrice': 'Monthly contract price ({months})',
  'verdict.waitingArea': 'The comparison appears when eSett publishes the area data, usually within 2 days.',
  'state.emptyDay': 'No usage data for this day.',
  'state.emptyWeek': 'No usage data for this week.',
  'chart.day.title': 'Hour by hour',
  'chart.day.usage': 'Your usage (kWh)',
  'chart.day.price15': 'Price per 15 min (kr/kWh)',
  'chart.day.priceHourly': 'Price per hour (kr/kWh)',
  'chart.day.typical': 'Typical home, same total (kWh)',
  'chart.day.explain':
    'The bars show how much electricity you used each hour. The stepped line is your price, which can change every 15 minutes. The dotted line shows how a typical home in your area would have spread the same amount of electricity over the day: where your bars are lower than the line in expensive hours, hourly metering pays off.',
  'chart.day.priceFallback': '15-minute prices are not available right now; showing hourly prices.',
  'chart.day.summary': 'You used the most electricity around {hour}:00. Prices ranged from {min} to {max}.',
```

In `src/i18n/sv.ts`, the same keys:

```ts
  'nav.previousDay': 'Föregående dag',
  'nav.nextDay': 'Nästa dag',
  'nav.previousWeek': 'Föregående vecka',
  'nav.nextWeek': 'Nästa vecka',
  'period.day': 'Dag',
  'period.week': 'Vecka',
  'period.weekLabel': 'Vecka {week} · {range}',
  'period.weekSoFar': 'Vecka {week} hittills ({range})',
  'metrics.contractPrice': 'Månadsmedelpris ({months})',
  'verdict.waitingArea': 'Jämförelsen visas när eSett publicerar områdesdata, oftast inom 2 dagar.',
  'state.emptyDay': 'Ingen förbrukning för den här dagen.',
  'state.emptyWeek': 'Ingen förbrukning för den här veckan.',
  'chart.day.title': 'Timme för timme',
  'chart.day.usage': 'Din förbrukning (kWh)',
  'chart.day.price15': 'Pris per kvart (kr/kWh)',
  'chart.day.priceHourly': 'Pris per timme (kr/kWh)',
  'chart.day.typical': 'Typiskt hem, samma total (kWh)',
  'chart.day.explain':
    'Staplarna visar hur mycket el du använde varje timme. Trappstegslinjen är ditt pris, som kan ändras var 15:e minut. Den prickade linjen visar hur ett typiskt hem i ditt område hade fördelat samma mängd el över dygnet: där dina staplar ligger under linjen under dyra timmar lönar sig timmätning.',
  'chart.day.priceFallback': 'Kvartspriser går inte att hämta just nu; visar timpriser.',
  'chart.day.summary': 'Du använde mest el runt {hour}:00. Priset låg mellan {min} och {max}.',
```

- [x] **Step 2: Write the failing format tests** (append to `src/i18n/format.test.ts`; add the new names to its import from `./format`)

```ts
test('small kronor amounts get one decimal', () => {
  expect(formatKrSmall(3.24, 'en')).toBe('3.2 kr')
  expect(formatKrSmall(3.24, 'sv')).toBe('3,2 kr')
  expect(formatKrSmall(9.96, 'en')).toBe('10 kr')
  expect(formatKrSmall(12.4, 'en')).toBe('12 kr')
})

test('long and short day names', () => {
  expect(formatDayLong('2026-12-04', 'en')).toBe('Friday 4 December 2026')
  expect(formatDayLong('2026-12-04', 'sv')).toBe('fredag 4 december 2026')
  expect(formatDayShort('2026-11-30', 'en')).toBe('30 Nov')
  expect(formatDayShort('2026-11-30', 'sv')).toBe('30 nov.')
})
```

- [x] **Step 3: Run them and see them fail**

Run: `yarn test src/i18n`
Expected: FAIL, the three new functions are not exported. The i18n key-parity tests already pass.

- [x] **Step 4: Implement the formatters** (append to `src/i18n/format.ts`)

```ts
/** Kronor with one decimal under 10 kr (Day and Week, where amounts are small), else whole kronor. */
export function formatKrSmall(v: number, lang: Lang): string {
  return Math.abs(Math.round(v * 10) / 10) < 10 ? `${formatNumber(v, lang, 1)} kr` : formatKr(v, lang)
}

const noonUtc = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12))
}

/** "Friday 4 December 2026" / "fredag 4 december 2026", the same order in both languages. */
export function formatDayLong(day: string, lang: Lang): string {
  const parts = new Intl.DateTimeFormat(locale(lang), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).formatToParts(noonUtc(day))
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}`
}

/** "30 Nov" / "30 nov.". */
export const formatDayShort = (day: string, lang: Lang) => formatDayLabel(noonUtc(day), lang)
```

- [x] **Step 5: Write the failing Sidebar test** (`src/components/Sidebar.range.test.tsx`)

```tsx
import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LanguageProvider } from '../i18n'
import { Sidebar } from './Sidebar'
import type { Verdict } from '../calc/verdict'

const verdict = (over: Partial<Verdict>): Verdict => ({
  kind: 'saved', consumption: 30, totalCost: 6.5, potentialCost: 9.74, difference: 3.24, percent: 33.3,
  avgPrice: 0.22, areaAvgPrice: 0.32, ...over,
})
const show = (v: Verdict, range: boolean) =>
  render(
    <LanguageProvider initial="en">
      <Sidebar summary={{ verdict: v, daysCovered: 1, expectedDays: 1 }} range={range} />
    </LanguageProvider>
  )

test('day/week amounts under 10 kr keep one decimal', () => {
  show(verdict({}), true)
  expect(screen.getByRole('heading', { name: 'You saved 3.2 kr' })).toBeInTheDocument()
  expect(screen.getByText('6.5 kr')).toBeInTheDocument()
})

test('the month view keeps whole kronor', () => {
  show(verdict({}), false)
  expect(screen.getByRole('heading', { name: 'You saved 3 kr' })).toBeInTheDocument()
})

test('no comparison yet explains the eSett delay', () => {
  show(verdict({ kind: 'unavailable', potentialCost: null, difference: null, percent: null, areaAvgPrice: null }), true)
  expect(screen.getByText(/usually within 2 days/)).toBeInTheDocument()
})
```

Run: `yarn test src/components/Sidebar.range.test.tsx`
Expected: FAIL (the `range` prop is unknown; the heading is "You saved 3 kr").

- [x] **Step 6: Implement**

In `src/components/verdictText.ts`:
- Import `formatKrSmall`.
- Change the signature to `export function verdictText(v: Verdict, t: T, lang: Lang, year?: string, firstProfileMonth: string | null = null, range = false)`.
- Add `const kr = range ? formatKrSmall : formatKr` at the top and use `kr(...)` for both `amount`s.
- In the final non-year `return`, use `detail: range ? t('verdict.waitingArea') : t('verdict.unavailableDetail')`.

In `src/components/Sidebar.tsx`:
- Add the prop `range = false` (type `range?: boolean`, doc comment `/** Day or week: small amounts keep a decimal; unavailable explains the eSett delay. */`).
- Call `verdictText(v, t, lang, year, firstProfileMonth, range)`.
- Change the energy cost metric to `[t('metrics.totalCost'), range ? formatKrSmall(v.totalCost, lang) : formatKr(v.totalCost, lang)]` (import `formatKrSmall`).

- [x] **Step 7: Run everything and see it pass**

Run: `yarn test && yarn tsc --noEmit -p .`
Expected: all pass.

- [x] **Step 8: Commit**

```bash
git add src/i18n src/components/verdictText.ts src/components/Sidebar.tsx src/components/Sidebar.range.test.tsx
git commit -m "feat(ui): day/week text in English and Swedish; one decimal under 10 kr

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Tabs and arrows for Day and Week

**Files:**
- Create: `src/components/StepNav.tsx`, `src/components/periodLabels.ts`
- Modify: `src/components/PeriodMenu.tsx`, `src/components/TopBar.tsx`, `src/App.tsx` (pass two props only)
- Tests: create `src/components/periodLabels.test.ts`, modify `src/components/TopBar.test.tsx`

**Interfaces:**
- Consumes:
  - Task 2: `shiftDay`, `shiftWeek`, `weekDays`, `weekNumber`, `yesterdayKey`, `currentWeek`
  - Task 5: `formatDayLong`, `formatDayShort`, and the new keys
- Produces:
  - `StepNav(props: { label: string; prevLabel: string; nextLabel: string; atMax: boolean; onPrev: () => void; onNext: () => void })`
  - `weekHeader(week: string, maxDay: string, t: T, lang: Lang): string`
  - **`TopBar`** gets the required props `maxDay: string` (yesterday) and `maxWeek: string` (current week).
  - **`PeriodMenu`** gets the required props `lastDay: string` and `lastWeek: string`. Its buttons are ordered Day, Week, Month, Year, Last 32 days.

- [x] **Step 1: Write the failing label test** (`src/components/periodLabels.test.ts`)

```ts
import { expect, test } from 'vitest'
import { translate } from '../i18n'
import { weekHeader } from './periodLabels'

const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('en', k, v)

test('a finished week names its dates and year', () => {
  expect(weekHeader('2026-W48', '2026-12-04', t, 'en')).toBe('Week 48 · 23 Nov – 29 Nov 2026')
})

test('the current week reads "so far" up to yesterday', () => {
  expect(weekHeader('2026-W49', '2026-12-04', t, 'en')).toBe('Week 49 so far (30 Nov – 4 Dec)')
})

test('a week without a finished day yet is named plainly', () => {
  expect(weekHeader('2026-W50', '2026-12-06', t, 'en')).toBe('Week 50 · 7 Dec – 13 Dec 2026')
})
```

Run: `yarn test src/components/periodLabels.test.ts`
Expected: FAIL, cannot resolve `./periodLabels`.

- [x] **Step 2: Implement** `src/components/periodLabels.ts`

```ts
import type { Lang, MessageKey } from '../i18n'
import { formatDayShort } from '../i18n/format'
import { weekDays, weekNumber } from '../calc/calendar'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string

/** "Week 49 · 30 Nov – 6 Dec 2026", or "Week 49 so far (30 Nov – 4 Dec)" while the week is running. */
export function weekHeader(week: string, maxDay: string, t: T, lang: Lang): string {
  const days = weekDays(week)
  const n = weekNumber(week)
  if (days[0] <= maxDay && maxDay < days[6]) {
    return t('period.weekSoFar', { week: n, range: `${formatDayShort(days[0], lang)} – ${formatDayShort(maxDay, lang)}` })
  }
  const range = `${formatDayShort(days[0], lang)} – ${formatDayShort(days[6], lang)} ${days[6].slice(0, 4)}`
  return t('period.weekLabel', { week: n, range })
}
```

Run: `yarn test src/components/periodLabels.test.ts`. Expected: PASS.

- [x] **Step 3: Write the failing TopBar tests** (append to `src/components/TopBar.test.tsx`)

First, update **every** existing `<TopBar ... />` in that file to also pass `maxDay="2026-12-04" maxWeek="2026-W49"`. Then append:

```tsx
const baseBar = {
  homes: [], homeId: null, maxMonth: '2026-12', maxYear: '2026', maxDay: '2026-12-04', maxWeek: '2026-W49',
  yearEmpty: false, onOpenAbout: () => {}, onOpenSettings: () => {},
}

test('tabs in order: Day, Week, Month, Year, Last 32 days', () => {
  wrap(<TopBar {...baseBar} view={{ home: null, period: { kind: 'month', month: '2026-11' } }} onViewChange={vi.fn()} />)
  const names = screen.getAllByRole('button').map((b) => b.textContent)
  const tabs = names.filter((n) => ['Day', 'Week', 'Month', 'Year', 'Last 32 days'].includes(n ?? ''))
  expect(tabs).toEqual(['Day', 'Week', 'Month', 'Year', 'Last 32 days'])
})

test('Day opens yesterday and Week the current week', async () => {
  const onViewChange = vi.fn()
  wrap(<TopBar {...baseBar} view={{ home: null, period: { kind: 'month', month: '2026-11' } }} onViewChange={onViewChange} />)
  await userEvent.click(screen.getByRole('button', { name: 'Day' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: null, period: { kind: 'day', day: '2026-12-04' } })
  await userEvent.click(screen.getByRole('button', { name: 'Week' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: null, period: { kind: 'week', week: '2026-W49' } })
})

test('day arrows step one day and stop at yesterday', async () => {
  const onViewChange = vi.fn()
  wrap(<TopBar {...baseBar} view={{ home: null, period: { kind: 'day', day: '2026-12-04' } }} onViewChange={onViewChange} />)
  expect(screen.getByText('Friday 4 December 2026')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Previous day' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: null, period: { kind: 'day', day: '2026-12-03' } })
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(onViewChange).toHaveBeenCalledTimes(1)
})

test('week arrows step one week, stop at the current week and say "so far"', async () => {
  const onViewChange = vi.fn()
  wrap(<TopBar {...baseBar} view={{ home: null, period: { kind: 'week', week: '2026-W49' } }} onViewChange={onViewChange} />)
  expect(screen.getByText('Week 49 so far (30 Nov – 4 Dec)')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled()
  fireEvent.keyDown(window, { key: 'ArrowLeft' })
  expect(onViewChange).toHaveBeenLastCalledWith({ home: null, period: { kind: 'week', week: '2026-W48' } })
})
```

Run: `yarn test src/components/TopBar.test.tsx`
Expected: FAIL (no Day/Week buttons).

- [x] **Step 4: Implement `StepNav`** (`src/components/StepNav.tsx`), which uses the same keyboard rules as `MonthNav`

```tsx
import { useEffect } from 'react'
import { Icon } from './Icon'

/** "‹ label ›" with arrow keys; "›" is disabled at the newest step. */
export function StepNav(props: {
  label: string
  prevLabel: string
  nextLabel: string
  atMax: boolean
  onPrev: () => void
  onNext: () => void
}) {
  const { atMax, onPrev, onNext } = props

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const modalOpen = [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.closest('[inert]'))
      if (modalOpen) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, select, textarea, dialog, [role="dialog"], [contenteditable="true"]')) return
      if (e.key === 'ArrowLeft') onPrev()
      if (e.key === 'ArrowRight' && !atMax) onNext()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [atMax, onPrev, onNext])

  return (
    <div className="month-nav">
      <button type="button" className="icon-button" aria-label={props.prevLabel} onClick={onPrev}>
        <Icon name="chevron-left" />
      </button>
      <span className="month-nav-label" aria-live="polite">
        {props.label}
      </span>
      <button type="button" className="icon-button" aria-label={props.nextLabel} disabled={atMax} onClick={onNext}>
        <Icon name="chevron-right" />
      </button>
    </div>
  )
}
```

- [x] **Step 5: Wire up `PeriodMenu`, `TopBar` and `App`**

Replace the body of `PeriodMenu` so it takes `lastDay: string; lastWeek: string` as well. It renders five buttons in the order Day, Week, Month, Year, Last 32 days. Each uses `aria-pressed={props.period.kind === '<kind>'}` and does nothing when already selected, like the existing buttons:
- **Day:** calls `props.onChange({ kind: 'day', day: props.lastDay })`, label `t('period.day')`.
- **Week:** calls `props.onChange({ kind: 'week', week: props.lastWeek })`, label `t('period.week')`.
- **Month, Year and Last 32 days:** unchanged.

In `TopBar.tsx`:
- Add the props `maxDay: string` and `maxWeek: string`.
- Pass `lastDay={props.maxDay} lastWeek={props.maxWeek}` to `PeriodMenu`.
- Import `useI18n`'s `lang`, plus `shiftDay`, `shiftWeek`, `formatDayLong`, `weekHeader` and `StepNav`.
- In the centre, before the final `last32` fallback, add:

```tsx
          ) : view.period.kind === 'day' ? (
            <StepNav
              label={formatDayLong(view.period.day, lang)}
              prevLabel={t('nav.previousDay')}
              nextLabel={t('nav.nextDay')}
              atMax={view.period.day >= props.maxDay}
              onPrev={() => view.period.kind === 'day' && onViewChange({ ...view, period: { kind: 'day', day: shiftDay(view.period.day, -1) } })}
              onNext={() => view.period.kind === 'day' && onViewChange({ ...view, period: { kind: 'day', day: shiftDay(view.period.day, 1) } })}
            />
          ) : view.period.kind === 'week' ? (
            <StepNav
              label={weekHeader(view.period.week, props.maxDay, t, lang)}
              prevLabel={t('nav.previousWeek')}
              nextLabel={t('nav.nextWeek')}
              atMax={view.period.week >= props.maxWeek}
              onPrev={() => view.period.kind === 'week' && onViewChange({ ...view, period: { kind: 'week', week: shiftWeek(view.period.week, -1) } })}
              onNext={() => view.period.kind === 'week' && onViewChange({ ...view, period: { kind: 'week', week: shiftWeek(view.period.week, 1) } })}
            />
```

In `App.tsx`:
- Import `currentWeek` and `yesterdayKey` from `./calc/calendar`.
- Pass `maxDay={yesterdayKey(now())}` and `maxWeek={currentWeek(now())}` to `<TopBar>`.
- Extend `periodLabel` so `day` uses `formatDayLong(view.period.day, lang)` and `week` uses `weekHeader(view.period.week, yesterdayKey(now()), t, lang)`.

- [x] **Step 6: Run everything and see it pass**

Run: `yarn test && yarn tsc --noEmit -p .`
Expected: all pass. The existing TopBar tests still pass once their extra props are added.

- [x] **Step 7: Commit**

```bash
git add src/components src/App.tsx
git commit -m "feat(ui): Day and Week tabs with arrows that stop at the newest data

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: The Day page (chart with 15-minute prices)

**Files:**
- Create: `src/components/dayChartData.ts`, `src/components/DayChart.tsx`, `src/components/RangeContent.tsx`
- Modify: `src/components/ChartCard.tsx` (optional `footnote`), `src/components/ChartCard.css`, `src/App.tsx`
- Test: create `src/components/dayChartData.test.ts`

**Interfaces:**
- Consumes:
  - Task 3: `RangeSummary`, `makeMonth`, `slicePeriod`
  - Task 4: `useRangeData`, `RangeState`, `useDayPrices`, `DayPricesState`
  - Task 5: keys and the Sidebar `range` prop
  - Task 2: `dayRange`
- Produces:
  - `dayChartData(day: ApiPeriod, prices15: ApiPrice[] | null, c: ChartColors, t: T): { labels: string[]; labels15: string[] | null; data: ChartData<'bar' | 'line', (number | null)[], string> }`
  - `daySummary(day: ApiPeriod, prices15: ApiPrice[] | null, t: T, lang: Lang): string | null`
  - `DayChart({ day, prices15 })`
  - `RangeContent({ kind, state, dayPrices, onRetry })`
  - `ChartCard` gets the prop `footnote?: string`, shown under the chart.

- [x] **Step 1: Write the failing chart-data test** (`src/components/dayChartData.test.ts`)

```ts
import { expect, test } from 'vitest'
import { translate } from '../i18n'
import { dayRange } from '../calc/calendar'
import { slicePeriod } from '../calc/range'
import { makeMonth } from '../test/rangeFixture'
import { dayChartData, daySummary } from './dayChartData'
import type { ChartColors } from './chartColors'

const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('en', k, v)
const c: ChartColors = { usage: 'u', line1: 'a', line2: 'b', line3: 'g', bad: 'r', grid: 'x', text: 'y' }
const LATER = new Date('2026-12-20T12:00:00Z')

function day(dayKey: string) {
  const m = makeMonth(dayKey.slice(0, 7), [dayKey], { price: 2, paidPerKwh: 1.8 })
  m.consumption[18].kwh = 5 // a peak at 18:00
  const { from, to } = dayRange(dayKey)
  return slicePeriod([m], from, to, LATER)
}

const quarter = (dayKey: string) => {
  const { from, to } = dayRange(dayKey)
  const out = []
  for (let t0 = from.getTime(); t0 < to.getTime(); t0 += 900_000) out.push({ start: new Date(t0).toISOString(), total: 1 + (t0 / 900_000) % 4 / 10 })
  return out
}

test('hourly bars, a typical-home line that adds up to the same total, 15-minute prices on their own axis', () => {
  const d = day('2026-12-03')
  const r = dayChartData(d, quarter('2026-12-03'), c, t)
  expect(r.labels).toHaveLength(24)
  expect(r.labels[0]).toBe('00')
  expect(r.labels15).toHaveLength(96)
  expect(r.labels15?.[1]).toBe('00:15')
  const [bars, typical, price] = r.data.datasets
  expect(bars.label).toBe('Your usage (kWh)')
  expect(bars.data[18]).toBe(5)
  expect(typical.label).toBe('Typical home, same total (kWh)')
  const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0)
  expect(sum(typical.data)).toBeCloseTo(sum(bars.data), 9)
  expect(price.label).toBe('Price per 15 min (kr/kWh)')
  expect(price.data).toHaveLength(96)
  expect((price as { xAxisID?: string }).xAxisID).toBe('x15')
})

test('without 15-minute prices the hourly prices are drawn', () => {
  const r = dayChartData(day('2026-12-03'), null, c, t)
  expect(r.labels15).toBeNull()
  const price = r.data.datasets[r.data.datasets.length - 1]
  expect(price.label).toBe('Price per hour (kr/kWh)')
  expect(price.data).toHaveLength(24)
})

test('clock-change day: 25 hours, 100 quarters', () => {
  const r = dayChartData(day('2026-10-25'), quarter('2026-10-25'), c, t)
  expect(r.labels).toHaveLength(25)
  expect(r.labels15).toHaveLength(100)
})

test('no typical-home line before the area data is published', () => {
  const d = day('2026-12-03')
  d.profile = d.profile.map((p) => ({ ...p, value: 0 }))
  const labels = dayChartData(d, null, c, t).data.datasets.map((s) => s.label)
  expect(labels).not.toContain('Typical home, same total (kWh)')
})

test('screen-reader summary names the peak hour and the price range', () => {
  expect(daySummary(day('2026-12-03'), null, t, 'en')).toBe(
    'You used the most electricity around 18:00. Prices ranged from 2.00 kr/kWh to 2.00 kr/kWh.'
  )
})
```

Run: `yarn test src/components/dayChartData.test.ts`
Expected: FAIL, cannot resolve `./dayChartData`.

- [x] **Step 2: Implement** `src/components/dayChartData.ts`

```ts
import type { ChartData } from 'chart.js'
import type { ApiPeriod, ApiPrice } from '../api/types'
import type { Lang, MessageKey } from '../i18n'
import { formatPrice } from '../i18n/format'
import { stockholmHour } from '../calc/time'
import type { ChartColors } from './chartColors'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string
type Mixed = ChartData<'bar' | 'line', (number | null)[], string>

const hh = (iso: string) => String(stockholmHour(new Date(iso))).padStart(2, '0')
const hhmm = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))

/** The day's hourly slots (from the hourly prices, else the usage), in time order. */
function hourSlots(day: ApiPeriod): number[] {
  const src = day.prices.length > 0 ? day.prices : day.consumption
  return [...new Set(src.map((x) => Date.parse(x.start)))].sort((a, b) => a - b)
}

export function dayChartData(day: ApiPeriod, prices15: ApiPrice[] | null, c: ChartColors, t: T) {
  const slots = hourSlots(day)
  const kwh = new Map(day.consumption.map((x) => [Date.parse(x.start), x.kwh]))
  const profile = new Map(day.profile.map((x) => [Date.parse(x.start), x.value]))
  const hourly = new Map(day.prices.map((x) => [Date.parse(x.start), x.total]))

  const usage = slots.map((s) => kwh.get(s) ?? null)
  const total = usage.reduce<number>((a, v) => a + (v ?? 0), 0)
  const profileSum = slots.reduce((a, s) => a + (profile.get(s) ?? 0), 0)

  const datasets: Mixed['datasets'] = [
    { type: 'bar', label: t('chart.day.usage'), data: usage, xAxisID: 'x', yAxisID: 'kwh', backgroundColor: c.usage, borderRadius: 4, order: 3 },
  ]
  if (profileSum > 0 && total > 0) {
    datasets.push({
      type: 'line', label: t('chart.day.typical'), data: slots.map((s) => (total * (profile.get(s) ?? 0)) / profileSum),
      xAxisID: 'x', yAxisID: 'kwh', borderColor: c.line3, backgroundColor: c.line3, borderDash: [4, 4],
      borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.25, order: 2,
    })
  }
  const quarter = prices15 && prices15.length > 0 ? [...prices15].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)) : null
  datasets.push({
    type: 'line',
    label: quarter ? t('chart.day.price15') : t('chart.day.priceHourly'),
    data: quarter ? quarter.map((p) => p.total) : slots.map((s) => hourly.get(s) ?? null),
    xAxisID: quarter ? 'x15' : 'x',
    yAxisID: 'price',
    stepped: 'middle',
    borderColor: c.line1, backgroundColor: c.line1, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, order: 1,
  })

  return {
    labels: slots.map((s) => hh(new Date(s).toISOString())),
    labels15: quarter ? quarter.map((p) => hhmm(p.start)) : null,
    data: { labels: slots.map((s) => hh(new Date(s).toISOString())), datasets } as Mixed,
  }
}

/** One sentence for screen readers: the peak hour and the price range. */
export function daySummary(day: ApiPeriod, prices15: ApiPrice[] | null, t: T, lang: Lang): string | null {
  const used = day.consumption.filter((x) => x.kwh !== null)
  if (used.length === 0) return null
  const peak = used.reduce((a, b) => ((b.kwh ?? 0) > (a.kwh ?? 0) ? b : a))
  const prices = (prices15 && prices15.length > 0 ? prices15 : day.prices).map((p) => p.total)
  if (prices.length === 0) return null
  return t('chart.day.summary', {
    hour: hh(peak.start),
    min: formatPrice(Math.min(...prices), lang),
    max: formatPrice(Math.max(...prices), lang),
  })
}
```

Run: `yarn test src/components/dayChartData.test.ts`
Expected: PASS. If TypeScript rejects `xAxisID`/`stepped` on the mixed dataset type, keep the values and cast the dataset object `as Mixed['datasets'][number]`. The values must not change, because the test reads them.

- [x] **Step 3: Implement `DayChart`** (`src/components/DayChart.tsx`)

```tsx
import { useId, useMemo } from 'react'
import { Chart } from 'react-chartjs-2'
import './chartSetup'
import type { ApiPeriod, ApiPrice } from '../api/types'
import { useI18n } from '../i18n'
import { formatNumber } from '../i18n/format'
import { dayChartData, daySummary } from './dayChartData'
import { describedBy } from './chartData'
import { prefersReducedMotion, useChartColors } from './chartColors'

/** Hour by hour: usage bars, the typical-home line and the (15-minute) price line on a second, hidden x axis. */
export function DayChart({ day, prices15 }: { day: ApiPeriod; prices15: ApiPrice[] | null }) {
  const { t, lang } = useI18n()
  const c = useChartColors()
  const summaryId = useId()
  const chart = useMemo(() => dayChartData(day, prices15, c, t), [day, prices15, c, t])
  const summary = useMemo(() => daySummary(day, prices15, t, lang), [day, prices15, t, lang])
  return (
    <>
      <Chart
        type="bar"
        aria-label={t('chart.day.title')}
        role="img"
        aria-describedby={describedBy(summary, summaryId)}
        data={chart.data}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          animation: prefersReducedMotion() ? false : { duration: 400 },
          interaction: { mode: 'nearest', axis: 'x', intersect: false },
          plugins: {
            legend: { position: 'bottom', labels: { color: c.text, usePointStyle: true, boxWidth: 8 } },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.dataset.label}: ${formatNumber(Number(ctx.parsed.y), lang, 2)}`,
              },
            },
          },
          scales: {
            x: { offset: true, grid: { display: false }, ticks: { color: c.text, maxRotation: 0, autoSkipPadding: 8 } },
            ...(chart.labels15 ? { x15: { type: 'category' as const, labels: chart.labels15, display: false, offset: true } } : {}),
            kwh: { position: 'left', beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text }, title: { display: true, text: 'kWh', color: c.text } },
            price: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { color: c.text }, title: { display: true, text: 'kr/kWh', color: c.text } },
          },
        }}
      />
      {summary && (
        <p className="sr-only" id={summaryId}>
          {summary}
        </p>
      )}
    </>
  )
}
```

(`describedBy` is already exported from `chartData.ts`; `HourlyChart` uses it.)

- [x] **Step 4: `ChartCard` footnote**

In `src/components/ChartCard.tsx`, add the prop `footnote?: string`. Directly after the `<div className="chart-card-canvas">…</div>` line, add:

```tsx
          {props.footnote && <p className="chart-footnote">{props.footnote}</p>}
```

In `src/components/ChartCard.css`, append:

```css
.chart-footnote {
  margin: 0.5rem 0 0;
  font-size: 0.8125rem;
  color: var(--text-secondary);
}
```

- [x] **Step 5: `RangeContent` for the Day page** (`src/components/RangeContent.tsx`)

```tsx
import type { DayPricesState } from '../state/useDayPrices'
import type { RangeState } from '../state/useRangeData'
import { useI18n } from '../i18n'
import { formatMonthList } from '../i18n/format'
import { ChartCard } from './ChartCard'
import { DayChart } from './DayChart'
import { Sidebar } from './Sidebar'
import { EmptyView, ErrorView, LoadingView } from './StateViews'
import { savedNote } from './storageText'

/** The Day and Week pages: the range's sidebar and its charts. */
export function RangeContent(props: { kind: 'day' | 'week'; state: RangeState; dayPrices: DayPricesState; onRetry: () => void }) {
  const { t, lang } = useI18n()
  const { state } = props
  if (state.status === 'error') return <ErrorView error={state.error} onRetry={props.onRetry} />
  if (state.status !== 'ready') return <LoadingView />
  const s = state.summary
  if (s.verdict.kind === 'empty') return <EmptyView messageKey={props.kind === 'day' ? 'state.emptyDay' : 'state.emptyWeek'} />

  const note = savedNote(s.data.source, t, lang)
  const areaPriceLabel =
    s.contractMonths.length > 0 ? t('metrics.contractPrice', { months: formatMonthList(s.contractMonths, lang) }) : undefined
  const sidebar = (
    <Sidebar
      summary={s}
      range
      corrections={s.data.profileCorrections}
      savedNotes={note ? [note] : []}
      areaPriceLabel={areaPriceLabel}
    />
  )

  return (
    <div className="layout">
      {sidebar}
      <div className="layout-main">
        <ChartCard
          title={t('chart.day.title')}
          explain={t('chart.day.explain')}
          footnote={props.dayPrices.status === 'error' ? t('chart.day.priceFallback') : undefined}>
          <DayChart day={s.data} prices15={props.dayPrices.status === 'ready' ? props.dayPrices.prices : null} />
        </ChartCard>
      </div>
    </div>
  )
}
```

(Task 8 adds the week branch.)

- [x] **Step 6: Wire up `App.tsx`**

- Import `useRangeData`, `useDayPrices` and `RangeContent`.
- After `const period = usePeriodData(...)`, add:

```ts
  const rangeKind = view.period.kind === 'day' || view.period.kind === 'week' ? view.period.kind : null
  const range = useRangeData(homeId, view.period, now)
  const dayPrices = useDayPrices(homeId, view.period.kind === 'day' ? view.period.day : null)
```

- With the other full-page screens, add:

```ts
  if (rangeKind && range.status === 'error' && range.error.code === 'token_rejected') return <SetupScreen reason="rejected" />
```

- In the `content` chain, directly before `else if (period.status === 'error')`, add:

```tsx
  else if (rangeKind)
    content = <RangeContent kind={rangeKind} state={range} dayPrices={dayPrices} onRetry={range.retry} />
```

- For the announcement: in the `else` branch that builds it from `summary`, use the range verdict when `rangeKind` is set:

```ts
    const v = rangeKind ? (range.status === 'ready' ? range.summary.verdict : null) : summary?.verdict ?? null
    const verdict = v ? verdictText(v, t, lang, undefined, null, !!rangeKind) : null
```

- [x] **Step 7: Run everything and see it pass**

Run: `yarn test && yarn tsc --noEmit -p .`
Expected: all pass.

- [x] **Step 8: Commit**

```bash
git add src/components src/App.tsx
git commit -m "feat(ui): Day page with hourly usage, typical-home line and 15-minute prices

Falls back to hourly prices with a note when the 15-minute request fails.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: The Week page and app-level tests

**Files:**
- Modify: `src/components/RangeContent.tsx`
- Test: modify `src/App.test.tsx`

**Interfaces:**
- Consumes: everything above, plus the existing `DailyChart({ days })` and `HourlyChart({ hourly })`.
- Produces: the finished Day and Week pages.

- [x] **Step 1: Write the failing app tests** (append to `src/App.test.tsx`)

At the top, add `import { makeMonth } from './test/rangeFixture'` and `import { clearDayPriceMemory } from './state/useDayPrices'`. Call `clearDayPriceMemory()` in the existing `beforeEach`. The app's `now` there is `2026-11-15T12:00:00Z`, so yesterday is 2026-11-14 and the current week is 2026-W46.

Replace `mockApi` so routes can depend on the query string. Keep the old behaviour for existing tests: a route value may be a `[status, body]` pair or a function `(url: URL) => [status, body]`.

```ts
type Route = [number, unknown] | ((url: URL) => [number, unknown])
function mockApi(routes: Record<string, Route>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://x')
      const route = routes[url.pathname]
      const [status, body] = typeof route === 'function' ? route(url) : route ?? [404, { error: 'not_found' }]
      return new Response(JSON.stringify(body), { status })
    })
  )
}
```

Then add:

```tsx
const novDays = Array.from({ length: 14 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
const novMonth = makeMonth('2026-11', novDays, { price: 2, paidPerKwh: 1.8 })

test('Day: yesterday with a savings figure, one chart and 15-minute prices', async () => {
  window.history.replaceState(null, '', '/?day=2026-11-14')
  mockApi({ ...okRoutes, '/api/period': [200, novMonth], '/api/prices': [200, { day: '2026-11-14', resolution: 'PT15M', prices: [] }] })
  renderApp()
  // 24 kWh × (2 − 1.8) = 4.8 kr
  expect(await screen.findByRole('heading', { name: 'You saved 4.8 kr' })).toBeInTheDocument()
  expect(screen.getByText('Saturday 14 November 2026')).toBeInTheDocument()
  expect(screen.getByText('Monthly contract price (November)')).toBeInTheDocument()
  expect(screen.getAllByTestId('chart')).toHaveLength(1)
  expect(screen.queryByText(en['chart.day.priceFallback'])).not.toBeInTheDocument()
})

test('Day: 15-minute prices failing shows the hourly fallback note', async () => {
  window.history.replaceState(null, '', '/?day=2026-11-14')
  mockApi({ ...okRoutes, '/api/period': [200, novMonth], '/api/prices': [502, { error: 'tibber_unreachable' }] })
  renderApp()
  expect(await screen.findByText(en['chart.day.priceFallback'])).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'You saved 4.8 kr' })).toBeInTheDocument()
})

test('Day: a day without usage shows the empty view', async () => {
  window.history.replaceState(null, '', '/?day=2026-11-14')
  mockApi({ ...okRoutes, '/api/period': [200, makeMonth('2026-11', ['2026-11-01'], { price: 2, paidPerKwh: 1.8 })], '/api/prices': [200, { day: '2026-11-14', resolution: 'PT15M', prices: [] }] })
  renderApp()
  expect(await screen.findByText(en['state.emptyDay'])).toBeInTheDocument()
})

test('Week: October only, one day with data on the clock-change day', async () => {
  window.history.replaceState(null, '', '/?week=2026-W43') // Mon 19 Oct – Sun 25 Oct
  const oct = makeMonth('2026-10', ['2026-10-25'], { price: 1, paidPerKwh: 1.2 })
  mockApi({ ...okRoutes, '/api/period': [200, oct] })
  renderApp()
  // 25 Oct has 25 hours: 25 kWh × (1 − 1.2) = −5.0 kr
  expect(await screen.findByRole('heading', { name: 'Hourly metering cost you 5.0 kr more' })).toBeInTheDocument()
  expect(screen.getByText('Monthly contract price (October)')).toBeInTheDocument()
  expect(screen.getAllByTestId('chart')).toHaveLength(2)
  expect(screen.getByText('Based on 1 of 7 days')).toBeInTheDocument()
})

test('Week: spanning two months uses each month’s contract price', async () => {
  window.history.replaceState(null, '', '/?week=2026-W44') // Mon 26 Oct – Sun 1 Nov
  const oct = makeMonth('2026-10', ['2026-10-31'], { price: 1, paidPerKwh: 1.1 })
  mockApi({
    ...okRoutes,
    '/api/period': (url) => (url.searchParams.get('month') === '2026-10' ? [200, oct] : [200, novMonth]),
  })
  renderApp()
  // 31 Oct: 24 × (1 − 1.1) = −2.4; 1 Nov: 24 × (2 − 1.8) = 4.8 → saved 2.4 kr
  expect(await screen.findByRole('heading', { name: 'You saved 2.4 kr' })).toBeInTheDocument()
  expect(screen.getByText('Monthly contract price (October, November)')).toBeInTheDocument()
  expect(screen.getByText('Based on 2 of 7 days')).toBeInTheDocument()
})

test('Week: the current week reads "so far"', async () => {
  window.history.replaceState(null, '', '/?week=2026-W46') // Mon 9 Nov – Sun 15 Nov; today is 15 Nov
  mockApi({ ...okRoutes, '/api/period': [200, novMonth] })
  renderApp()
  expect(await screen.findByText('Week 46 so far (9 Nov – 14 Nov)')).toBeInTheDocument()
})
```

- [x] **Step 2: Run them and see the week ones fail**

Run: `yarn test src/App.test.tsx`
Expected: the Day tests pass (from Task 7), and the Week tests FAIL (the day chart is shown for weeks).

- [x] **Step 3: Add the week branch** to `RangeContent.tsx`

Import `DailyChart` and `HourlyChart`. Replace the final `return (...)` with:

```tsx
  if (props.kind === 'day') {
    return (
      <div className="layout">
        {sidebar}
        <div className="layout-main">
          <ChartCard
            title={t('chart.day.title')}
            explain={t('chart.day.explain')}
            footnote={props.dayPrices.status === 'error' ? t('chart.day.priceFallback') : undefined}>
            <DayChart day={s.data} prices15={props.dayPrices.status === 'ready' ? props.dayPrices.prices : null} />
          </ChartCard>
        </div>
      </div>
    )
  }

  return (
    <div className="layout">
      {sidebar}
      <div className="layout-main">
        <ChartCard
          title={t('chart.daily.title')}
          explain={t('chart.daily.explain')}
          note={s.verdict.kind === 'unavailable' ? t('chart.daily.needsArea') : undefined}>
          <DailyChart days={s.aggregation.days} />
        </ChartCard>
        <ChartCard title={t('chart.hourly.title')} explain={t('chart.hourly.explain')}>
          <HourlyChart hourly={s.hourly} />
        </ChartCard>
      </div>
    </div>
  )
```

- [x] **Step 4: Run the whole suite and see it pass**

Run: `make test && yarn tsc --noEmit -p .`
Expected: every frontend test (Stockholm and UTC runs) and every Go package passes.

- [x] **Step 5: Commit**

```bash
git add src/components/RangeContent.tsx src/App.test.tsx
git commit -m "feat(ui): Week page (day-by-day and hour-of-day charts); app tests for Day and Week

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

**Checkpoint:** run `requesting-code-review` on `git diff master...day-week-view`. Fix the findings and re-run `make test` before Task 9.

---

### Task 9 (controller, not a subagent): docs, screenshots and live checks

This task needs the owner's real token and Docker on the home server, so the controlling session does it.

- [x] **Step 1: Fake-data check and screenshots.**
  - Run `docker compose -f docker-compose.verify.yml up -d --build`.
  - Open `http://localhost:3001/?day=<yesterday>` and `?week=<current week>`.
  - Check by eye: the 15-minute stepped line, the typical-home line, and the Week charts.
  - Save `docs/screenshots/day.png` and `docs/screenshots/week.png` (1280 × 900, headless Chromium as before).
  - Then `docker compose -f docker-compose.verify.yml down` and remove its volume.
- [x] **Step 2: Real-data check.**
  - Run `make up`.
  - For November 2026, add up the 30 day figures and the week figures (clipped to November) from the browser, or with a small script over `/api/period`, and compare them with the month figure. They must agree within 0.01 kr.
  - Open yesterday's Day page: it has a savings figure and a 15-minute line.
  - Run `docker network disconnect hourwise_default hourwise`. Reload a Day page that is not cached and check the fallback note, then reconnect with `docker network connect hourwise_default hourwise`.
- [x] **Step 3: Docs.**
  - **README:** add "Day view" and "Week view" sections next to "Year view", with the screenshots. Say that 15-minute prices are shown but usage is hourly (Tibber offers no 15-minute usage).
  - **`docs/decisions.md`:** add a dated entry with the decisions from the spec, including the spec correction about the contract price.
  - **Spec status:** set it to "Implemented".
  - **This plan:** mark the steps as done and add a short status line at the top.
- [x] **Step 4: Commit, merge locally and report.** Commit the docs. Ask the owner before merging into master and before pushing.
