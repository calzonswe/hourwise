# Local Storage and Year View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save the household's data on the home server (optional, switchable in the app) and add a calendar-year view built on top of it.

**Architecture:** A new Go package `storage` keeps one JSON file per home and month on a named Docker volume, written atomically. The API serves settled months from disk, falls back to saved copies when Tibber or eSett fail, and a background collector downloads history and keeps unsettled months fresh. The browser gets a Settings panel for storage and a Year mode that loads the 12 months through the existing month request (2 at a time) and adds up the existing per-month summaries.

**Tech Stack:** Go 1.25 (gin, logrus, standard library only for storage), React 19 + TypeScript 5 strict, Vite 7, Vitest 4 + Testing Library, Chart.js 4 / react-chartjs-2 5, Docker compose.

**Spec:** `docs/specs/2026-12-05-local-storage-design.md` (Phase S and U) and `docs/specs/2026-12-05-year-view-design.md` (Phase Y). Both approved 2026-12-05.

## Status

_Update this block at the end of every session._

- **Status:** Implemented; final review fixed (2026-12-05). All tasks (1–18) done on `feature/storage-and-year-view`; ready to merge after the owner's OK.
- **Last checkpoint:** final whole-branch review fix wave 2026-12-05: saved fallback answers are no longer kept in the browser memory; a month with unpublished (zero) profile slots is not settled; Settings polls the storage status every 5 s while open and storage is on; own texts for `bad_origin` and for a change that could not be saved; PUT /api/storage body limited to 1 KB; README and decisions.md updated for the year view.
- **Open issues:** none blocking. Spec deviations recorded in decisions.md: 30-day "final" rule for month files; 2-minute outage latch; homes fallback from saved folders; year-view wording (area price label, "no area profile is available", one "Loading {year}…" announcement). Known limitation: eSett answering an empty list counts as "not published".

## Global Constraints

- Branch: `feature/storage-and-year-view`. Never force-push, never rewrite history, small commits after each working step.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- English in code, comments, commits and docs. All user-facing text only through `src/i18n/en.ts` and `src/i18n/sv.ts` (both languages in the same commit).
- No new dependencies (Go or npm). Storage uses the Go standard library only.
- Go runs only in Docker: `make -C server test`, `make -C server vet`, `make -C server fmt` (lists unformatted files; must print nothing). Frontend: `yarn test` (TZ=Europe/Stockholm), `yarn test:utc`, `npx tsc -b --noEmit`. Everything: `make test`.
- TDD: write the failing test, run it and see it fail, implement, see it pass, commit.
- Never read, print or modify `.env`. Never log the Tibber token or the settings password.
- Storage starts **off**. With storage off the app must behave exactly as before (existing tests stay green unchanged, except where a task says otherwise).
- Data directory `/data` (env `DATA_DIR`, default `/data`); named volume `off-peak-data`; app user uid 10001.
- Settings password: env `SETTINGS_PASSWORD`; empty or unset = no password; header `X-Settings-Password`; wrong password → HTTP 403 `{"error":"wrong_password"}` after 1 s; constant-time compare.
- Settled = month ended ≥ 72 h ago, no gaps, profile available, profile and consumption both have every slot (the existing `periodTTL(...) == 0` rule).
- Collector pacing: at most one month every 10 s; first pass 30 s after start; then hourly; immediately when switched on.
- Year view: months loaded with at most 2 requests in flight, January first, stopping at the current Stockholm month.
- Reduced motion, keyboard use, 44 px touch targets, `inert` background for sheets, and the single `role="status"` announcer stay as in the existing UI.

## File structure

| File | Responsibility |
|---|---|
| `server/internal/config/config.go` | + `SettingsPassword`, `DataDir` |
| `server/internal/storage/storage.go` | Files: settings, month read/write (atomic), corrupt/version handling, delete, stats, home ID check |
| `server/internal/storage/storage_test.go` | Tests for the above |
| `server/internal/api/server.go` | `Server` type: builds handlers, router and collector from `Deps` |
| `server/internal/api/handlers.go` | Period flow with storage (steps 1–5), `source` field, no-cache TTL |
| `server/internal/api/storage_handlers.go` | `GET/PUT /api/storage`, `DELETE /api/storage/data`, password check |
| `server/internal/api/collector.go` | Background history download and refresh; status |
| `server/internal/api/*_test.go` | Tests per file above |
| `server/main.go` | Wiring: open store, start collector, shut down cleanly |
| `Dockerfile`, `docker-compose.yml`, `.env.example`, `README.md`, `docs/decisions.md` | Deployment and docs |
| `src/api/types.ts`, `src/api/client.ts` | Storage types and calls; `source` on periods; abortable `getPeriod` |
| `src/components/SettingsPanel.tsx` (+ `.css`, `.test.tsx`) | Settings sheet with storage switch, status, delete, password |
| `src/components/storageText.ts` | Turns storage status into sentences (pure, tested) |
| `src/components/Sidebar.tsx` | Saved-data note; year mode props |
| `src/state/viewState.ts` | `year` period kind |
| `src/state/usePeriodData.ts` | Exported shared loader `loadPeriod` |
| `src/state/useYearData.ts` (+ test) | Loads a year's months, 2 at a time, abortable |
| `src/calc/year.ts` (+ test) | `summarizeYear` |
| `src/components/MonthlyChart.tsx`, `src/components/chartData.ts` | Month-by-month chart |
| `src/components/YearNav.tsx`, `PeriodMenu.tsx`, `TopBar.tsx` | Year navigation |
| `src/App.tsx` | Settings panel, year layout |

---

# Phase S — Storage on the server

### Task 1: Configuration for storage

**Files:**
- Modify: `server/internal/config/config.go`
- Test: `server/internal/config/config_test.go`
- Modify: `.env.example`
- Also: run `gofmt -w` on `server/internal/api/handlers.go` (currently unformatted; `make -C server fmt` lists it).

**Interfaces:**
- Produces: `config.Config.SettingsPassword string` (not trimmed of inner spaces, only surrounding whitespace removed; empty = none), `config.Config.DataDir string` (default `/data`).

- [ ] **Step 1: Write the failing test** (append to `config_test.go`)

```go
func TestStorageSettings(t *testing.T) {
	env := map[string]string{"SETTINGS_PASSWORD": "  s3cret  "}
	c, err := Load(func(k string) string { return env[k] })
	if err != nil {
		t.Fatal(err)
	}
	if c.SettingsPassword != "s3cret" || c.DataDir != "/data" {
		t.Fatalf("got %+v", c)
	}
	env = map[string]string{"SETTINGS_PASSWORD": "   ", "DATA_DIR": "/tmp/x"}
	c, _ = Load(func(k string) string { return env[k] })
	if c.SettingsPassword != "" || c.DataDir != "/tmp/x" {
		t.Fatalf("blank password must mean none: %+v", c)
	}
}
```

- [ ] **Step 2: Run it, see it fail** — `make -C server test` → `c.SettingsPassword undefined`.
- [ ] **Step 3: Implement** — add the two fields to `Config` and in `Load`:

```go
		SettingsPassword: strings.TrimSpace(getenv("SETTINGS_PASSWORD")),
		DataDir:          get("DATA_DIR", "/data"),
```

- [ ] **Step 4: `.env.example`** — append exactly:

```
# Password for changing storage settings in the app (turning storage on/off,
# deleting saved data). Leave empty for no password; then anyone who can
# open the app on your network can change these settings.
SETTINGS_PASSWORD=
```

- [ ] **Step 5: Run** `make -C server fmt vet test` (after `gofmt -w internal/api/handlers.go` via the Docker image: `docker run --rm -u $(id -u):$(id -g) -v $PWD/server:/src -w /src golang:1.25-alpine gofmt -w internal/api/handlers.go`) → fmt prints nothing, all `ok`.
- [ ] **Step 6: Commit** `feat(config): SETTINGS_PASSWORD and DATA_DIR` (include the gofmt change).

### Task 2: Storage package (files on disk)

**Files:**
- Create: `server/internal/storage/storage.go`, `server/internal/storage/storage_test.go`

**Interfaces:**
- Produces:
  - `storage.Open(dir string, log logrus.FieldLogger) (*Store, error)` — creates `dir/homes`, deletes leftover `*.tmp` files anywhere under `dir`.
  - `type Settings struct { Version int \`json:"version"\`; Enabled bool \`json:"enabled"\`; FirstEmptyMonth map[string]string \`json:"firstEmptyMonth,omitempty"\` }`
  - `(*Store) Settings() (Settings, error)` — missing file → `Settings{Version: 1}`; unreadable → error.
  - `(*Store) SaveSettings(Settings) error`
  - `type Month struct { Version int \`json:"version"\`; Home string \`json:"home"\`; Month string \`json:"month"\`; FetchedAt time.Time \`json:"fetchedAt"\`; Settled bool \`json:"settled"\`; Response json.RawMessage \`json:"response"\` }`
  - `(*Store) ReadMonth(home, ym string) (Month, bool)` — false when missing, unknown version (logged warning), or corrupt (renamed to `.corrupt`, warning).
  - `(*Store) WriteMonth(m Month) error` — sets `Version = 1`; atomic.
  - `(*Store) DeleteMonths() (int, error)` — removes every `homes/*/*.json`; keeps `settings.json`.
  - `type Stats struct { Months int; First, Last string; Bytes int64 }`; `(*Store) Stats() (Stats, error)`.
  - `(*Store) SavedMonths(home string) ([]Month, error)` — all readable months of a home, oldest first (used by the collector to find unsettled ones).
  - `storage.ValidHomeID(id string) bool` — `^[A-Za-z0-9-]{1,64}$`.
  - `storage.ErrBadHome` returned by Read/Write for invalid IDs (Read returns false).

- [ ] **Step 1: Write the failing tests**

```go
package storage

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/sirupsen/logrus"
	"github.com/sirupsen/logrus/hooks/test"
)

func open(t *testing.T) (*Store, string, *test.Hook) {
	t.Helper()
	dir := t.TempDir()
	log, hook := test.NewNullLogger()
	s, err := Open(dir, log)
	if err != nil {
		t.Fatal(err)
	}
	return s, dir, hook
}

func month(home, ym string) Month {
	return Month{Home: home, Month: ym, FetchedAt: time.Date(2026, 12, 5, 6, 12, 0, 0, time.UTC), Settled: true, Response: json.RawMessage(`{"x":1}`)}
}

func TestMonthRoundTrip(t *testing.T) {
	s, dir, _ := open(t)
	if err := s.WriteMonth(month("h-1", "2026-11")); err != nil {
		t.Fatal(err)
	}
	got, ok := s.ReadMonth("h-1", "2026-11")
	if !ok || got.Version != 1 || !got.Settled || string(got.Response) != `{"x":1}` {
		t.Fatalf("got %+v ok=%v", got, ok)
	}
	if _, err := os.Stat(filepath.Join(dir, "homes", "h-1", "2026-11.json")); err != nil {
		t.Fatal(err)
	}
}

func TestMissingMonth(t *testing.T) {
	s, _, _ := open(t)
	if _, ok := s.ReadMonth("h-1", "2020-01"); ok {
		t.Fatal("missing month reported as present")
	}
}

// A power cut between writing the temporary file and renaming it must leave
// the old file intact; the leftover .tmp is removed at the next start.
func TestInterruptedWriteKeepsOldFile(t *testing.T) {
	s, dir, _ := open(t)
	s.WriteMonth(month("h-1", "2026-11"))
	tmp := filepath.Join(dir, "homes", "h-1", "2026-11.json.tmp")
	os.WriteFile(tmp, []byte(`{"half`), 0o600)
	got, ok := s.ReadMonth("h-1", "2026-11")
	if !ok || string(got.Response) != `{"x":1}` {
		t.Fatal("old file not intact")
	}
	if _, err := Open(dir, logrus.New()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(tmp); !os.IsNotExist(err) {
		t.Fatal("leftover .tmp not removed at start-up")
	}
}

func TestCorruptFileIsSetAside(t *testing.T) {
	s, dir, hook := open(t)
	p := filepath.Join(dir, "homes", "h-1")
	os.MkdirAll(p, 0o700)
	os.WriteFile(filepath.Join(p, "2026-11.json"), []byte(`not json`), 0o600)
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("corrupt file read as valid")
	}
	if _, err := os.Stat(filepath.Join(p, "2026-11.json.corrupt")); err != nil {
		t.Fatal("corrupt file not renamed")
	}
	if hook.LastEntry() == nil || hook.LastEntry().Level != logrus.WarnLevel {
		t.Fatal("no warning logged")
	}
}

func TestWrongMonthInsideIsCorrupt(t *testing.T) {
	s, _, _ := open(t)
	m := month("h-1", "2026-10")
	s.WriteMonth(m)
	// rename on disk so file name and content disagree
	// (simulates a hand-edited or misplaced file)
	os.Rename(filepath.Join(s.dir, "homes", "h-1", "2026-10.json"), filepath.Join(s.dir, "homes", "h-1", "2026-11.json"))
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("file with wrong month inside accepted")
	}
}

func TestUnknownVersionIsMissing(t *testing.T) {
	s, dir, _ := open(t)
	p := filepath.Join(dir, "homes", "h-1")
	os.MkdirAll(p, 0o700)
	os.WriteFile(filepath.Join(p, "2026-11.json"), []byte(`{"version":99,"home":"h-1","month":"2026-11"}`), 0o600)
	if _, ok := s.ReadMonth("h-1", "2026-11"); ok {
		t.Fatal("unknown version accepted")
	}
}

func TestBadHomeIDs(t *testing.T) {
	s, _, _ := open(t)
	for _, id := range []string{"../x", "a/b", "", "h 1"} {
		if ValidHomeID(id) {
			t.Errorf("%q accepted", id)
		}
		if err := s.WriteMonth(month(id, "2026-11")); err == nil {
			t.Errorf("write with %q accepted", id)
		}
	}
	if err := s.WriteMonth(month("h-1", "../../x")); err == nil {
		t.Error("bad month accepted")
	}
}

func TestSettingsDefaultAndSave(t *testing.T) {
	s, dir, _ := open(t)
	got, err := s.Settings()
	if err != nil || got.Enabled || got.Version != 1 {
		t.Fatalf("default = %+v, %v", got, err)
	}
	s.SaveSettings(Settings{Enabled: true, FirstEmptyMonth: map[string]string{"h-1": "2021-07"}})
	s2, _ := Open(dir, logrus.New())
	got, _ = s2.Settings()
	if !got.Enabled || got.FirstEmptyMonth["h-1"] != "2021-07" {
		t.Fatalf("after restart = %+v", got)
	}
}

func TestDeleteKeepsSettingsAndStats(t *testing.T) {
	s, dir, _ := open(t)
	s.SaveSettings(Settings{Enabled: true})
	s.WriteMonth(month("h-1", "2026-10"))
	s.WriteMonth(month("h-1", "2026-11"))
	st, _ := s.Stats()
	if st.Months != 2 || st.First != "2026-10" || st.Last != "2026-11" || st.Bytes <= 0 {
		t.Fatalf("stats = %+v", st)
	}
	n, err := s.DeleteMonths()
	if err != nil || n != 2 {
		t.Fatalf("deleted %d, %v", n, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "settings.json")); err != nil {
		t.Fatal("settings.json deleted")
	}
	if st, _ := s.Stats(); st.Months != 0 {
		t.Fatalf("stats after delete = %+v", st)
	}
}

func TestSavedMonthsOldestFirst(t *testing.T) {
	s, _, _ := open(t)
	s.WriteMonth(month("h-1", "2026-11"))
	s.WriteMonth(month("h-1", "2026-09"))
	ms, err := s.SavedMonths("h-1")
	if err != nil || len(ms) != 2 || ms[0].Month != "2026-09" {
		t.Fatalf("got %+v %v", ms, err)
	}
}
```

- [ ] **Step 2: Run** `make -C server test` → fails: `undefined: Open`.
- [ ] **Step 3: Implement `storage.go`**

```go
// Package storage keeps the household's data on disk: one JSON file per home
// and month, written so that a power cut never leaves a half-written file.
package storage

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/sirupsen/logrus"
)

const formatVersion = 1

var (
	homeRe     = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)
	monthRe    = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)
	ErrBadHome = errors.New("invalid home id or month")
)

func ValidHomeID(id string) bool { return homeRe.MatchString(id) }

type Settings struct {
	Version         int               `json:"version"`
	Enabled         bool              `json:"enabled"`
	FirstEmptyMonth map[string]string `json:"firstEmptyMonth,omitempty"`
}

type Month struct {
	Version   int             `json:"version"`
	Home      string          `json:"home"`
	Month     string          `json:"month"`
	FetchedAt time.Time       `json:"fetchedAt"`
	Settled   bool            `json:"settled"`
	Response  json.RawMessage `json:"response"`
}

type Stats struct {
	Months      int
	First, Last string
	Bytes       int64
}

type Store struct {
	dir string
	log logrus.FieldLogger
	mu  sync.Mutex // one writer at a time; reads of other files are fine
}

func Open(dir string, log logrus.FieldLogger) (*Store, error) {
	if err := os.MkdirAll(filepath.Join(dir, "homes"), 0o700); err != nil {
		return nil, fmt.Errorf("cannot create %s: %w", dir, err)
	}
	// Leftovers from a power cut mid-write.
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && strings.HasSuffix(p, ".tmp") {
			log.Warnf("removing unfinished file %s", p)
			os.Remove(p)
		}
		return nil
	})
	return &Store{dir: dir, log: log}, nil
}

func (s *Store) monthPath(home, ym string) (string, error) {
	if !ValidHomeID(home) || !monthRe.MatchString(ym) {
		return "", ErrBadHome
	}
	return filepath.Join(s.dir, "homes", home, ym+".json"), nil
}

func (s *Store) Settings() (Settings, error) {
	b, err := os.ReadFile(filepath.Join(s.dir, "settings.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return Settings{Version: formatVersion}, nil
	}
	if err != nil {
		return Settings{}, err
	}
	var st Settings
	if err := json.Unmarshal(b, &st); err != nil {
		return Settings{}, fmt.Errorf("settings.json is unreadable: %w", err)
	}
	return st, nil
}

func (s *Store) SaveSettings(st Settings) error {
	st.Version = formatVersion
	b, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return writeAtomic(filepath.Join(s.dir, "settings.json"), b)
}

func (s *Store) ReadMonth(home, ym string) (Month, bool) {
	p, err := s.monthPath(home, ym)
	if err != nil {
		return Month{}, false
	}
	b, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) {
		return Month{}, false
	}
	if err != nil {
		s.log.Warnf("cannot read %s: %v", p, err)
		return Month{}, false
	}
	var m Month
	if err := json.Unmarshal(b, &m); err != nil || m.Home != home || m.Month != ym {
		s.setAside(p)
		return Month{}, false
	}
	if m.Version != formatVersion {
		s.log.Warnf("%s has unknown format version %d; it will be downloaded again", p, m.Version)
		return Month{}, false
	}
	return m, true
}

func (s *Store) setAside(p string) {
	s.log.Warnf("%s is unreadable; renamed to .corrupt and will be downloaded again", p)
	os.Rename(p, p+".corrupt")
}

func (s *Store) WriteMonth(m Month) error {
	p, err := s.monthPath(m.Home, m.Month)
	if err != nil {
		return err
	}
	m.Version = formatVersion
	b, err := json.Marshal(m)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	return writeAtomic(p, b)
}

// writeAtomic writes to p.tmp, flushes it, renames it over p and flushes the
// folder, so a reader sees either the old or the new file.
func writeAtomic(p string, b []byte) error {
	tmp := p + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.Write(b); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		os.Remove(tmp)
		return err
	}
	if d, err := os.Open(filepath.Dir(p)); err == nil {
		d.Sync()
		d.Close()
	}
	return nil
}

func (s *Store) monthFiles() ([]string, error) {
	return filepath.Glob(filepath.Join(s.dir, "homes", "*", "*.json"))
}

func (s *Store) DeleteMonths() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	files, err := s.monthFiles()
	if err != nil {
		return 0, err
	}
	n := 0
	for _, f := range files {
		if err := os.Remove(f); err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}

func (s *Store) Stats() (Stats, error) {
	files, err := s.monthFiles()
	if err != nil {
		return Stats{}, err
	}
	var st Stats
	for _, f := range files {
		info, err := os.Stat(f)
		if err != nil {
			continue
		}
		ym := strings.TrimSuffix(filepath.Base(f), ".json")
		st.Months++
		st.Bytes += info.Size()
		if st.First == "" || ym < st.First {
			st.First = ym
		}
		if ym > st.Last {
			st.Last = ym
		}
	}
	return st, nil
}

func (s *Store) SavedMonths(home string) ([]Month, error) {
	if !ValidHomeID(home) {
		return nil, ErrBadHome
	}
	files, err := filepath.Glob(filepath.Join(s.dir, "homes", home, "*.json"))
	if err != nil {
		return nil, err
	}
	sort.Strings(files)
	var out []Month
	for _, f := range files {
		if m, ok := s.ReadMonth(home, strings.TrimSuffix(filepath.Base(f), ".json")); ok {
			out = append(out, m)
		}
	}
	return out, nil
}
```

- [ ] **Step 4: Run** `make -C server fmt vet test` → all ok, fmt prints nothing.
- [ ] **Step 5: Commit** `feat(storage): month files on disk, written atomically`.

### Task 3: `Server` type, no-cache TTL and the `source` field

**Files:**
- Create: `server/internal/api/server.go`
- Modify: `server/internal/api/router.go` (Deps + `NewRouter` delegates), `server/internal/api/handlers.go` (`fetchOnce` skips caching for `ttl < 0`; `periodResponse.Source`)
- Test: `server/internal/api/handlers_test.go`

**Interfaces:**
- Consumes: `storage.Store` (Task 2).
- Produces:
  - `api.Deps` gains `Store *storage.Store` (nil = storage unavailable) and `SettingsPassword string`.
  - `api.New(d Deps) *Server`; `(*Server) Handler() http.Handler`; `NewRouter(d)` returns `New(d).Handler()` so existing tests are unchanged.
  - `const noCache = -1 * time.Second` — a build function returning it is not cached.
  - `type source struct { Kind string \`json:"kind"\`; SavedAt *time.Time \`json:"savedAt,omitempty"\`; Reason string \`json:"reason,omitempty"\` }` with kinds `live`, `saved-settled`, `saved`; `periodResponse.Source source \`json:"source"\``.
  - `(*handlers).storageOn() bool` — `d.Store != nil` and settings `Enabled`. Settings are read through `(*handlers).settings()` which caches them in memory (field `st storage.Settings`, guarded by a mutex, loaded once in `New`, updated by Task 6's PUT).

- [ ] **Step 1: Failing tests** (append to `handlers_test.go`)

```go
func TestPeriodHasLiveSource(t *testing.T) {
	_, _, d := setup(t)
	body := get(t, NewRouter(d), "/api/period?home=h1&month=2026-11").Body.String()
	if !strings.Contains(body, `"source":{"kind":"live"}`) {
		t.Fatalf("no live source: %s", body[:200])
	}
}

func TestNegativeTTLIsNotCached(t *testing.T) {
	_, _, d := setup(t)
	h := &handlers{d: d}
	calls := 0
	build := func() ([]byte, time.Duration, error) { calls++; return []byte("x"), noCache, nil }
	h.fetchOnce(context.Background(), "k", build)
	h.fetchOnce(context.Background(), "k", build)
	if calls != 2 {
		t.Fatalf("built %d times, want 2", calls)
	}
}
```

- [ ] **Step 2: Run** → fails (`noCache` undefined, no `source`).
- [ ] **Step 3: Implement**
  - In `fetchOnce`: `if err == nil && ttl >= 0 { h.d.Cache.Set(key, b, ttl) }`.
  - `const noCache = -1 * time.Second` with comment "build results that must not be cached (saved fallbacks)".
  - Add `Source source \`json:"source"\`` to `periodResponse`; `buildPeriod` sets `Source: source{Kind: "live"}`.
  - `server.go`:

```go
package api

import (
	"net/http"
	"sync"

	"github.com/calzonswe/off-peak/server/internal/storage"
)

// Server owns the handlers, so the HTTP router and the background collector
// share one cache, one fetch-once guard and one view of the settings.
type Server struct {
	h *handlers
}

func New(d Deps) *Server {
	h := &handlers{d: d}
	if d.Store != nil {
		st, err := d.Store.Settings()
		if err != nil {
			d.Log.Errorf("cannot read storage settings, storage stays off: %v", err)
		}
		h.st = st
	}
	return &Server{h: h}
}

func (s *Server) Handler() http.Handler { return newRouter(s.h) }

func (h *handlers) settings() storage.Settings {
	h.stMu.Lock()
	defer h.stMu.Unlock()
	return h.st
}

func (h *handlers) storageOn() bool { return h.d.Store != nil && h.settings().Enabled }

var _ sync.Locker = (*sync.Mutex)(nil)
```

  - `handlers` struct gains `stMu sync.Mutex; st storage.Settings`.
  - `router.go`: rename the body of `NewRouter` into `newRouter(h *handlers) http.Handler` (using `h.d.StaticDir`), and `func NewRouter(d Deps) http.Handler { return New(d).Handler() }`.
- [ ] **Step 4: Run** `make -C server fmt vet test` → ok (all existing tests unchanged and green).
- [ ] **Step 5: Commit** `refactor(api): Server type, source field, uncached builds`.

### Task 4: Serving months from storage (steps 1–5)

**Files:**
- Modify: `server/internal/api/handlers.go`
- Test: create `server/internal/api/storage_flow_test.go`

**Interfaces:**
- Consumes: Task 2 `Store`, Task 3 `storageOn`, `noCache`, `source`.
- Produces:
  - `(*handlers).monthResponse(ctx, home tibber.Home, p period.Period, key string) ([]byte, error)` — the full month flow, used by the HTTP handler and by the collector (Task 5).
  - `loadProfile` returns a fourth value `esettFailed bool` (true only when eSett returned an error, not when there was nothing to ask).
  - Saved fallback reasons: `tibber_unreachable`, `rate_limited`, `esett_unreachable`.
  - A month is saved only when it has at least one consumption value with `kwh != null`.

Flow to implement (month periods; storage on):
1. `Cache.Get(key)` hit → return (inside `fetchOnce` as today).
2. Saved file with `Settled` → unmarshal `Response` into `periodResponse`, set `Source{Kind:"saved-settled"}`, marshal, `Cache.Set(key, b, 0)`, return.
3. Else build live (`buildPeriod`). On success: if eSett failed and the saved copy exists with `ProfileAvailable` → return saved copy with `Source{Kind:"saved", SavedAt, Reason:"esett_unreachable"}` and `noCache`, do not write. Otherwise save (`Settled = periodTTL(p, resp) == 0`) when non-empty; a write error is logged at error level and recorded via `h.recordWriteError(err)` (Task 5 status; until then a no-op method) but does not fail the request.
4. Live build fails with `upstreamError` or `tibber.ErrRateLimited` and a saved copy exists → saved copy with reason (`rate_limited` for `ErrRateLimited`, else `tibber_unreachable`), not cached.
5. Otherwise the error as today.

`last32` (storage on): steps 1, 3 (without saving) and 5; step 4 builds the response from the saved months the range spans (`p.From`'s month and the month of `p.To - 1ns`) when all exist: concatenate their `Consumption`, `Prices`, `Profile` filtered to `[p.From, p.To)` with `series.Within`, `ProfileCorrections` filtered the same way, `ProfileAvailable` = all saved months had it, `Gaps` recomputed with `series.MissingDays(p.CompleteDays(now), consumption, period.Stockholm)`, `Period` from `p`, `Source.SavedAt` = oldest `FetchedAt`.

With storage off: exactly today's behaviour (no reads, no writes).

- [ ] **Step 1: Failing tests** (`storage_flow_test.go`)

```go
package api

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/storage"
	"github.com/calzonswe/off-peak/server/internal/tibber"
	"github.com/sirupsen/logrus"
)

func withStore(t *testing.T, d Deps, enabled bool) (Deps, *storage.Store) {
	t.Helper()
	st, err := storage.Open(t.TempDir(), logrus.New())
	if err != nil {
		t.Fatal(err)
	}
	st.SaveSettings(storage.Settings{Enabled: enabled})
	d.Store = st
	return d, st
}

type srcResp struct {
	Source struct {
		Kind    string     `json:"kind"`
		SavedAt *time.Time `json:"savedAt"`
		Reason  string     `json:"reason"`
	} `json:"source"`
	Consumption []json.RawMessage `json:"consumption"`
}

// Step 3: a settled month fetched live is saved as settled.
func TestLiveMonthIsSaved(t *testing.T) {
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, true)
	get(t, NewRouter(d), novPath)
	m, ok := st.ReadMonth("h1", "2026-11")
	if !ok || !m.Settled {
		t.Fatalf("saved = %+v ok=%v", m, ok)
	}
}

// Step 2: a settled saved month is served without upstream calls.
func TestSettledMonthServedFromDisk(t *testing.T) {
	ft, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, true)
	get(t, NewRouter(d), novPath) // fills the file
	ft2, fe2, d2, _ := completeSetup(t)
	d2.Store = d.Store
	before := ft2.dataCalls
	var r srcResp
	decode(t, get(t, NewRouter(d2), novPath).Body.String(), &r)
	if ft2.dataCalls != before || fe2.calls != 0 || r.Source.Kind != "saved-settled" {
		t.Fatalf("upstream calls %d/%d, source %+v", ft2.dataCalls-before, fe2.calls, r.Source)
	}
	_ = ft
}

// Step 4: Tibber down and a saved copy exists.
func TestSavedCopyWhenTibberDown(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC) // November not settled yet
	d, _ = withStore(t, d, true)
	get(t, NewRouter(d), novPath)
	ft2, _, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = d.Store
	ft2.dataErr = errors.New("dial failed")
	ft2.generate = false
	rec := get(t, NewRouter(d2), novPath)
	var r srcResp
	decode(t, rec.Body.String(), &r)
	if rec.Code != 200 || r.Source.Kind != "saved" || r.Source.Reason != "tibber_unreachable" || r.Source.SavedAt == nil || len(r.Consumption) == 0 {
		t.Fatalf("%d %+v", rec.Code, r.Source)
	}
}

func TestSavedCopyWhenRateLimited(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	d, _ = withStore(t, d, true)
	get(t, NewRouter(d), novPath)
	ft2, _, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = d.Store
	ft2.dataErr, ft2.generate = tibber.ErrRateLimited, false
	var r srcResp
	decode(t, get(t, NewRouter(d2), novPath).Body.String(), &r)
	if r.Source.Reason != "rate_limited" {
		t.Fatalf("%+v", r.Source)
	}
}

// eSett down: keep the saved copy that has a profile instead of a live one without.
func TestSavedCopyWhenEsettDown(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	clk.t = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	d, st := withStore(t, d, true)
	get(t, NewRouter(d), novPath)
	_, fe2, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = st
	fe2.generate, fe2.err = false, errors.New("esett down")
	var r srcResp
	decode(t, get(t, NewRouter(d2), novPath).Body.String(), &r)
	if r.Source.Kind != "saved" || r.Source.Reason != "esett_unreachable" {
		t.Fatalf("%+v", r.Source)
	}
	if m, _ := st.ReadMonth("h1", "2026-11"); !strings.Contains(string(m.Response), `"profileAvailable":true`) {
		t.Fatal("saved copy with profile was overwritten")
	}
}

// Step 5: no saved copy → the usual error.
func TestNoSavedCopyGivesError(t *testing.T) {
	ft, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, true)
	ft.dataErr, ft.generate = errors.New("dial failed"), false
	if rec := get(t, NewRouter(d), novPath); rec.Code != 502 {
		t.Fatalf("%d", rec.Code)
	}
}

func TestStorageOffNeitherReadsNorWrites(t *testing.T) {
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, false)
	get(t, NewRouter(d), novPath)
	if _, ok := st.ReadMonth("h1", "2026-11"); ok {
		t.Fatal("wrote while off")
	}
}

func TestEmptyMonthIsNotSaved(t *testing.T) {
	ft, fe, d, _ := setupClock(t)
	d, st := withStore(t, d, true)
	ft.consumption, ft.prices = nil, nil
	fe.err = esett.ErrNotPublished
	get(t, NewRouter(d), "/api/period?home=h1&month=2021-01")
	if _, ok := st.ReadMonth("h1", "2021-01"); ok {
		t.Fatal("empty month saved")
	}
}

func TestLast32FromSavedMonths(t *testing.T) {
	_, _, d, clk := completeSetup(t)
	d, _ = withStore(t, d, true)
	r := NewRouter(d)
	get(t, r, "/api/period?home=h1&month=2026-11")
	get(t, r, "/api/period?home=h1&month=2026-12")
	ft2, _, d2, clk2 := completeSetup(t)
	clk2.t = clk.t
	d2.Store = d.Store
	ft2.dataErr, ft2.generate = errors.New("dial failed"), false
	var resp struct {
		srcResp
		Gaps []string `json:"gaps"`
	}
	rec := get(t, NewRouter(d2), "/api/period?home=h1&range=last32")
	decode(t, rec.Body.String(), &resp)
	if rec.Code != 200 || resp.Source.Kind != "saved" || len(resp.Consumption) == 0 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String()[:200])
	}
}
```

- [ ] **Step 2: Run** → fails (no saving, no `saved` source).
- [ ] **Step 3: Implement** in `handlers.go`:
  - `period()` calls `h.monthResponse(ctx, *home, p, key)` instead of the inline `fetchOnce` block, then falls back:

```go
	b, err := h.monthResponse(ctx, *home, p, key)
	if err != nil {
		if saved, ok := h.savedFallback(*home, p, err); ok {
			c.Data(http.StatusOK, jsonContentType, saved)
			return
		}
		h.fail(c, err)
		return
	}
	c.Data(http.StatusOK, jsonContentType, b)
```

  - `monthResponse`:

```go
func (h *handlers) monthResponse(ctx context.Context, home tibber.Home, p period.Period, key string) ([]byte, error) {
	isMonth := p.Label != "last32"
	return h.fetchOnce(ctx, key, func() ([]byte, time.Duration, error) {
		on := h.storageOn() && isMonth
		var saved storage.Month
		var haveSaved bool
		if on {
			saved, haveSaved = h.d.Store.ReadMonth(home.ID, p.Label)
			if haveSaved && saved.Settled {
				b, err := withSource(saved.Response, source{Kind: "saved-settled"})
				return b, 0, err
			}
		}
		resp, esettFailed, err := h.buildPeriod(ctx, home, p)
		if err != nil {
			return nil, 0, err
		}
		if on && esettFailed && haveSaved && savedHasProfile(saved) {
			at := saved.FetchedAt
			b, err := withSource(saved.Response, source{Kind: "saved", SavedAt: &at, Reason: "esett_unreachable"})
			return b, noCache, err
		}
		b, err := json.Marshal(resp)
		if err != nil {
			return nil, 0, err
		}
		ttl := h.periodTTL(p, resp)
		if on && hasConsumption(resp) {
			if err := h.d.Store.WriteMonth(storage.Month{Home: home.ID, Month: p.Label, FetchedAt: h.d.Now().UTC(), Settled: ttl == 0, Response: b}); err != nil {
				h.d.Log.Errorf("could not save %s %s: %v", home.ID, p.Label, err)
				h.recordWriteError(err)
			}
		}
		return b, ttl, nil
	})
}
```

  - `buildPeriod` returns `(periodResponse, bool, error)`; the bool is `esettFailed` from `loadProfile`.
  - `withSource(raw json.RawMessage, s source) ([]byte, error)` — unmarshal into `periodResponse`, set `Source`, marshal.
  - `savedHasProfile(m storage.Month) bool` — unmarshal and return `ProfileAvailable`.
  - `hasConsumption(r periodResponse) bool` — any `Consumption[i].KWh != nil`.
  - `savedFallback(home, p, err) ([]byte, bool)`: only when `h.storageOn()`, and `err` is `upstreamError` or wraps `tibber.ErrRateLimited` (never `ErrUnauthorized`, `ErrNoToken`, `context.Canceled`). Month: `ReadMonth`; last32: `combineSaved(home, p)` as described above. Log at warning level: `"serving saved data for %s %s: %s"` with the reason.
  - `recordWriteError(err error)` — empty method for now (Task 5 fills it).
- [ ] **Step 4: Run** `make -C server fmt vet test` → ok.
- [ ] **Step 5: Commit** `feat(api): serve and save months with local storage`.

### Task 5: Background collector

**Files:**
- Create: `server/internal/api/collector.go`, `server/internal/api/collector_test.go`

**Interfaces:**
- Consumes: `monthResponse` (Task 4), `storage.Store`, `period.Month`, `settleWindow`.
- Produces:
  - `type CollectorStatus struct { Downloading *Progress \`json:"downloading"\`; LastUpdate *time.Time \`json:"lastUpdate"\`; LastError *PassError \`json:"lastError"\`; WriteError string \`json:"writeError,omitempty"\` }`
  - `type Progress struct { Done int \`json:"done"\`; Total *int \`json:"total"\` }`
  - `type PassError struct { At time.Time \`json:"at"\`; Code string \`json:"code"\`; RetryAt time.Time \`json:"retryAt"\` }` — codes: `tibber_unreachable`, `rate_limited`, `token_rejected`, `internal`.
  - `(*Server) RunCollector(ctx context.Context)` — blocks until ctx is done.
  - `(*Server) Wake()` — start a pass now (non-blocking; used when storage is switched on).
  - `(*handlers).collectorStatus() CollectorStatus` (copy under lock).
  - `handlers` fields: `colMu sync.Mutex; col CollectorStatus; wake chan struct{}` (buffered 1, made in `New`), `sleep func(ctx context.Context, d time.Duration) error` (default real sleep honouring ctx; tests replace it).
  - Timing constants: `collectorFirstDelay = 30 * time.Second`, `collectorInterval = time.Hour`, `collectorPause = 10 * time.Second`.

Pass (`(*handlers).collectPass(ctx) error`), skipped unless `storageOn()`:
1. `homes := h.loadHomes(ctx)`; for each home with `storage.ValidHomeID(home.ID)`:
2. **Keep up to date:** the current month; the previous month if `now < prevMonth.To + settleWindow`; every saved month with `Settled == false`. For each: `monthResponse(ctx, home, p, key)` (same key format as the HTTP handler: `"period:" + home.ID + ":" + p.Label`), then `sleep(collectorPause)`.
3. **History:** `ym := shiftMonth(current, -1)`; loop: stop if `ym <= settings.FirstEmptyMonth[home.ID]` (when set); if saved and settled → `ym--` and continue without pause; else fetch with `monthResponse`; if the response has no consumption → save `FirstEmptyMonth[home.ID] = ym` via `Store.SaveSettings` (merging with current settings) and stop; else `Done++`, `sleep(collectorPause)`, `ym--`. Before each month, check `storageOn()` and `ctx.Err()` (switch-off stops at the month boundary).
4. Errors: `ErrRateLimited` → code `rate_limited`; `upstreamError` → `tibber_unreachable`; `ErrUnauthorized` → `token_rejected`; others → `internal`. Set `LastError{At: now, Code, RetryAt: now + collectorInterval}`, log one warning, end the pass. Success → `LastError = nil`, `LastUpdate = now`, `Downloading = nil`.
5. `Downloading.Total`: when `FirstEmptyMonth` is known, the number of months from current back to it (exclusive); otherwise nil.
6. `recordWriteError(err)` sets `WriteError = "write_failed"`; a successful write in a later pass clears it (`WriteMonth` success path calls `clearWriteError()`).

`RunCollector`: wait `collectorFirstDelay` (or a wake), then loop: run a pass, wait `collectorInterval` or a wake or ctx done.

- [ ] **Step 1: Failing tests** (`collector_test.go`) — use `completeSetup` with `ft.generate = true` but make months before `2026-09` empty by wrapping the fake:

```go
package api

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/series"
	"github.com/calzonswe/off-peak/server/internal/tibber"
)

// historyTibber has data only from firstData onward, like a real account.
type historyTibber struct {
	*fakeTibber
	firstData time.Time
	fetched   []time.Time
}

func (h *historyTibber) Consumption(ctx context.Context, id string, from time.Time, n int, r tibber.Resolution) ([]series.Consumption, error) {
	h.fetched = append(h.fetched, from)
	c, err := h.fakeTibber.Consumption(ctx, id, from, n, r)
	if from.Before(h.firstData) {
		return nil, err
	}
	return c, err
}

func collectorSetup(t *testing.T) (*Server, *historyTibber, *[]time.Duration) {
	ft, fe, d, _ := completeSetup(t)
	fe.err = nil
	// September starts 2026-08-31T22:00Z (Stockholm midnight), August before that.
	ht := &historyTibber{fakeTibber: ft, firstData: time.Date(2026, 8, 31, 0, 0, 0, 0, time.UTC)}
	d.Tibber = ht
	d, _ = withStore(t, d, true)
	s := New(d)
	var pauses []time.Duration
	s.h.sleep = func(ctx context.Context, p time.Duration) error { pauses = append(pauses, p); return ctx.Err() }
	return s, ht, &pauses
}

func TestPassDownloadsBackwardsAndStopsAtFirstEmptyMonth(t *testing.T) {
	s, _, pauses := collectorSetup(t)
	if err := s.h.collectPass(context.Background()); err != nil {
		t.Fatal(err)
	}
	for _, ym := range []string{"2026-12", "2026-11", "2026-10", "2026-09"} {
		if _, ok := s.h.d.Store.ReadMonth("h1", ym); !ok {
			t.Errorf("%s not saved", ym)
		}
	}
	if _, ok := s.h.d.Store.ReadMonth("h1", "2026-08"); ok {
		t.Error("empty month saved")
	}
	st, _ := s.h.d.Store.Settings()
	if st.FirstEmptyMonth["h1"] != "2026-08" {
		t.Errorf("firstEmptyMonth = %v", st.FirstEmptyMonth)
	}
	for _, p := range *pauses {
		if p != collectorPause {
			t.Fatalf("pause %s", p)
		}
	}
	if len(*pauses) == 0 {
		t.Fatal("no pacing")
	}
}

func TestSecondPassDoesNotRefetchSettledMonths(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	s.h.collectPass(context.Background())
	s.h.d.Cache = newEmptyCache(s.h.d.Now) // simulate a restart: memory gone, files kept
	ht.fetched = nil
	s.h.collectPass(context.Background())
	for _, f := range ht.fetched {
		if f.Before(time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)) {
			t.Fatalf("refetched settled month starting %s", f)
		}
	}
}

func TestPassIdleWhenOff(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	s.h.st.Enabled = false
	s.h.collectPass(context.Background())
	if len(ht.fetched) != 0 {
		t.Fatal("fetched while off")
	}
}

func TestPassRecordsTibberFailure(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	ht.dataErr, ht.generate = errors.New("dial failed"), false
	s.h.collectPass(context.Background())
	st := s.h.collectorStatus()
	if st.LastError == nil || st.LastError.Code != "tibber_unreachable" || !st.LastError.RetryAt.After(st.LastError.At) {
		t.Fatalf("%+v", st.LastError)
	}
}

func TestRateLimitEndsPass(t *testing.T) {
	s, ht, _ := collectorSetup(t)
	ht.dataErr, ht.generate = tibber.ErrRateLimited, false
	s.h.collectPass(context.Background())
	if len(ht.fetched) != 1 {
		t.Fatalf("kept going after rate limit: %d fetches", len(ht.fetched))
	}
	if s.h.collectorStatus().LastError.Code != "rate_limited" {
		t.Fatal("wrong code")
	}
}

var _ = esett.ErrNotPublished
```

  Also add to `handlers_test.go` a helper `func newEmptyCache(now func() time.Time) *cache.Cache { return cache.New(200, now) }`.

- [ ] **Step 2: Run** → fails (`collectPass` undefined).
- [ ] **Step 3: Implement `collector.go`** following the pass description above. `shiftMonth(ym string, delta int) string` helper (same arithmetic as the frontend's). `RunCollector`:

```go
func (s *Server) RunCollector(ctx context.Context) {
	h := s.h
	wait := func(d time.Duration) bool {
		t := time.NewTimer(d)
		defer t.Stop()
		select {
		case <-ctx.Done():
			return false
		case <-t.C:
		case <-h.wake:
		}
		return true
	}
	if !wait(collectorFirstDelay) {
		return
	}
	for {
		if h.storageOn() {
			if err := h.collectPass(ctx); err != nil && ctx.Err() == nil {
				h.d.Log.Warnf("storage update stopped: %v", err)
			}
		}
		if !wait(collectorInterval) {
			return
		}
	}
}

func (s *Server) Wake() {
	select {
	case s.h.wake <- struct{}{}:
	default:
	}
}
```

  Info logs: `"storage update started"`, `"storage update finished: %d months fetched, %d already saved"`.
- [ ] **Step 4: Run** `make -C server fmt vet test` → ok. Also run `go test -race ./internal/api/` in Docker: `docker run --rm -u $(id -u):$(id -g) -e HOME=/tmp -e GOCACHE=/src/.gocache/build -e GOMODCACHE=/src/.gocache/mod -e CGO_ENABLED=1 -v $PWD/server:/src -w /src golang:1.25 go test -race ./internal/api/` (the non-alpine image has gcc) → ok.
- [ ] **Step 5: Commit** `feat(api): background collector for history and updates`.

### Task 6: Storage settings API

**Files:**
- Create: `server/internal/api/storage_handlers.go`, `server/internal/api/storage_handlers_test.go`
- Modify: `server/internal/api/router.go` (routes)

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces: routes `GET /api/storage`, `PUT /api/storage`, `DELETE /api/storage/data`. Response of GET (and of successful PUT/DELETE):

```json
{
  "available": true,
  "enabled": true,
  "passwordRequired": false,
  "months": 65, "firstMonth": "2021-08", "lastMonth": "2026-12", "bytes": 6400000,
  "downloading": {"done": 23, "total": null},
  "lastUpdate": "2026-12-05T06:12:00Z",
  "lastError": {"at": "…", "code": "tibber_unreachable", "retryAt": "…"},
  "writeError": "write_failed"
}
```

  `available` is false when `Deps.Store` is nil (volume not writable at start-up); PUT/DELETE then answer 503 `{"error":"storage_unavailable"}`.
- Variable `passwordDelay = time.Second` (tests set it to 0).
- `(*handlers).onEnable func()` — set by `Server` to `s.Wake`.

- [ ] **Step 1: Failing tests**

```go
package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func send(t *testing.T, h http.Handler, method, path, body, password string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if password != "" {
		req.Header.Set("X-Settings-Password", password)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestStorageStatusAndToggleWithoutPassword(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, false)
	r := NewRouter(d)
	if body := get(t, r, "/api/storage").Body.String(); !strings.Contains(body, `"enabled":false`) || !strings.Contains(body, `"passwordRequired":false`) {
		t.Fatal(body)
	}
	if rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, ""); rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	if s, _ := st.Settings(); !s.Enabled {
		t.Fatal("not persisted")
	}
}

func TestPasswordRequired(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	d.SettingsPassword = "s3cret"
	log, hook := newTestLogger()
	d.Log = log
	r := NewRouter(d)
	for _, pw := range []string{"", "nope-attempt"} {
		rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, pw)
		if rec.Code != 403 || !strings.Contains(rec.Body.String(), `"wrong_password"`) {
			t.Fatalf("%q: %d %s", pw, rec.Code, rec.Body.String())
		}
	}
	if rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, "s3cret"); rec.Code != 200 {
		t.Fatalf("%d", rec.Code)
	}
	if rec := send(t, r, "DELETE", "/api/storage/data", "", "nope-attempt"); rec.Code != 403 {
		t.Fatalf("delete without password: %d", rec.Code)
	}
	for _, e := range hook.AllEntries() {
		if strings.Contains(e.Message, "s3cret") || strings.Contains(e.Message, "nope-attempt") {
			t.Fatalf("password in log: %q", e.Message)
		}
	}
	if !strings.Contains(get(t, r, "/api/storage").Body.String(), `"passwordRequired":true`) {
		t.Fatal("passwordRequired not reported")
	}
}

func TestWrongPasswordIsSlow(t *testing.T) {
	passwordDelay = 50 * time.Millisecond
	defer func() { passwordDelay = 0 }()
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	d.SettingsPassword = "s3cret"
	start := time.Now()
	send(t, NewRouter(d), "PUT", "/api/storage", `{"enabled":true}`, "nope")
	if time.Since(start) < 50*time.Millisecond {
		t.Fatal("no delay on wrong password")
	}
}

func TestPutNeedsJSON(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, _ = withStore(t, d, false)
	req := httptest.NewRequest("PUT", "/api/storage", strings.NewReader(`enabled=true`))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rec := httptest.NewRecorder()
	NewRouter(d).ServeHTTP(rec, req)
	if rec.Code != 415 {
		t.Fatalf("%d", rec.Code)
	}
}

func TestDeleteSavedData(t *testing.T) {
	passwordDelay = 0
	_, _, d, _ := completeSetup(t)
	d, st := withStore(t, d, true)
	r := NewRouter(d)
	get(t, r, novPath)
	if rec := send(t, r, "DELETE", "/api/storage/data", "", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"months":0`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	if s, _ := st.Settings(); !s.Enabled {
		t.Fatal("delete changed settings")
	}
}

func TestStorageUnavailable(t *testing.T) {
	_, _, d, _ := completeSetup(t)
	r := NewRouter(d) // no Store
	if !strings.Contains(get(t, r, "/api/storage").Body.String(), `"available":false`) {
		t.Fatal("available not false")
	}
	if rec := send(t, r, "PUT", "/api/storage", `{"enabled":true}`, ""); rec.Code != 503 {
		t.Fatalf("%d", rec.Code)
	}
}
```

- [ ] **Step 2: Run** → fails (404s).
- [ ] **Step 3: Implement** `storage_handlers.go`: `checkPassword(c) bool` using `subtle.ConstantTimeCompare([]byte(got), []byte(h.d.SettingsPassword)) == 1` when the password is non-empty; on failure `time.Sleep(passwordDelay)`, log `"wrong settings password"` (no value), 403. PUT: require `Content-Type` starting with `application/json` (else 415 `{"error":"bad_request"}`), decode `{"enabled":bool}`, update settings under `stMu` (keep `FirstEmptyMonth`), `SaveSettings`, on write failure 500 `{"error":"storage_write_failed"}`; log info `"storage switched on"/"off"`; when switched on call `h.onEnable` if set. DELETE: `DeleteMonths`, also clear in-memory cache entries? No — the memory cache holds live answers, not files; leave it. Log info `"deleted %d saved months"`. GET builds the status from `Store.Stats()`, `settings()`, `collectorStatus()`. Register the routes in `newRouter`.
- [ ] **Step 4: Run** `make -C server fmt vet test` → ok.
- [ ] **Step 5: Commit** `feat(api): storage settings endpoints with optional password`.

### Task 7: Wiring, Docker volume, README, decisions

**Files:**
- Modify: `server/main.go`, `Dockerfile`, `docker-compose.yml`, `README.md`, `docs/decisions.md`, `docker-compose.verify.yml` (add a volume too, so the fake stack can test storage)

- [ ] **Step 1: `main.go`** — after config:

```go
	store, err := storage.Open(cfg.DataDir, log)
	if err != nil {
		log.Errorf("local storage unavailable, the app runs without it: %v", err)
		store = nil
	}
	srv := api.New(api.Deps{ /* existing fields */, Store: store, SettingsPassword: cfg.SettingsPassword })
	httpSrv := &http.Server{Addr: ":" + cfg.Port, Handler: srv.Handler(), ...}
	...
	collectorDone := make(chan struct{})
	go func() { srv.RunCollector(ctx); close(collectorDone) }()
	...
	<-ctx.Done()
	// existing shutdown, then:
	select {
	case <-collectorDone:
	case <-shutdownCtx.Done():
	}
```

  (Assign `store = nil` as a typed nil must not leak into the interface-free field: `Deps.Store` is `*storage.Store`, so a nil pointer is fine.) Also replace the stale comment on `resolution` with "Tibber consumption is hourly only (R1, decisions.md 2026-12-05)".
- [ ] **Step 2: `Dockerfile`** runtime stage: `RUN apk add --no-cache ca-certificates && adduser -D -H -u 10001 offpeak && mkdir -p /data && chown offpeak /data` and `VOLUME /data` is **not** added (compose defines the volume).
- [ ] **Step 3: `docker-compose.yml`**:

```yaml
    volumes:
      - off-peak-data:/data
...
volumes:
  off-peak-data:
    name: off-peak-data
```

  `docker-compose.verify.yml`: same with volume name `off-peak-verify-data`.
- [ ] **Step 4: README** — replace "Backup and restore" with a "Local storage" section (what it does, starts off, Settings → switch, password and blank meaning, where data lives: `docker volume inspect off-peak-data`, warning that `docker compose down -v` deletes it, files are not encrypted) and a new "Backup and restore":

```bash
docker run --rm -v off-peak-data:/data:ro -v "$PWD":/backup alpine tar czf /backup/off-peak-data-$(date +%F).tar.gz -C /data .
```

```bash
docker compose stop
docker run --rm -v off-peak-data:/data -v "$PWD":/backup alpine sh -c 'rm -rf /data/* && tar xzf /backup/off-peak-data-YYYY-MM-DD.tar.gz -C /data && chown -R 10001 /data'
docker compose up -d
```

  plus "keep a copy of `.env`". Add log lines to the log table: `serving saved data for …`, `could not save …`, `… is unreadable; renamed to .corrupt …`, `storage update stopped: …`.
- [ ] **Step 5: `docs/decisions.md`** — entry "2026-12-05 — Local storage" with the decisions table from the spec, the CSRF reasoning (PUT/DELETE need a CORS preflight the server never grants), the format-version rule, and "files not encrypted".
- [ ] **Step 6: Verify** `make test` → all green; `docker compose up -d --build`; `docker compose exec offpeak ls -ld /data` shows owner `offpeak`; `curl -s localhost:3000/api/storage` shows `"available":true,"enabled":false`; `docker compose logs` has no error lines.
- [ ] **Step 7: Commit** `feat: wire local storage, Docker volume, backup docs`.

---

# Phase U — Storage in the app

### Task 8: API client, types and texts

**Files:**
- Modify: `src/api/types.ts`, `src/api/client.ts`, `src/i18n/en.ts`, `src/i18n/sv.ts`, `src/test/apiFixture.ts`
- Create: `src/components/storageText.ts`, `src/components/storageText.test.ts`
- Test: `src/api/client.test.ts` (create if missing)

**Interfaces:**
- Produces:
  - `ApiSource = { kind: 'live' } | { kind: 'saved-settled' } | { kind: 'saved'; savedAt: string; reason: 'tibber_unreachable' | 'esett_unreachable' | 'rate_limited' }`; `ApiPeriod.source?: ApiSource` (optional so old cached answers still type-check; the fixture sets `{ kind: 'live' }`).
  - `ApiStorageStatus` matching Task 6's JSON (`downloading: { done: number; total: number | null } | null`, `lastUpdate: string | null`, `lastError: { at: string; code: string; retryAt: string } | null`, `writeError?: string`, `firstMonth?: string`, `lastMonth?: string`).
  - `getStorage(): Promise<ApiStorageStatus>`; `setStorageEnabled(enabled: boolean, password?: string)`; `deleteSavedData(password?: string)` — both return `ApiStorageStatus`, send `X-Settings-Password` only when a password is given.
  - `ApiErrorCode` gains `'wrong_password' | 'storage_unavailable' | 'storage_write_failed'` (added to `KNOWN`).
  - `getPeriod(home, sel, signal?: AbortSignal)` — passes `signal` to `fetch`; an abort rejects with the `AbortError` unchanged (not converted to `server_unreachable`).
  - `storageLines(s: ApiStorageStatus, t, lang, now: Date): string[]` — the status sentences, in the spec's order.
  - `savedNote(src: ApiSource | undefined, t, lang): string | null`.
- i18n keys (en / sv), exact text:

| key | en | sv |
|---|---|---|
| `settings.open` | Settings | Inställningar |
| `settings.title` | Settings | Inställningar |
| `settings.close` | Close settings | Stäng inställningar |
| `storage.title` | Local storage | Lokal lagring |
| `storage.switch` | Save data on this server | Spara data på den här servern |
| `storage.explain` | Keeps your history on this server so the app still works when Tibber or eSett can't be reached. | Sparar din historik på den här servern så att appen fungerar även när Tibber eller eSett inte går att nå. |
| `storage.saved` | Saved: {first} – {last} ({count} months, {size}) | Sparat: {first} – {last} ({count} månader, {size}) |
| `storage.downloading` | Downloading history: {done} of {total} months… | Hämtar historik: {done} av {total} månader… |
| `storage.downloadingOpen` | Downloading history: {done} months so far… | Hämtar historik: {done} månader hittills… |
| `storage.lastUpdate` | Last update: {when} | Senaste uppdatering: {when} |
| `storage.failed` | Last attempt failed at {at}: {reason} Trying again at {retry}. | Senaste försöket misslyckades {at}: {reason} Försöker igen {retry}. |
| `storage.reason.tibber_unreachable` | Tibber couldn't be reached. | Tibber gick inte att nå. |
| `storage.reason.rate_limited` | Tibber asked us to slow down. | Tibber bad oss sakta ner. |
| `storage.reason.token_rejected` | Tibber rejected the token. | Tibber godkände inte token. |
| `storage.reason.internal` | Something went wrong on the server. | Något gick fel på servern. |
| `storage.writeError` | Saving is not possible: the server cannot write its data folder. The app still works, without saving. | Det går inte att spara: servern kan inte skriva i sin datamapp. Appen fungerar ändå, utan att spara. |
| `storage.offKept` | Storage is off. {count} saved months are kept. | Lagringen är avstängd. {count} sparade månader finns kvar. |
| `storage.unavailable` | Storage is not available: the data folder could not be opened. See the server log. | Lagring är inte tillgänglig: datamappen gick inte att öppna. Se serverloggen. |
| `storage.delete` | Delete saved data | Radera sparad data |
| `storage.deleteConfirm` | Delete {count} saved months? This cannot be undone. Data still available from Tibber can be downloaded again. | Radera {count} sparade månader? Det går inte att ångra. Data som fortfarande finns hos Tibber kan hämtas igen. |
| `storage.deleteYes` | Delete | Radera |
| `storage.cancel` | Cancel | Avbryt |
| `storage.password` | Settings password | Lösenord för inställningar |
| `storage.wrongPassword` | Wrong password. | Fel lösenord. |
| `storage.savedNote` | Saved data from {when} – {service} couldn't be reached. | Sparad data från {when} – {service} gick inte att nå. |
| `storage.savedNoteRate` | Saved data from {when} – Tibber asked us to slow down. | Sparad data från {when} – Tibber bad oss sakta ner. |

  `{when}`/`{at}`/`{retry}` use `formatDateTime` (Task "eSett smoothing" helper, "30 Nov, 00:00"); "today HH:MM" is not required. `{size}` is `formatNumber(bytes/1e6, lang, 1) + ' MB'`. `{first}`/`{last}` use `formatMonthShort` — add to `format.ts`: `"Aug 2021"` / `"aug. 2021"` via `Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' })`.

- [ ] **Step 1: Failing tests** — `storageText.test.ts`:

```ts
import { expect, test } from 'vitest'
import { translate } from '../i18n'
import { savedNote, storageLines } from './storageText'
import type { ApiStorageStatus } from '../api/types'

const t = (lang: 'en' | 'sv') => (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(lang, k, v)
const nb = (s: string) => s.replace(/[  ]/g, ' ')
const base: ApiStorageStatus = {
  available: true, enabled: true, passwordRequired: false, months: 65, firstMonth: '2021-08', lastMonth: '2026-12',
  bytes: 6_100_000, downloading: null, lastUpdate: '2026-12-05T05:12:00Z', lastError: null,
}

test('saved and last update', () => {
  expect(storageLines(base, t('en'), 'en', new Date()).map(nb)).toEqual([
    'Saved: Aug 2021 – Dec 2026 (65 months, 6.1 MB)',
    'Last update: 5 Dec, 06:12',
  ])
})

test('downloading with and without a known total, and a failure', () => {
  const s = { ...base, downloading: { done: 23, total: null }, lastError: { at: '2026-12-05T05:12:00Z', code: 'tibber_unreachable', retryAt: '2026-12-05T06:12:00Z' } }
  const lines = storageLines(s, t('en'), 'en', new Date()).map(nb)
  expect(lines).toContain('Downloading history: 23 months so far…')
  expect(lines).toContain("Last attempt failed at 5 Dec, 06:12: Tibber couldn't be reached. Trying again at 5 Dec, 07:12.")
  const known = storageLines({ ...base, downloading: { done: 23, total: 65 } }, t('sv'), 'sv', new Date()).map(nb)
  expect(known).toContain('Hämtar historik: 23 av 65 månader…')
})

test('off with files kept, write error, unavailable', () => {
  expect(storageLines({ ...base, enabled: false }, t('en'), 'en', new Date()).map(nb)).toContain('Storage is off. 65 saved months are kept.')
  expect(storageLines({ ...base, writeError: 'write_failed' }, t('en'), 'en', new Date()).join(' ')).toContain('Saving is not possible')
  expect(storageLines({ ...base, available: false }, t('en'), 'en', new Date())).toEqual([
    'Storage is not available: the data folder could not be opened. See the server log.',
  ])
})

test('saved-data note only for fallbacks', () => {
  expect(savedNote({ kind: 'live' }, t('en'), 'en')).toBeNull()
  expect(savedNote({ kind: 'saved-settled' }, t('en'), 'en')).toBeNull()
  expect(nb(savedNote({ kind: 'saved', savedAt: '2026-12-02T13:05:00Z', reason: 'tibber_unreachable' }, t('en'), 'en')!)).toBe(
    "Saved data from 2 Dec, 14:05 – Tibber couldn't be reached."
  )
  expect(nb(savedNote({ kind: 'saved', savedAt: '2026-12-02T13:05:00Z', reason: 'esett_unreachable' }, t('sv'), 'sv')!)).toBe(
    'Sparad data från 2 dec. 14:05 – eSett gick inte att nå.'
  )
})
```

  `client.test.ts`: mock `fetch` with `vi.stubGlobal`; assert `setStorageEnabled(true, 'pw')` sends `PUT /api/storage`, `Content-Type: application/json`, header `X-Settings-Password: pw`, body `{"enabled":true}`; without a password no header; a 403 body `{"error":"wrong_password"}` rejects with `ApiError` code `wrong_password`; `getPeriod('h', {kind:'month', month:'2026-11'}, ctrl.signal)` passes the signal.
- [ ] **Step 2: Run** `yarn test` → fails.
- [ ] **Step 3: Implement** types, client calls (shared `sendJson(method, path, body?, password?)` next to `getJson`, same error mapping), texts in both language files, `storageText.ts`, `formatMonthShort`. Match the exact Intl output the tests expect; if Intl prints a different Swedish date form, adjust the test to the real output and note it in the commit message.
- [ ] **Step 4: Run** `yarn test && npx tsc -b --noEmit` → green.
- [ ] **Step 5: Commit** `feat(ui): storage API client and texts (EN/SV)`.

### Task 9: Settings panel

**Files:**
- Create: `src/components/SettingsPanel.tsx`, `src/components/SettingsPanel.css`, `src/components/SettingsPanel.test.tsx`
- Modify: `src/components/TopBar.tsx` (Settings button next to About, prop `onOpenSettings`), `src/App.tsx` (state `settingsOpen`, `inert` on TopBar and main when either sheet is open), `src/components/TopBar.test.tsx`

**Interfaces:**
- Consumes: Task 8 client and `storageLines`.
- Produces: `SettingsPanel({ open, onClose, api? })` where `api` defaults to `{ getStorage, setStorageEnabled, deleteSavedData }` (injectable for tests).

Behaviour:
- Built like `AboutPanel`: same sheet classes (reuse `about-*` CSS classes or copy them into `settings-*`), `role="dialog"`, `aria-modal`, focus on the close button when opened, focus returns to the opener, Escape and scrim click close, `inert` when closed.
- On open: `getStorage()`; while `downloading` is non-null, poll every 5 s (clear the interval on close/unmount).
- Switch: `<button role="switch" aria-checked={enabled}>` with label `storage.switch`. Clicking: if `passwordRequired` and no password entered yet, show the password field (`<input type="password" autocomplete="current-password">` labelled `storage.password`) and an OK button; then call `setStorageEnabled(!enabled, password)`. On `wrong_password` show `storage.wrongPassword` (`role="alert"`) and keep the field. The password lives in component state only and is cleared when the panel closes.
- Status lines from `storageLines` as `<p>` elements in a container with `aria-live="polite"`.
- Delete button (shown when `months > 0`): opens an inline confirmation (`role="alertdialog"`, text `storage.deleteConfirm` with the count, buttons Cancel — focused by default — and Delete in destructive style). Delete uses the same password flow.
- `available: false`: only the unavailable line; switch and delete hidden.

- [ ] **Step 1: Failing tests** (`SettingsPanel.test.tsx`) with a fake `api` object (`vi.fn()` returning statuses):
  - opens, shows "Save data on this server" switch with `aria-checked="false"`, and the saved/last update lines;
  - clicking the switch calls `setStorageEnabled(true, undefined)` and the switch becomes checked;
  - with `passwordRequired: true`: clicking shows the password field; entering `pw` and OK calls `setStorageEnabled(true, 'pw')`; a rejection with `new ApiError('wrong_password')` shows "Wrong password." with `role="alert"`;
  - Delete → confirmation with "Delete 65 saved months?…", Cancel has focus; Cancel closes it without calling `deleteSavedData`; Delete calls it;
  - polling: with `downloading` set, `vi.useFakeTimers()`, advance 5 s → `getStorage` called twice; close → no further calls;
  - Escape calls `onClose`; Swedish texts render with `initial="sv"`.
  - `TopBar.test.tsx`: a Settings button exists and calls `onOpenSettings`.
- [ ] **Step 2: Run** `yarn test` → fails.
- [ ] **Step 3: Implement** the panel, CSS (44 px targets, destructive button colour from the existing tokens, reduced-motion respected like `AboutPanel.css`), TopBar button, App wiring:

```tsx
  const [settingsOpen, setSettingsOpen] = useState(false)
  const sheetOpen = aboutOpen || settingsOpen
  // TopBar inert={sheetOpen}, <main inert={sheetOpen}>
  <SettingsPanel open={settingsOpen} onClose={closeSettings} />
```

- [ ] **Step 4: Run** `yarn test && npx tsc -b --noEmit` → green.
- [ ] **Step 5: Commit** `feat(ui): settings panel for local storage`.

### Task 10: "Saved data from …" note in the month view

**Files:**
- Modify: `src/components/Sidebar.tsx` (prop `savedNote?: string | null`, rendered first in `sidebar-notes`), `src/App.tsx` (pass `savedNote(period.data.source, t, lang)`), `src/components/Sidebar.test.tsx`

- [ ] **Step 1: Failing test** — Sidebar with `savedNote="Saved data from 2 Dec, 14:05 – Tibber couldn't be reached."` shows it; without the prop nothing extra renders.
- [ ] **Step 2: Run** → fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn test && npx tsc -b --noEmit` → green.
- [ ] **Step 5: Commit** `feat(ui): note when saved data stands in for a failed fetch`.

### Task 11: Checkpoint S+U — review and real-world checks

- [ ] **Step 1:** `make test` → all green; `yarn audit` → 0 vulnerabilities (no new packages, so this must be unchanged).
- [ ] **Step 2:** Code review of Phase S+U (`requesting-code-review`), fix findings (one fix round, then re-review the fixes).
- [ ] **Step 3: Fake stack** — `docker compose -f docker-compose.verify.yml up -d --build`; in the browser at <http://localhost:3001>: open Settings, switch on, watch "Downloading history…", wait for it to finish (fake API: from its first month), check Delete flow and Swedish texts; with `SETTINGS_PASSWORD=test` in the verify compose environment check the password prompt and the wrong-password message.
- [ ] **Step 4: Real server** (user's token is in `.env`; never print it):
  1. `docker compose up -d --build`; Settings → switch on; wait for the history download (about 65 months × 10 s ≈ 11 min); compare the Settings month count and size with `docker run --rm -v off-peak-data:/data:ro alpine sh -c 'ls /data/homes/*/ | wc -l; du -sh /data'`.
  2. `docker kill off-peak` mid-download (start again from a cleared volume or after Delete), `docker compose up -d`, confirm it continues and `find /data -name '*.tmp' -o -name '*.corrupt'` (inside an alpine container) finds nothing.
  3. `docker network disconnect off-peak_default off-peak` (network name from `docker inspect`), open November 2026, the current month and last 32 days: data shows with the "Saved data from …" note for the unsettled ones; settled months show no note; reconnect with `docker network connect`.
  4. Backup command from the README → delete saved data in the app → restore command → Settings shows the same count; November shows the same numbers ("You saved 83 kr").
- [ ] **Step 5:** Update this plan's Status block and `docs/decisions.md` (anything learned), commit `docs: checkpoint storage`.
- [ ] **Step 6:** Report to the user: done / tested how / open issues / next (Phase Y).

---

# Phase Y — Year view

### Task 12: Year in the view state

**Files:**
- Modify: `src/state/viewState.ts`, `src/state/viewState.test.ts`

**Interfaces:**
- Produces: `PeriodSelection` gains `{ kind: 'year'; year: string }`; `stockholmYear(now: Date): string`; `parseView` reads `?year=YYYY` (`^\d{4}$`, not in the future; otherwise default period); `serializeView` writes `year`; `monthForYear(year: string, now: Date): string` (January, or the current month for the current year); `yearOfMonth(ym: string): string`.

- [ ] **Step 1: Failing tests**

```ts
test('year in the URL', () => {
  const now = new Date('2026-12-05T10:00:00Z')
  expect(parseView('?year=2024', now).period).toEqual({ kind: 'year', year: '2024' })
  expect(parseView('?year=2027', now).period).toEqual({ kind: 'month', month: '2026-11' })
  expect(parseView('?year=24', now).period).toEqual({ kind: 'month', month: '2026-11' })
  expect(serializeView({ home: 'h', period: { kind: 'year', year: '2024' } })).toBe('?home=h&year=2024')
})

test('switching between month and year', () => {
  const now = new Date('2026-12-05T10:00:00Z')
  expect(monthForYear('2024', now)).toBe('2024-01')
  expect(monthForYear('2026', now)).toBe('2026-12')
  expect(yearOfMonth('2024-07')).toBe('2024')
})
```

- [ ] **Step 2: Run** → fails. **Step 3: Implement.** Fix any `switch`/`if` on `period.kind` that TypeScript now flags (`getPeriod` must throw for `year`: `throw new Error('year is loaded month by month')`; `usePeriodData` returns `idle` for a year selection).
- [ ] **Step 4: Run** `yarn test && npx tsc -b --noEmit` → green.
- [ ] **Step 5: Commit** `feat(ui): year period in the URL`.

### Task 13: Year calculation

**Files:**
- Create: `src/calc/year.ts`, `src/calc/year.test.ts`

**Interfaces:**
- Consumes: `summarize`, `Summary`, `Verdict`, `ApiPeriod`, `toNodes`, histogram functions.
- Produces:

```ts
export type MonthStatus = 'ready' | 'loading' | 'failed' | 'not-started'
export interface YearMonth { month: string; status: MonthStatus; data?: ApiPeriod }
export interface MonthRow { month: string; status: MonthStatus; kwh: number | null; cost: number | null; difference: number | null }
export interface YearSummary {
  verdict: Verdict                    // kind 'saved' | 'cost-more' | 'unavailable' | 'empty'
  rows: MonthRow[]
  comparableMonths: string[]
  readyMonths: string[]
  failedMonths: string[]              // failed or not-started
  areaRange: string[] | null          // [first, last] comparable month when not all ready months are comparable, else null
  hourly: Summary['hourly']
  corrections: ApiCorrection[]
  sources: ApiSource[]                // per ready month, for saved-data notes
  firstProfileMonth: string | null    // first ready month with profileAvailable
}
export function summarizeYear(months: YearMonth[]): YearSummary
```

Rules (from the spec): comparable = month verdict kind `saved` or `cost-more`; difference = Σ difference; potential = Σ potentialCost; percent = difference / potential × 100; kind `saved` when difference ≥ 0 else `cost-more`; no comparable month → `unavailable` if any consumption else `empty`; consumption/totalCost = Σ over ready months of their verdict's `consumption`/`totalCost`; avgPrice = totalCost / consumption; areaAvgPrice = potential / Σ comparable consumption; hourly from the concatenated `ApiPeriod`s (build one synthetic `ApiPeriod` with all consumption, prices and profile, `profileAvailable` true if any month has it, and run the same histogram code `summarize` uses — extract that part of `summarize` into an exported `hourlyOf(p: ApiPeriod): Summary['hourly']` in `summary.ts` without changing its output; the existing golden tests prove it).

- [ ] **Step 1: Failing tests** — build months from the October fixture (`octoberApiPeriod`) with relabelled months:

```ts
import { expect, test } from 'vitest'
import { octoberApiPeriod } from '../test/apiFixture'
import { summarize } from './summary'
import { summarizeYear, type YearMonth } from './year'

const oct = octoberApiPeriod()
const noProfile = octoberApiPeriod({ profileAvailable: false, profile: [] })
const m = (month: string, data = oct, status: YearMonth['status'] = 'ready'): YearMonth => ({ month, status, data: status === 'ready' ? data : undefined })

test('year verdict is the sum of the monthly verdicts', () => {
  const one = summarize(oct).verdict
  const y = summarizeYear([m('2024-01'), m('2024-02')])
  expect(y.verdict.difference).toBeCloseTo(2 * one.difference!, 6)
  expect(y.verdict.percent).toBeCloseTo(one.percent!, 6)
  expect(y.verdict.consumption).toBeCloseTo(2 * one.consumption, 6)
  expect(y.comparableMonths).toEqual(['2024-01', '2024-02'])
  expect(y.areaRange).toBeNull()
})

test('partial comparison names the comparable months', () => {
  const y = summarizeYear([m('2023-10', noProfile), m('2023-11'), m('2023-12')])
  expect(y.comparableMonths).toEqual(['2023-11', '2023-12'])
  expect(y.areaRange).toEqual(['2023-11', '2023-12'])
  expect(y.firstProfileMonth).toBe('2023-11')
  expect(y.rows[0].difference).toBeNull()
})

test('no comparison at all', () => {
  const y = summarizeYear([m('2022-01', noProfile)])
  expect(y.verdict.kind).toBe('unavailable')
  expect(y.verdict.difference).toBeNull()
})

test('failed and not-started months are listed and left out of totals', () => {
  const y = summarizeYear([m('2024-01'), m('2024-02', oct, 'failed'), m('2024-03', oct, 'not-started')])
  expect(y.failedMonths).toEqual(['2024-02', '2024-03'])
  expect(y.readyMonths).toEqual(['2024-01'])
  expect(y.verdict.difference).toBeCloseTo(summarize(oct).verdict.difference!, 6)
})

test('no months at all is empty', () => {
  const y = summarizeYear([])
  expect(y.verdict.kind).toBe('empty')
})

test('corrections are collected in time order', () => {
  const c1 = { start: '2024-02-01T00:00:00Z', original: 9, replacement: 1 }
  const c2 = { start: '2024-01-05T00:00:00Z', original: 8, replacement: 1 }
  const y = summarizeYear([m('2024-02', { ...oct, profileCorrections: [c1] }), m('2024-01', { ...oct, profileCorrections: [c2] })])
  expect(y.corrections).toEqual([c2, c1])
})

test('hourly chart data equals the month view for a single month', () => {
  expect(summarizeYear([m('2024-01')]).hourly).toEqual(summarize(oct).hourly)
})
```

- [ ] **Step 2: Run** → fails. **Step 3: Implement** `year.ts` and extract `hourlyOf`. **Step 4: Run** `yarn test && yarn test:utc && npx tsc -b --noEmit` → green, golden files unchanged (`git status` shows no change under `src/calc/__golden__`).
- [ ] **Step 5: Commit** `feat(calc): year summary as the sum of monthly verdicts`.

### Task 14: Loading a year

**Files:**
- Modify: `src/state/usePeriodData.ts` (export `loadPeriod`)
- Create: `src/state/useYearData.ts`, `src/state/useYearData.test.tsx`

**Interfaces:**
- Produces:
  - `loadPeriod(home: string, sel: PeriodSelection, fetcher: typeof getPeriod, signal?: AbortSignal): Promise<ApiPeriod>` — memory hit → resolved promise; else fetch and store in the shared memory (same `recall` rules).
  - `peekPeriod(home: string, sel: PeriodSelection): ApiPeriod | undefined`.
  - `useYearData(home: string | null, year: string | null, now: () => Date, fetcher = getPeriod): { months: YearMonth[]; retry: () => void; rateLimited: boolean; tokenRejected: boolean }`.

Behaviour: months `YYYY-01` … `YYYY-12`, or up to the current Stockholm month for the current year. Memory hits are `ready` immediately. Others start as `not-started`; a scheduler keeps at most 2 `loading`, in month order. On error: `rate_limited` → set `rateLimited`, stop starting new ones (remaining stay `not-started`); `token_rejected` → set `tokenRejected`, stop; others → that month `failed`, continue. Changing `home`/`year` aborts in-flight requests (one `AbortController` per run) and ignores late results. `retry()` sets failed and not-started months back to the queue and clears `rateLimited`.

- [ ] **Step 1: Failing tests** with a controllable fetcher (deferred promises keyed by month):
  - first render: January and February `loading`, March `not-started`; resolving January starts March;
  - for `now = 2026-12-05` and year 2026: 12 months; for 2026 with `now = 2026-03-10`: 3 months;
  - a month already in memory (`loadPeriod` called first) is `ready` without a fetch;
  - a rejected month (`new ApiError('tibber_unreachable')`) is `failed` and the queue continues;
  - `rate_limited` stops new starts, `rateLimited === true`; `retry()` restarts the remaining months;
  - rerender with another year aborts: the first run's `signal.aborted === true` and its late resolve does not change the new state.
- [ ] **Step 2: Run** → fails. **Step 3: Implement.** **Step 4: Run** `yarn test && npx tsc -b --noEmit` → green (existing `usePeriodData` tests unchanged).
- [ ] **Step 5: Commit** `feat(ui): load a year two months at a time`.

### Task 15: Month-by-month chart

**Files:**
- Modify: `src/components/chartData.ts`, `src/components/chartData.test.ts`
- Create: `src/components/MonthlyChart.tsx`

**Interfaces:**
- Produces: `monthlyChartData(rows: MonthRow[], c: ChartColors, t, lang)` (bars `chart.monthly.usage` on axis `kwh`; second dataset `chart.monthly.saved` as bars on axis `kr`, colour per value: `c.saved` (green token already used by the verdict) for ≥ 0, `c.neutral` (existing muted token) for < 0, `null` for no comparison); `monthlySummary(rows, t, lang): string | null` — "Best month: {month}, saved {amount}. {n} of {m} months saved money." (sv: "Bästa månad: {month}, sparade {amount}. {n} av {m} månader sparade pengar."); `MonthlyChart({ rows, onOpenMonth })` — Chart.js `onClick` and keyboard: the canvas gets `tabIndex=0`; ArrowLeft/Right move a focused month index shown with the active tooltip; Enter calls `onOpenMonth(month)`. Labels via `Intl` short month names in the current language. Tooltip shows "no comparison" (`chart.monthly.noComparison`), "Loading…" (`state.loading`, existing) or "couldn't load" (`chart.monthly.failed`) per row status.
- i18n keys: `chart.monthly.title` Month by month / Månad för månad; `chart.monthly.usage` Usage (kWh) / Förbrukning (kWh); `chart.monthly.saved` Saved (kr) / Sparat (kr); `chart.monthly.noComparison` no comparison / ingen jämförelse; `chart.monthly.failed` couldn't load / gick inte att hämta; `chart.monthly.explain` "Bars show how much you used each month. The second bar shows what hourly metering saved (or cost extra) compared with a monthly-average contract that month. Tap a month to open it." / "Staplarna visar hur mycket du använde varje månad. Den andra stapeln visar vad timmätning sparade (eller kostade extra) jämfört med ett månadsmedelpris den månaden. Tryck på en månad för att öppna den."; `chart.monthly.summary` as above.

- [ ] **Step 1: Failing tests** in `chartData.test.ts`: data arrays for three rows (ready with +120, ready with −30, no comparison) give usage values, saved values `[120, -30, null]`, colours `[saved, neutral, …]`; summary sentence in English and Swedish; summary is `null` when no row has a difference.
- [ ] **Step 2: Run** → fails. **Step 3: Implement** (chart options copied from `DailyChart`: responsive, reduced-motion, legend at the bottom, axis titles `kWh` and `kr`). **Step 4: Run** `yarn test && npx tsc -b --noEmit` → green.
- [ ] **Step 5: Commit** `feat(ui): month-by-month chart`.

### Task 16: Year navigation

**Files:**
- Create: `src/components/YearNav.tsx`
- Modify: `src/components/PeriodMenu.tsx` (third button "Year"/"År", key `period.year`), `src/components/TopBar.tsx` (show `YearNav` in year mode; props `maxYear: string`, `yearEmpty: boolean`), `src/components/TopBar.test.tsx`

**Interfaces:**
- Produces: `YearNav({ year, maxYear, prevDisabled, onChange })` — same structure and keyboard handling as `MonthNav` (ArrowLeft/Right, modal guard), labels `nav.previousYear` "Previous year"/"Föregående år", `nav.nextYear` "Next year"/"Nästa år"; "›" disabled when `year >= maxYear`; "‹" disabled when `prevDisabled`.
- PeriodMenu: Month → `{kind:'month', month: lastMonth}` where `lastMonth` is `monthForYear(year, now)` when coming from a year; Year → `{kind:'year', year: yearOfMonth(currentMonth)}` from a month, or the current year from last 32 days.

- [ ] **Step 1: Failing tests** (`TopBar.test.tsx`): Year button switches to `{kind:'year', year:'2026'}` from month `2026-11`; from year 2024, Month gives `2024-01`; YearNav arrows step years, "›" disabled at max, "‹" disabled when `yearEmpty`; ArrowLeft key steps back.
- [ ] **Step 2: Run** → fails. **Step 3: Implement.** **Step 4: Run** → green.
- [ ] **Step 5: Commit** `feat(ui): year navigation`.

### Task 17: Year page

**Files:**
- Modify: `src/App.tsx`, `src/components/Sidebar.tsx`, `src/components/verdictText.ts`, `src/i18n/en.ts`, `src/i18n/sv.ts`, `src/components/Sidebar.test.tsx`, `src/components/screens.test.tsx`

**Interfaces:**
- Consumes: Tasks 12–16, `savedNote` (Task 8).
- Produces:
  - `verdictText(v, t, lang, year?: string)` — with `year`: headings `verdict.year.saved` "In {year} you saved {amount}" / "Under {year} sparade du {amount}" and `verdict.year.costMore` "In {year} hourly metering cost you {amount} more" / "Under {year} kostade timmätning dig {amount} mer"; `unavailable` with year: `verdict.year.noComparison` "No comparison for {year} – the area profile starts in {month}" / "Ingen jämförelse för {year} – områdesprofilen börjar i {month}" (month from `firstProfileMonth` via `formatMonth`; when null: `verdict.year.noComparisonNone` "No comparison for {year} – no area profile is available" / "Ingen jämförelse för {year} – ingen områdesprofil finns").
  - Sidebar props for year mode: `coverage?: string` (replaces the day coverage line), `areaPriceLabel?: string`, `failed?: { text: string; onRetry: () => void }` (renders the text and a "Try again" button, existing key `state.retry`), `corrections` (existing), `savedNotes?: string[]`.
  - Texts: `period.year` Year / År; `period.yearSoFar` "{year} so far ({range})" / "{year} hittills ({range})" with range "1 Jan – 5 Dec" (`formatDayLabel` of 1 Jan and today); `year.coverage` "Based on {n} of {m} months" / "Baserat på {n} av {m} månader"; `year.failed` "{months} couldn't be loaded" / "{months} gick inte att hämta" (months joined with ", " using `Intl.ListFormat` in the current language); `metrics.areaPriceRange` "Area average price ({range})" / "Områdets snittpris ({range})" with range "Nov–Dec" (`formatMonthShort` without year when in the same year); `year.loading` "Loading {month}…" / "Hämtar {month}…".
- App in year mode: `useYearData(homeId, year, now)`; `useMemo(() => summarizeYear(months), [months])`; layout = `Sidebar` (year props) + `ChartCard(chart.monthly.*)` with `MonthlyChart` (`onOpenMonth` sets `{kind:'month', month}`) + `ChartCard(chart.hourly.*)` with `HourlyChart hourly={ys.hourly}`; status announcer: while loading `year.loading` for the first loading month, when done `"{year}: {verdict heading}"`; `tokenRejected` → `SetupScreen reason="rejected"`; `yearEmpty` for TopBar = all months ready and `verdict.kind === 'empty'`; empty year → `EmptyView messageKey="state.empty"` (charts hidden); saved notes = `savedNote` of each ready month's `source`, de-duplicated; corrections: up to 3 shown individually (existing one-correction text each), more → existing `metrics.correctedMany` with the count and the first.

- [ ] **Step 1: Failing tests**
  - `Sidebar.test.tsx`: year verdict headings in both languages; coverage line replaces the day coverage; area price label "(Nov–Dec)"; failed text with a working Try again button; no-comparison heading names November 2023.
  - `screens.test.tsx` (existing harness that renders `App` with a mocked `fetch`): `?year=2024` renders "Month by month", "By hour of day" and a heading starting "In 2024 you saved"; a 502 for March renders "March couldn't be loaded" and Try again refetches only March; clicking the Month button returns to `2024-01`.
- [ ] **Step 2: Run** → fails. **Step 3: Implement.** **Step 4: Run** `yarn test && yarn test:utc && npx tsc -b --noEmit` → green.
- [ ] **Step 5: Commit** `feat(ui): year page`.

### Task 18: Final checkpoint — review, browser and live checks, docs

- [ ] **Step 1:** `make test`, `yarn audit` → all green, 0 vulnerabilities.
- [ ] **Step 2:** Whole-branch code review (`requesting-code-review`), fix findings, re-review the fixes.
- [ ] **Step 3: Fake stack in the browser** (<http://localhost:3001>): year mode desktop light and phone dark; keyboard only (Year button, arrows, month chart focus + Enter); Swedish; reduced motion; a simulated outage (stop the fake API container) shows failed months and Try again; with storage on, the outage shows saved months with the note.
- [ ] **Step 4: Live check** (user's token, storage on and history downloaded):
  - 2026 so far, 2024 full year, 2022 no comparison, 2023 partial ("Based on 2 of 12 months", "Area average price (Nov–Dec)");
  - for 2024 and 2026, write down each month's verdict from the month view and check the year's verdict equals their sum (to the krona);
  - disconnect the network (as in Task 11) and open 2025: all months from storage, no failed months.
- [ ] **Step 5: Docs** — README: the Year view in "Using the app" (both languages' button names), storage section final; `docs/decisions.md`: what was learned; this plan's Status block; spec statuses "Implemented". Commit `docs: year view and storage finished`.
- [ ] **Step 6:** Report to the user: done / tested how / open issues / anything not verified; ask how to integrate the branch (merge locally, push and PR, or keep).
