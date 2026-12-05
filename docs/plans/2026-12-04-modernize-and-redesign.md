# Off-peak Modernize and Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Off-peak into a self-hosted, token-based, bilingual app with a verdict-first Apple-style UI, current dependencies, and a one-command Docker deployment.

**Architecture:** A Go server (gin + logrus) holds the Tibber token, fetches Tibber and eSett data, aligns the series to a shared time step, caches results in memory and serves the built web page. A fresh React 19 + Vite frontend reuses the existing calculation code, locked in place by golden-file tests, and renders a sidebar (verdict and key numbers) next to two Chart.js 4 charts.

**Tech Stack:** Go 1.25, gin, logrus · Node 24 (local ≥ 22 works), Yarn 1, React 19, TypeScript 5, Vite 7, Vitest 3, Testing Library, Chart.js 4 + react-chartjs-2 5 · Docker + docker compose.

**Spec:** `docs/specs/2026-12-04-modernize-and-redesign-design.md`, the source of truth for every requirement. Read it before starting.

## Status

_Update this block at the end of every session._

- **Current task:** Live token check done (Task 1 Steps 9–10 and Task 24 Step 2), on branch `fix/live-tibber-api`. Open: how to treat bad eSett values; the user compares "Total spot cost" with the invoice.
- **Last checkpoint:** Live check: three server fixes (deprecated fields, 744-item paging, hour alignment), verified against live data. See decisions.md 2026-12-05 "R1 done".
- **Open issues:**
  - eSett outlier on 2026-11-30 00:00 (VBG) skews the verdict; awaiting the user's decision on filtering.
  - Invoice comparison for November 2026 (app: "Total spot cost" 2,876 kr) not yet confirmed by the user.
  - Neither `master` nor `fix/live-tibber-api` is pushed to GitHub; push after the user is satisfied.

## Global Constraints

- All work happens on branch `upgrade/modernize`. Never force-push, never rewrite history, small commits after each working step.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- English in code, comments, commits and docs. User-facing text only through `src/i18n/en.ts` and `src/i18n/sv.ts`.
- Tests first (red → green → commit). Never claim something passes without running it and reading the output.
- The Tibber token is never logged, never returned in any HTTP response, never sent to the browser, never committed. `.env` is git-ignored.
- No new runtime dependency beyond those named in this plan. Dev-only test tools named here are approved with the plan.
- All time-of-day and date logic uses the `Europe/Stockholm` time zone explicitly, never the machine's local zone.
- Server env vars: `TIBBER_TOKEN` (required), `PORT` (default `8080`), `LOG_LEVEL` (default `info`), and `TIBBER_ENDPOINT` / `ESETT_ENDPOINT` (test-only overrides).
- Cache: past periods kept until restart, current month and `last32` for 1 hour, homes for 5 minutes, at most 200 entries, errors never cached.
- Outgoing HTTP: 15 s timeout; on HTTP 429 wait 2 s and retry once.
- Layout breakpoint: sidebar at width ≥ 900 px, single column below.
- Respect `prefers-color-scheme`, `prefers-reduced-motion`, `prefers-reduced-transparency`.
- Go is **not installed** on the host. Every Go command runs in Docker through `make -C server <target>` (defined in Task 7) or the explicit `docker run` lines given here.
- Stop and ask the user before deleting data, changing architecture, data model or scope, or adding a dependency not listed here.

## File Structure

```
.env.example                      dummy config (TIBBER_TOKEN, HOST_PORT, LOG_LEVEL)
docker-compose.yml                app service: restart unless-stopped, health check, log rotation
docker-compose.verify.yml         app + fake Tibber/eSett for screenshots without a real token
Dockerfile                        multi-stage: node build → go build → small alpine runtime
Makefile                          test / build / up / down shortcuts
README.md                         non-developer guide
.github/workflows/test.yml        CI: frontend tests, Go tests, docker build
tools/probe/                      one-off live API check (own go.mod, stdlib only)
server/
  go.mod, go.sum                  module github.com/calzonswe/off-peak/server
  Makefile                        Go commands run inside Docker
  main.go                         wiring, startup log, graceful shutdown
  internal/config/                env → Config
  internal/period/                month / last32 periods in Stockholm time
  internal/series/                data point types, Align, MissingDays
  internal/cache/                 TTL + size-capped in-memory cache
  internal/tibber/                Tibber GraphQL client
  internal/esett/                 eSett load-profile client
  internal/api/                   HTTP handlers and router
  cmd/fakeapis/                   fake Tibber + eSett for verification
src/
  main.tsx, App.tsx, App.css
  styles/tokens.css, styles/base.css
  i18n/en.ts, sv.ts, index.tsx, format.ts
  api/types.ts, client.ts
  state/viewState.ts, usePeriodData.ts
  calc/types.ts, time.ts, dataprep.ts, histogram.ts, verdict.ts, summary.ts, adapt.ts
  calc/fixtures/october2026.ts, calc/__golden__/*.json
  components/Icon.tsx, Disclosure.tsx, TopBar.tsx, MonthNav.tsx, PeriodMenu.tsx,
             LanguageSwitch.tsx, HomePicker.tsx, Sidebar.tsx, ChartCard.tsx,
             DailyChart.tsx, HourlyChart.tsx, chartColors.ts, SetupScreen.tsx,
             AboutPanel.tsx, StateViews.tsx, ErrorBoundary.tsx (+ matching .css)
  test/setup.ts, test/apiFixture.ts
```

Deleted along the way: `src/app/**`, `src/lib/**`, `src/App.css` (old), `src/index.tsx`, `src/index.css`, `src/global.d.ts`, `src/assets/`, `env.d.ts`, `.eslintrc.js`, `sentry.sh`, `k8s/`, `docker.example.env`, `server/client.example.env`, `server/cache.go`, `server/httputils.go`, `server/types.go`, `.github/workflows/go.yml`.

---

# Phase 0: Preparation

### Task 1: Protect secrets and run the live API probe

Answers the open question from spec §4.2: are Tibber consumption and eSett profiles available in 15-minute steps, and what are the exact GraphQL argument types?

**Files:**
- Modify: `.gitignore`
- Create: `.env.example`
- Create: `tools/probe/go.mod`, `tools/probe/main.go`
- Modify: `docs/decisions.md`

**Interfaces:**
- Produces: a recorded decision **R1** in `docs/decisions.md`: `Resolution = HOURLY` or `QUARTER_HOURLY` (used in Task 13), the confirmed consumption node field for cost (`unitCost` or `cost`), the GraphQL types of `home(id:)`, `after`, `first`, and the eSett timestamp format.

- [ ] **Step 1: Ignore `.env` before anyone writes a token**

Append to `.gitignore`:

```
# local secrets and caches
.env
server/.gocache
```

- [ ] **Step 2: Create `.env.example`**

```
# Copy this file to .env and fill in your own values.
# Never commit .env.

# Personal access token from https://developer.tibber.com/settings/access-token
TIBBER_TOKEN=your-token-here

# Port on your server where Off-peak is reachable (http://your-server:3000)
HOST_PORT=3000

# How much the server logs: debug, info, warn or error
LOG_LEVEL=info
```

- [ ] **Step 3: Verify `.env` is ignored**

Run: `git check-ignore -v .env`
Expected: a line ending in `.env` showing the `.gitignore` rule.

- [ ] **Step 4: Commit**

```bash
git add .gitignore .env.example
git commit -m "chore: ignore .env and add .env.example"
```

- [ ] **Step 5: Write the probe**

`tools/probe/go.mod`:

```
module probe

go 1.25
```

`tools/probe/main.go`:

```go
// Command probe checks, with your own token, which time resolutions Tibber
// and eSett offer and prints the schema details the server needs.
// It never prints the token.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

var client = &http.Client{Timeout: 20 * time.Second}

func main() {
	token := strings.TrimSpace(os.Getenv("TIBBER_TOKEN"))
	if token == "" {
		fmt.Fprintln(os.Stderr, "TIBBER_TOKEN is not set (add it to .env)")
		os.Exit(1)
	}

	section("Home field arguments (look for consumption: resolution type)")
	fmt.Println(gql(token, `{ __type(name: "Home") { fields { name args { name type { name kind ofType { name kind } } } } } }`))

	section("Enum values for energy resolution")
	fmt.Println(gql(token, `{ __type(name: "EnergyResolution") { enumValues { name } } }`))

	section("PriceInfo fields and arguments (look for range: resolution, after, first)")
	fmt.Println(gql(token, `{ __type(name: "PriceInfo") { fields { name args { name type { name kind ofType { name kind } } } } } }`))

	section("Consumption node fields (look for unitCost / cost)")
	fmt.Println(gql(token, `{ __type(name: "Consumption") { fields { name } } }`))

	section("Viewer.home argument type")
	fmt.Println(gql(token, `{ __type(name: "Viewer") { fields { name args { name type { name kind ofType { name kind } } } } } }`))

	section("Your homes")
	homesRaw := gql(token, `{ viewer { homes { id meteringPointData { priceAreaCode gridAreaCode } } } }`)
	fmt.Println(homesRaw)

	var homes struct {
		Data struct {
			Viewer struct {
				Homes []struct {
					ID                string
					MeteringPointData struct{ PriceAreaCode, GridAreaCode string }
				}
			}
		}
	}
	if err := json.Unmarshal([]byte(homesRaw), &homes); err != nil || len(homes.Data.Viewer.Homes) == 0 {
		fmt.Println("could not read homes, stopping")
		return
	}
	home := homes.Data.Viewer.Homes[0]

	yesterday := time.Now().UTC().Truncate(24*time.Hour).Add(-24 * time.Hour)
	after := yesterday.Add(-time.Millisecond).Format("2006-01-02T15:04:05.000Z")
	cursor := b64(after)

	for _, res := range []string{"HOURLY", "QUARTER_HOURLY"} {
		section("Consumption sample, resolution " + res)
		q := fmt.Sprintf(`{ viewer { home(id: "%s") { consumption(resolution: %s, after: "%s", first: 8) { nodes { from to consumption unitCost cost } } } } }`, home.ID, res, cursor)
		fmt.Println(gql(token, q))

		section("Price sample, resolution " + res)
		q = fmt.Sprintf(`{ viewer { home(id: "%s") { currentSubscription { priceInfo { range(resolution: %s, after: "%s", first: 8) { nodes { startsAt total } } } } } } }`, home.ID, res, cursor)
		fmt.Println(gql(token, q))
	}

	section("eSett profile sample for your area, yesterday")
	mba := map[string]string{"SE1": "10Y1001A1001A44P", "SE2": "10Y1001A1001A45N", "SE3": "10Y1001A1001A46L", "SE4": "10Y1001A1001A47J"}[home.MeteringPointData.PriceAreaCode]
	v := url.Values{}
	v.Set("start", yesterday.Format("2006-01-02T15:04:05.000Z"))
	v.Set("end", yesterday.Add(24*time.Hour).Format("2006-01-02T15:04:05.000Z"))
	v.Set("mba", mba)
	v.Set("mga", home.MeteringPointData.GridAreaCode)
	resp, err := client.Get("https://api.opendata.esett.com/EXP18/LoadProfile?" + v.Encode())
	if err != nil {
		fmt.Println("esett error:", err)
		return
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4000))
	fmt.Printf("HTTP %d\n%s\n", resp.StatusCode, body)
}

func gql(token, query string) string {
	payload, _ := json.Marshal(map[string]string{"query": query})
	req, _ := http.NewRequest(http.MethodPost, "https://api.tibber.com/v1-beta/gql", bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "request error: " + err.Error()
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 6000))
	return fmt.Sprintf("HTTP %d %s", resp.StatusCode, body)
}

func section(title string) { fmt.Printf("\n===== %s =====\n", title) }

func b64(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }
```

Add `"encoding/base64"` to the import list.

- [ ] **Step 6: Check that the probe compiles**

Run: `docker run --rm -v "$PWD/tools/probe":/src -w /src golang:1.25-alpine go vet .`
Expected: no output, exit code 0.

- [ ] **Step 7: Commit the probe**

```bash
git add tools/probe
git commit -m "chore: add live Tibber/eSett probe"
```

- [ ] **Step 8: Ask the user to create `.env`**

Tell the user: "Please copy `.env.example` to `.env` and put your Tibber token in it (create one at developer.tibber.com → Settings → Access token). Tell me when done." **Do not handle the token yourself.** If the user can't do this now, record in `docs/decisions.md` "R1: not yet probed, defaulting to HOURLY", continue with `HOURLY`, and repeat Steps 9–10 in Task 24.

- [ ] **Step 9: Run the probe**

Run: `docker run --rm --env-file .env -v "$PWD/tools/probe":/src -w /src golang:1.25-alpine go run .`
Expected: sections with `HTTP 200` responses. Read them and note:
1. Does `consumption(resolution: QUARTER_HOURLY)` return nodes 15 minutes apart, or an error?
2. Does `range(resolution: QUARTER_HOURLY)` return prices 15 minutes apart?
3. Is the cost field `unitCost`, `cost`, or both? (The old app used `unitCost`.)
4. The type names of `home(id:)` (expected `ID!`), `after` (expected `String`), `first` (expected `Int`).
5. eSett: HTTP status, timestamp format (e.g. `2026-12-03T00:00:00.000Z` or without `Z`), and spacing between rows.

- [ ] **Step 10: Record result R1 in `docs/decisions.md` and commit**

Append, filling in the observed facts:

```markdown
## 2026-12-04 — R1: live API probe results

- Tibber consumption QUARTER_HOURLY: <supported | not supported>
- Tibber price range QUARTER_HOURLY: <supported | not supported>
- **Chosen resolution: <HOURLY | QUARTER_HOURLY>** (QUARTER_HOURLY only if consumption supports it,
  since 15-minute prices give no benefit without 15-minute consumption)
- Cost field: <unitCost | cost>
- GraphQL types: home(id: <ID!>), after: <String>, first: <Int>
- eSett: step <60 | 15> minutes, timestamp format <example>
```

If any GraphQL type or field differs from the expectations above, **update the query constants in Task 11 before implementing it** and note that in the decision.

```bash
git add docs/decisions.md
git commit -m "docs: record live API probe results (R1)"
```

---

# Phase 1: Calculation safety net and new frontend toolchain

### Task 2: Golden characterization of the current calculations

Lock today's numbers before touching anything. The old code runs under the old toolchain one last time.

**Files:**
- Create: `src/calc/fixtures/october2026.ts`
- Create: `src/legacy.characterization.test.ts` (temporary, deleted in Task 3)
- Create (generated): `src/calc/__golden__/aggregate-oct2026.json`, `src/calc/__golden__/histogram-oct2026.json`

**Interfaces:**
- Produces: `octoberFixture(): { consumption: ConsumptionNode[]; price: PriceNode[]; profile: ProfileNode[] }` with the old node shapes (`{from, to, unitCost, consumption}`, `{startsAt, total}`, `{time, value}`) and no imports. Produces the two golden JSON files.

- [ ] **Step 1: Write the fixture** (`src/calc/fixtures/october2026.ts`)

```ts
// Deterministic synthetic data for October 2026 in Europe/Stockholm.
// 745 hours, because daylight saving time ends on 2026-10-25.
// Includes: null consumption values, a six-hour meter gap, and a final day
// where the area profile is zero (DSO data not yet published).
// This file must stay free of imports so old and new code can both use it.

const FROM = Date.parse('2026-09-30T22:00:00.000Z')
const HOUR = 3_600_000
const HOURS = 745

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits

export function octoberFixture() {
  const consumption: { from: string; to: string; unitCost: number | null; consumption: number | null }[] = []
  const price: { startsAt: string; total: number }[] = []
  const profile: { time: string; value: number }[] = []

  for (let i = 0; i < HOURS; i++) {
    const t = new Date(FROM + i * HOUR)
    const iso = t.toISOString()
    const h = t.getUTCHours()
    const total = round(0.6 + 0.5 * Math.sin(((h - 6) / 24) * 2 * Math.PI) + (i % 24) / 100, 4)
    const kwh =
      i % 97 === 5 ? null : round(0.4 + 0.3 * Math.sin(i / 3) + (h >= 15 && h <= 19 ? 0.8 : 0), 3)

    consumption.push({
      from: iso,
      to: new Date(FROM + (i + 1) * HOUR).toISOString(),
      consumption: kwh,
      unitCost: kwh === null ? null : round(kwh * total, 4),
    })
    price.push({ startsAt: iso, total })
    profile.push({
      time: iso,
      value: i >= 720 ? 0 : round(1000 + 400 * Math.sin(((h - 4) / 24) * 2 * Math.PI), 2),
    })
  }

  // Six-hour meter gap on 2026-10-12
  const withGap = consumption.filter((_, i) => i < 270 || i > 275)
  return { consumption: withGap, price, profile }
}
```

- [ ] **Step 2: Install the old dependencies**

Run: `yarn install --frozen-lockfile`
Expected: finishes with `Done`. If it fails on engine checks, run `yarn install --frozen-lockfile --ignore-engines`.

- [ ] **Step 3: Confirm the old baseline test passes**

Run: `TZ=Europe/Stockholm yarn vitest run src/app/Graph/GraphLoader.lib.test.ts`
Expected: `1 passed`.

- [ ] **Step 4: Write the characterization test** (`src/legacy.characterization.test.ts`)

```ts
import { expect, test } from 'vitest'
import { aggregateDays } from './lib/dataprep'
import { consumptionHistogram, profileLine, meanPrice } from './app/Graph/Charts/Histogram.lib'
import { octoberFixture } from './calc/fixtures/october2026'

test('golden: aggregateDays for October 2026', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = aggregateDays(consumption, price, profile)
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot(
    './calc/__golden__/aggregate-oct2026.json'
  )
})

test('golden: histogram series for October 2026', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = {
    consumption: consumptionHistogram(consumption).data,
    profile: profileLine(profile),
    meanPrice: meanPrice(price),
  }
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot(
    './calc/__golden__/histogram-oct2026.json'
  )
})
```

- [ ] **Step 5: Generate the golden files**

Run: `TZ=Europe/Stockholm yarn vitest run src/legacy.characterization.test.ts -u`
Expected: `2 passed`, and both JSON files now exist.

- [ ] **Step 6: Sanity-check the golden files**

Run: `head -c 600 src/calc/__golden__/aggregate-oct2026.json; echo; grep -c '"startTime"' src/calc/__golden__/aggregate-oct2026.json`
Expected: readable day objects, and a day count between 28 and 31 (days with gaps are skipped by design). `weightedAverage` must be a number, not `null`.

- [ ] **Step 7: Run once more without `-u` to prove the result is stable**

Run: `TZ=Europe/Stockholm yarn vitest run src/legacy.characterization.test.ts`
Expected: `2 passed`.

- [ ] **Step 8: Commit**

```bash
git add src/calc src/legacy.characterization.test.ts
git commit -m "test: golden characterization of current calculations"
```

### Task 3: Replace the frontend toolchain

**Files:**
- Modify: `package.json`, `tsconfig.json`, `index.html`, `.nvmrc`, `.prettierrc`, `yarn.lock` (regenerated)
- Replace: `vite.config.ts`
- Create: `src/main.tsx`, `src/App.tsx` (placeholder), `src/App.test.tsx` (placeholder), `src/test/setup.ts`, `src/vite-env.d.ts`
- Delete: `src/app/`, `src/lib/`, `src/App.css`, `src/index.tsx`, `src/index.css`, `src/global.d.ts`, `src/assets/`, `src/legacy.characterization.test.ts`, `env.d.ts`, `.eslintrc.js`

**Interfaces:**
- Produces: scripts `yarn dev`, `yarn build`, `yarn test` (TZ=Europe/Stockholm), `yarn test:utc` (calc under UTC). A jsdom test environment with `@testing-library/jest-dom` matchers.

- [ ] **Step 1: Delete the old frontend code**

```bash
git rm -r -q src/app src/lib src/App.css src/index.tsx src/index.css src/global.d.ts src/assets src/legacy.characterization.test.ts env.d.ts .eslintrc.js
```

- [ ] **Step 2: Write the new `package.json`**

```json
{
  "name": "off-peak",
  "version": "2.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -p . && vite build",
    "test": "TZ=Europe/Stockholm vitest run",
    "test:utc": "TZ=UTC vitest run src/calc",
    "test:watch": "TZ=Europe/Stockholm vitest",
    "format": "prettier --write src"
  },
  "dependencies": {},
  "devDependencies": {}
}
```

- [ ] **Step 3: Install the dependencies (exact majors)**

```bash
rm -rf node_modules yarn.lock
yarn add react@^19 react-dom@^19 chart.js@^4 react-chartjs-2@^5
yarn add -D typescript@^5 vite@^7 @vitejs/plugin-react@^5 vitest@^3 jsdom@^26 \
  @testing-library/react@^16 @testing-library/dom@^10 @testing-library/jest-dom@^6 \
  @testing-library/user-event@^14 @types/react@^19 @types/react-dom@^19 prettier@^3
```

Expected: `success Saved lockfile.`

- [ ] **Step 4: Write `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["DOM", "DOM.Iterable", "ES2023"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "resolveJsonModule": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true
  },
  "include": ["src", "vite.config.ts"]
}
```

- [ ] **Step 5: Write `vite.config.ts`**

```ts
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'build', sourcemap: true },
  server: {
    port: 3000,
    proxy: { '/api': 'http://localhost:8080' },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
  },
})
```

- [ ] **Step 6: Write `index.html`** (no Google Fonts, no `/env` script)

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="/favicon.ico" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="color-scheme" content="light dark" />
    <title>Off-peak</title>
  </head>
  <body>
    <noscript>Off-peak needs JavaScript.</noscript>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 7: Small config files**

`.nvmrc`:
```
24
```

`.prettierrc` (drop the removed option `jsxBracketSameLine`):
```json
{
  "singleQuote": true,
  "semi": false,
  "trailingComma": "es5",
  "printWidth": 100,
  "bracketSameLine": true,
  "arrowParens": "always"
}
```

`src/vite-env.d.ts`:
```ts
/// <reference types="vite/client" />
```

`src/test/setup.ts`:
```ts
import '@testing-library/jest-dom/vitest'
import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'

afterEach(() => cleanup())
```

- [ ] **Step 8: Write the failing placeholder test** (`src/App.test.tsx`)

```tsx
import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import App from './App'

test('renders the app name', () => {
  render(<App />)
  expect(screen.getByRole('heading', { name: 'Off-peak' })).toBeInTheDocument()
})
```

Run: `yarn test`
Expected: FAIL, cannot resolve `./App`.

- [ ] **Step 9: Placeholder app**

`src/App.tsx` (replaced in Task 21):
```tsx
export default function App() {
  return <h1>Off-peak</h1>
}
```

`src/main.tsx` (replaced in Task 21):
```tsx
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
```

- [ ] **Step 10: Run tests and build**

Run: `yarn test && yarn build`
Expected: `1 passed`; build ends with `✓ built in` and writes `build/index.html`.

- [ ] **Step 11: Commit**

```bash
git add -A package.json yarn.lock tsconfig.json vite.config.ts index.html .nvmrc .prettierrc src
git commit -m "build: replace frontend toolchain with React 19, Vite 7, Vitest 3"
```

### Task 4: Port the calculation code

**Files:**
- Create: `src/calc/types.ts`, `src/calc/time.ts`, `src/calc/time.test.ts`, `src/calc/dataprep.ts`, `src/calc/dataprep.test.ts`, `src/calc/histogram.ts`, `src/calc/histogram.test.ts`

**Interfaces:**
- Consumes: `octoberFixture()` and the golden files (Task 2).
- Produces:
  - `types.ts`: `ConsumptionNode { from: string; to?: string; unitCost: number | null; consumption: number | null }`, `PriceNode { startsAt: string; total: number }`, `ProfileNode { time: string; value: number }`, `Day`, `Aggregation` (same fields as the old `dataprep.ts`).
  - `time.ts`: `stockholmDateKey(d: Date): string` (`"2026-10-03"`), `stockholmHour(d: Date): number` (0–23).
  - `dataprep.ts`: `aggregateDays(consumption, price, profile): Aggregation`, `totalProfiledCost(consumption: number[], prices: number[], profile: number[]): number`, `weightedPeriodPrice(prices: number[], profile: number[]): number`.
  - `histogram.ts`: `consumptionShares(consumption: ConsumptionNode[]): number[]` (24 values, %), `profileShares(profile: ProfileNode[]): number[]` (24 values, %), `meanPrice(price: PriceNode[]): number[]` (old behavior, fixed in Task 5).

- [ ] **Step 1: Write the failing time-helper test** (`src/calc/time.test.ts`)

```ts
import { expect, test } from 'vitest'
import { stockholmDateKey, stockholmHour } from './time'

test('date key uses Stockholm time, not UTC', () => {
  // 23:30 UTC on 2 Oct is 01:30 on 3 Oct in Stockholm (summer time, UTC+2)
  expect(stockholmDateKey(new Date('2026-10-02T23:30:00Z'))).toBe('2026-10-03')
})

test('hour uses Stockholm time on both sides of the DST change', () => {
  expect(stockholmHour(new Date('2026-10-24T22:00:00Z'))).toBe(0) // UTC+2
  expect(stockholmHour(new Date('2026-10-25T23:00:00Z'))).toBe(0) // UTC+1
  expect(stockholmHour(new Date('2026-10-25T00:00:00Z'))).toBe(2)
  expect(stockholmHour(new Date('2026-10-25T01:00:00Z'))).toBe(2) // repeated hour
})
```

Run: `yarn test src/calc/time.test.ts`
Expected: FAIL, cannot resolve `./time`.

- [ ] **Step 2: Implement `src/calc/time.ts`**

```ts
// All calendar logic in Off-peak uses Swedish time, whatever the browser's zone.
const TZ = 'Europe/Stockholm'

const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const hourFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  hour: '2-digit',
  hourCycle: 'h23',
})

/** "YYYY-MM-DD" for the Stockholm calendar day containing `d`. */
export const stockholmDateKey = (d: Date): string => dateFormat.format(d)

/** Hour of day (0–23) in Stockholm for `d`. */
export const stockholmHour = (d: Date): number => Number(hourFormat.format(d))
```

Run: `yarn test src/calc/time.test.ts` → Expected: `2 passed`.

- [ ] **Step 3: Write `src/calc/types.ts`**

```ts
export interface ConsumptionNode {
  from: string
  to?: string
  unitCost: number | null
  consumption: number | null
}

export interface PriceNode {
  startsAt: string
  total: number
}

export interface ProfileNode {
  time: string
  value: number
}

export interface Day {
  startTime: Date
  endTime: Date
  /** Total consumption in kWh */
  consumption: number
  /** SEK per kWh actually paid */
  actualKwhPrice: number
  /** SEK paid with hourly metering */
  totalCost: number
  /** SEK that would have been paid on a profile (monthly-average) contract */
  potentialCost: number
  pricePeak: number
  priceTrough: number
}

export interface Aggregation {
  days: Day[]
  totalConsumption: number
  weightedAverage: number
}
```

- [ ] **Step 4: Write the failing golden test** (`src/calc/dataprep.test.ts`)

The golden comparison is an exact text match against the file the old code wrote. **Never run the calc tests with `-u`** except where Task 5 says so: that would overwrite the reference.

```ts
import { expect, test } from 'vitest'
import { aggregateDays, totalProfiledCost, weightedPeriodPrice } from './dataprep'
import { octoberFixture } from './fixtures/october2026'

test('aggregateDays matches the golden result of the old app', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = aggregateDays(consumption, price, profile)
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot('./__golden__/aggregate-oct2026.json')
})

test('totalProfiledCost spreads consumption by the profile', () => {
  // 10 kWh spread 25% / 75% at 1 kr and 3 kr = 2.5 + 22.5
  expect(totalProfiledCost([4, 6], [1, 3], [1, 3])).toBeCloseTo(25)
})

test('weightedPeriodPrice weights prices by profile', () => {
  expect(weightedPeriodPrice([1, 3], [1, 3])).toBeCloseTo(2.5)
})
```

Run: `yarn test src/calc/dataprep.test.ts` → Expected: FAIL, cannot resolve `./dataprep`.

- [ ] **Step 5: Implement `src/calc/dataprep.ts`**

This is the old `src/lib/dataprep.ts` (recover it with `git show master:src/lib/dataprep.ts`) with only these changes: imports from `./types` and `./time`; `moment(hour.time).format('YYYY-MM-DD')` → `stockholmDateKey(hour.time)`; non-null assertions where strict mode needs them; and **the `time.getMinutes() !== 0` profile filter removed**, because the server now aligns all series to one step (the fixture has whole hours only, so the golden result is unaffected). Full file:

```ts
import { stockholmDateKey } from './time'
import type { Aggregation, ConsumptionNode, Day, PriceNode, ProfileNode } from './types'

interface Slot {
  time: Date
  consumption?: ConsumptionNode
  price?: PriceNode
  profile?: ProfileNode
}

/**
 * Sorts the three datasets into time slots, groups the slots into Stockholm
 * calendar days and computes per-day costs. Days with any missing value are skipped.
 */
export function aggregateDays(
  consumption: ConsumptionNode[],
  price: PriceNode[],
  profile: ProfileNode[]
): Aggregation {
  const index: { [key: string]: Slot } = {}
  const slot = (time: Date): Slot => {
    const key = time.toISOString()
    if (!index[key]) index[key] = { time }
    return index[key]
  }

  for (const p of price) slot(new Date(p.startsAt)).price = p
  for (const c of consumption) slot(new Date(c.from)).consumption = c
  for (const p of profile) slot(new Date(p.time)).profile = p

  // Slots with all three values. Some grid operators publish late, so a zero
  // profile value marks the slot as not usable for the weighted period price.
  const cleanSlots = Object.values(index)
    .filter((s) => s.price !== undefined && s.profile !== undefined && s.consumption !== undefined)
    .map((s) => ({ ...s, completeDsoData: s.profile!.value > 0 }))

  const groups: { [key: string]: Slot[] } = {}
  for (const key in index) {
    const s = index[key]
    const day = stockholmDateKey(s.time)
    if (!groups[day]) groups[day] = []
    groups[day].push(s)
  }

  const days: Day[] = []
  for (const key in groups) {
    const slots = groups[key]
    if (slots.length === 0) continue

    const consumptions = slots.map((s) => s.consumption)
    const prices = slots.map((s) => s.price)
    const profiles = slots.map((s) => s.profile)

    let valid = true
    for (let i = 0; i < consumptions.length; i++) {
      if (!consumptions[i] || !prices[i] || !profiles[i]) {
        valid = false
        break
      }
    }
    if (!valid) continue

    const used = consumptions.map((v) => (v && v.consumption != null ? v.consumption : 0))
    const priceValues = prices.map((v) => (v ? v.total : 0))
    const profileValues = profiles.map((v) => (v ? v.value : 0))

    const totalConsumption = used.reduce((prev, curr) => prev + curr)
    const totalCost = consumptions
      .map((v) => (v && v.unitCost != null ? v.unitCost : 0))
      .reduce((prev, curr) => prev + curr)
    const potentialCost = totalProfiledCost(used, priceValues, profileValues)

    let pricePeak = 0
    let priceTrough = 999
    for (const p of priceValues) {
      if (p > pricePeak) pricePeak = p
      if (p < priceTrough) priceTrough = p
    }

    days.push({
      startTime: slots[0].time,
      endTime: slots[slots.length - 1].time,
      consumption: totalConsumption,
      actualKwhPrice: totalCost / totalConsumption,
      potentialCost,
      totalCost,
      pricePeak,
      priceTrough,
    })
  }

  const usable = cleanSlots.filter((s) => s.completeDsoData)
  return {
    days,
    weightedAverage: weightedPeriodPrice(
      usable.map((s) => s.price!.total),
      usable.map((s) => s.profile!.value)
    ),
    totalConsumption: sum(days.map((d) => d.consumption)),
  }
}

/**
 * What a customer without hourly metering pays for `consumption`: the total is
 * spread over the slots following the area profile, then priced slot by slot.
 */
export function totalProfiledCost(consumption: number[], prices: number[], profile: number[]): number {
  const totalConsumed = consumption.reduce((prev, value) => prev + value)
  const totalProfile = profile.reduce((prev, curr) => prev + curr)
  const share = profile.map((value) => value / totalProfile)

  let paid = 0
  for (let i = 0; i < prices.length; i++) {
    paid += totalConsumed * share[i] * prices[i]
  }
  return paid
}

/** Average price over a period, weighted by the area profile. */
export function weightedPeriodPrice(prices: number[], profile: number[]): number {
  const totalProfile = sum(profile)
  const share = profile.map((value) => value / totalProfile)
  return prices.reduce((acc, price, i) => acc + price * share[i], 0)
}

function sum(series: number[]): number {
  return series.reduce((prev, curr) => prev + curr, 0)
}
```

- [ ] **Step 6: Run the golden test**

Run: `yarn test src/calc/dataprep.test.ts`
Expected: `3 passed`. If the golden test fails, **do not edit the golden file**: find the porting difference (most likely the day key or iteration order) and fix the code.

- [ ] **Step 7: Write the failing histogram golden test** (`src/calc/histogram.test.ts`)

```ts
import { expect, test } from 'vitest'
import { consumptionShares, meanPrice, profileShares } from './histogram'
import { octoberFixture } from './fixtures/october2026'

test('histogram series match the golden result of the old app', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = {
    consumption: consumptionShares(consumption),
    profile: profileShares(profile),
    meanPrice: meanPrice(price),
  }
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot('./__golden__/histogram-oct2026.json')
})
```

Run: `yarn test src/calc/histogram.test.ts` → Expected: FAIL, cannot resolve `./histogram`.

- [ ] **Step 8: Implement `src/calc/histogram.ts`** (old `Histogram.lib.ts`, Chart.js wrapper removed, moment → `stockholmHour`)

```ts
import { stockholmHour } from './time'
import type { ConsumptionNode, PriceNode, ProfileNode } from './types'

const emptyDay = () => Array.from({ length: 24 }, () => 0)

/** Share of total consumption per hour of day, in percent (24 values). */
export function consumptionShares(consumption: ConsumptionNode[]): number[] {
  const absolutes = emptyDay()
  let total = 0
  for (const c of consumption) {
    const consumed = c.consumption != null ? c.consumption : 0
    absolutes[stockholmHour(new Date(c.from))] += consumed
    total += consumed
  }
  return absolutes.map((v) => (v / total) * 100)
}

/** Share of the area profile per hour of day, in percent (24 values). */
export function profileShares(profile: ProfileNode[]): number[] {
  const absolutes = emptyDay()
  let total = 0
  for (const p of profile) {
    absolutes[stockholmHour(new Date(p.time))] += p.value
    total += p.value
  }
  return absolutes.map((v) => (v / total) * 100)
}

/**
 * Mean price per hour of day.
 * NOTE: carries the old app's bug (the first price of each hour is skipped);
 * fixed deliberately in Task 5 so the golden comparison stays meaningful.
 */
export function meanPrice(price: PriceNode[]): number[] {
  const hours: { [key: number]: number[] } = {}
  price.forEach((node) => {
    const h = stockholmHour(new Date(node.startsAt))
    if (!hours[h]) {
      hours[h] = []
    } else {
      hours[h].push(node.total)
    }
  })
  return Object.values(hours).map((values) => values.reduce((a, b) => a + b, 0) / values.length)
}
```

- [ ] **Step 9: Run all calc tests in both time zones**

Run: `yarn test src/calc && yarn test:utc`
Expected: all pass in both runs. The UTC run proves the code no longer depends on the machine's time zone.

- [ ] **Step 10: Commit**

```bash
git add src/calc
git commit -m "feat(calc): port calculations without moment, locked by golden tests"
```

### Task 5: Fix the mean-price-per-hour bug

The old `meanPrice` skips the first price seen for every hour of day and returns its values in object-key order. This changes only the "mean price" line in the hour-of-day chart, not the verdict.

**Files:**
- Modify: `src/calc/histogram.ts`, `src/calc/histogram.test.ts`, `src/calc/__golden__/histogram-oct2026.json`, `docs/decisions.md`

**Interfaces:**
- Produces: `meanPricePerHour(price: PriceNode[]): (number | null)[]`, always 24 entries indexed by hour, `null` where an hour has no prices. `meanPrice` is removed.

- [ ] **Step 1: Write the failing test** (append to `src/calc/histogram.test.ts`)

```ts
import { meanPricePerHour } from './histogram'

test('meanPricePerHour averages every price, indexed by hour', () => {
  const price = [
    { startsAt: '2026-11-02T23:00:00Z', total: 1 }, // 00:00 Stockholm (UTC+1)
    { startsAt: '2026-11-03T23:00:00Z', total: 3 }, // 00:00 next day
    { startsAt: '2026-11-03T00:00:00Z', total: 5 }, // 01:00
  ]
  const result = meanPricePerHour(price)
  expect(result).toHaveLength(24)
  expect(result[0]).toBe(2)
  expect(result[1]).toBe(5)
  expect(result[2]).toBeNull()
})
```

Run: `yarn test src/calc/histogram.test.ts` → Expected: FAIL, `meanPricePerHour` is not exported.

- [ ] **Step 2: Replace `meanPrice` in `src/calc/histogram.ts`**

```ts
/** Mean price per hour of day (24 entries, null where an hour has no prices). */
export function meanPricePerHour(price: PriceNode[]): (number | null)[] {
  const sums = emptyDay()
  const counts = emptyDay()
  for (const node of price) {
    const h = stockholmHour(new Date(node.startsAt))
    sums[h] += node.total
    counts[h] += 1
  }
  return sums.map((s, h) => (counts[h] === 0 ? null : s / counts[h]))
}
```

Update the golden test in the same file: import `meanPricePerHour` instead of `meanPrice` and use `meanPrice: meanPricePerHour(price)`.

- [ ] **Step 3: Regenerate only the histogram golden file and review the diff**

Run: `yarn test src/calc/histogram.test.ts -u && git diff --stat src/calc/__golden__/`
Expected: only `histogram-oct2026.json` changes, and only its `meanPrice` array. Check with `git diff src/calc/__golden__/histogram-oct2026.json | grep '^[-+]' | head`. **If `consumption` or `profile` values changed, stop: that's a regression.** `aggregate-oct2026.json` must be unchanged.

- [ ] **Step 4: Run all calc tests**

Run: `yarn test src/calc && yarn test:utc` → Expected: all pass.

- [ ] **Step 5: Record and commit**

Append to `docs/decisions.md`:

```markdown
## 2026-12-04 — Fixed mean price per hour

The old app skipped the first price of each hour of day when computing the "mean price"
line in the hour-of-day chart. Fixed; the golden file for that line was regenerated.
The verdict and all other numbers are unchanged (their golden file did not change).
```

```bash
git add src/calc docs/decisions.md
git commit -m "fix(calc): mean price per hour no longer skips the first value"
```

### Task 6: Verdict, API adapter and summary

**Files:**
- Create: `src/api/types.ts`, `src/calc/adapt.ts`, `src/calc/verdict.ts`, `src/calc/verdict.test.ts`, `src/calc/summary.ts`, `src/calc/summary.test.ts`, `src/test/apiFixture.ts`

**Interfaces:**
- Consumes: `aggregateDays`, `consumptionShares`, `profileShares`, `meanPricePerHour`, `octoberFixture`.
- Produces:
  - `api/types.ts`: `Resolution = 'PT15M' | 'PT1H'`, `ApiHome { id; address; priceArea; gridArea }`, `ApiStatus { tokenConfigured: boolean; tokenValid: boolean | null; version: string }`, `ApiConsumption { start: string; kwh: number | null; cost: number | null }`, `ApiPrice { start: string; total: number }`, `ApiProfile { start: string; value: number }`, `ApiPeriodInfo { from: string; to: string; label: string; partial: boolean; expectedDays: number }`, `ApiPeriod { period: ApiPeriodInfo; resolution: Resolution; consumption: ApiConsumption[]; prices: ApiPrice[]; profile: ApiProfile[]; profileAvailable: boolean; gaps: string[] }`, `ApiErrorCode`, class `ApiError`.
  - `adapt.ts`: `toNodes(p: ApiPeriod): { consumption: ConsumptionNode[]; price: PriceNode[]; profile: ProfileNode[] }`.
  - `verdict.ts`: `Verdict`, `computeVerdict(agg: Aggregation, profileAvailable: boolean): Verdict`.
  - `summary.ts`: `Summary`, `summarize(p: ApiPeriod): Summary`.
  - `test/apiFixture.ts`: `octoberApiPeriod(overrides?: Partial<ApiPeriod>): ApiPeriod`.

- [ ] **Step 1: Write `src/api/types.ts`**

```ts
export type Resolution = 'PT15M' | 'PT1H'

export interface ApiHome {
  id: string
  address: string
  priceArea: string
  gridArea: string
}

export interface ApiStatus {
  tokenConfigured: boolean
  tokenValid: boolean | null
  version: string
}

export interface ApiConsumption {
  start: string
  kwh: number | null
  cost: number | null
}

export interface ApiPrice {
  start: string
  total: number
}

export interface ApiProfile {
  start: string
  value: number
}

export interface ApiPeriodInfo {
  from: string
  to: string
  label: string
  partial: boolean
  expectedDays: number
}

export interface ApiPeriod {
  period: ApiPeriodInfo
  resolution: Resolution
  consumption: ApiConsumption[]
  prices: ApiPrice[]
  profile: ApiProfile[]
  profileAvailable: boolean
  gaps: string[]
}

export type ApiErrorCode =
  | 'token_missing'
  | 'token_rejected'
  | 'rate_limited'
  | 'tibber_unreachable'
  | 'server_unreachable'
  | 'bad_request'
  | 'unknown'

export class ApiError extends Error {
  readonly code: ApiErrorCode
  constructor(code: ApiErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'ApiError'
    this.code = code
  }
}
```

- [ ] **Step 2: Write `src/calc/adapt.ts`**

```ts
import type { ApiPeriod } from '../api/types'
import type { ConsumptionNode, PriceNode, ProfileNode } from './types'

/** Maps the server's response to the node shapes the calculation code uses. */
export function toNodes(p: ApiPeriod): {
  consumption: ConsumptionNode[]
  price: PriceNode[]
  profile: ProfileNode[]
} {
  return {
    consumption: p.consumption.map((c) => ({ from: c.start, consumption: c.kwh, unitCost: c.cost })),
    price: p.prices.map((x) => ({ startsAt: x.start, total: x.total })),
    profile: p.profile.map((x) => ({ time: x.start, value: x.value })),
  }
}
```

- [ ] **Step 3: Write `src/test/apiFixture.ts`**

```ts
import type { ApiPeriod } from '../api/types'
import { octoberFixture } from '../calc/fixtures/october2026'

/** October 2026 fixture in the server's response shape. */
export function octoberApiPeriod(overrides: Partial<ApiPeriod> = {}): ApiPeriod {
  const f = octoberFixture()
  return {
    period: {
      from: '2026-09-30T22:00:00Z',
      to: '2026-10-31T23:00:00Z',
      label: '2026-10',
      partial: false,
      expectedDays: 31,
    },
    resolution: 'PT1H',
    consumption: f.consumption.map((c) => ({ start: c.from, kwh: c.consumption, cost: c.unitCost })),
    prices: f.price.map((p) => ({ start: p.startsAt, total: p.total })),
    profile: f.profile.map((p) => ({ start: p.time, value: p.value })),
    profileAvailable: true,
    gaps: ['2026-10-12'],
    ...overrides,
  }
}
```

- [ ] **Step 4: Write the failing verdict tests** (`src/calc/verdict.test.ts`)

```ts
import { expect, test } from 'vitest'
import { computeVerdict } from './verdict'
import type { Aggregation, Day } from './types'

const day = (consumption: number, totalCost: number): Day => ({
  startTime: new Date('2026-11-01T00:00:00Z'),
  endTime: new Date('2026-11-01T23:00:00Z'),
  consumption,
  totalCost,
  actualKwhPrice: totalCost / consumption,
  potentialCost: 0,
  pricePeak: 0,
  priceTrough: 0,
})

const agg = (days: Day[], weightedAverage: number): Aggregation => ({
  days,
  weightedAverage,
  totalConsumption: days.reduce((s, d) => s + d.consumption, 0),
})

test('saved: hourly cost below monthly-average cost', () => {
  const v = computeVerdict(agg([day(100, 80), day(100, 100)], 1.0), true)
  expect(v.kind).toBe('saved')
  expect(v.totalCost).toBe(180)
  expect(v.potentialCost).toBe(200)
  expect(v.difference).toBe(20)
  expect(v.percent).toBeCloseTo(10)
  expect(v.consumption).toBe(200)
  expect(v.avgPrice).toBeCloseTo(0.9)
  expect(v.areaAvgPrice).toBe(1.0)
})

test('cost-more: hourly cost above monthly-average cost', () => {
  const v = computeVerdict(agg([day(100, 130)], 1.0), true)
  expect(v.kind).toBe('cost-more')
  expect(v.difference).toBe(-30)
  expect(v.percent).toBeCloseTo(-30)
})

test('unavailable when the area profile is missing', () => {
  const v = computeVerdict(agg([day(100, 80)], 1.0), false)
  expect(v.kind).toBe('unavailable')
  expect(v.potentialCost).toBeNull()
  expect(v.totalCost).toBe(80)
})

test('unavailable when the weighted average is not a usable number', () => {
  expect(computeVerdict(agg([day(100, 80)], NaN), true).kind).toBe('unavailable')
  expect(computeVerdict(agg([day(100, 80)], 0), true).kind).toBe('unavailable')
})

test('empty when there are no complete days', () => {
  const v = computeVerdict(agg([], 1.0), true)
  expect(v.kind).toBe('empty')
  expect(v.avgPrice).toBeNull()
})
```

Run: `yarn test src/calc/verdict.test.ts` → Expected: FAIL, cannot resolve `./verdict`.

- [ ] **Step 5: Implement `src/calc/verdict.ts`** (same maths as the old `DataBoxes.tsx`: potential cost = consumption × weighted average)

```ts
import type { Aggregation } from './types'

export type VerdictKind = 'saved' | 'cost-more' | 'unavailable' | 'empty'

export interface Verdict {
  kind: VerdictKind
  /** kWh over complete days */
  consumption: number
  /** SEK paid with hourly metering */
  totalCost: number
  /** SEK on a monthly-average contract, null when it can't be computed honestly */
  potentialCost: number | null
  /** potentialCost − totalCost (positive = saved), null when unavailable */
  difference: number | null
  /** difference as % of potentialCost, null when unavailable */
  percent: number | null
  /** SEK/kWh you paid, null without consumption */
  avgPrice: number | null
  /** profile-weighted SEK/kWh for the area, null when unavailable */
  areaAvgPrice: number | null
}

export function computeVerdict(agg: Aggregation, profileAvailable: boolean): Verdict {
  const consumption = agg.days.reduce((s, d) => s + d.consumption, 0)
  const totalCost = agg.days.reduce((s, d) => s + d.totalCost, 0)
  const avgPrice = consumption > 0 ? totalCost / consumption : null
  const base = { consumption, totalCost, avgPrice }

  if (agg.days.length === 0 || consumption <= 0) {
    return { ...base, kind: 'empty', potentialCost: null, difference: null, percent: null, areaAvgPrice: null }
  }

  const w = agg.weightedAverage
  if (!profileAvailable || !Number.isFinite(w) || w <= 0) {
    return { ...base, kind: 'unavailable', potentialCost: null, difference: null, percent: null, areaAvgPrice: null }
  }

  const potentialCost = consumption * w
  const difference = potentialCost - totalCost
  return {
    ...base,
    kind: difference >= 0 ? 'saved' : 'cost-more',
    potentialCost,
    difference,
    percent: (difference / potentialCost) * 100,
    areaAvgPrice: w,
  }
}
```

Run: `yarn test src/calc/verdict.test.ts` → Expected: `5 passed`.

- [ ] **Step 6: Write the failing summary test** (`src/calc/summary.test.ts`)

```ts
import { expect, test } from 'vitest'
import { summarize } from './summary'
import { octoberApiPeriod } from '../test/apiFixture'
import golden from './__golden__/aggregate-oct2026.json'

test('summarize reproduces the golden aggregation from the API shape', () => {
  const s = summarize(octoberApiPeriod())
  expect(JSON.parse(JSON.stringify(s.aggregation))).toEqual(golden)
  expect(['saved', 'cost-more']).toContain(s.verdict.kind)
  expect(s.hourly.consumption).toHaveLength(24)
  expect(s.hourly.profile).toHaveLength(24)
  expect(s.hourly.meanPrice).toHaveLength(24)
  expect(s.daysCovered).toBe(s.aggregation.days.length)
  expect(s.expectedDays).toBe(31)
})

test('summarize marks the verdict unavailable without profile data', () => {
  const s = summarize(octoberApiPeriod({ profile: [], profileAvailable: false }))
  expect(s.verdict.kind).toBe('unavailable')
})
```

Run: `yarn test src/calc/summary.test.ts` → Expected: FAIL, cannot resolve `./summary`.

- [ ] **Step 7: Implement `src/calc/summary.ts`**

Note: without profile data, `aggregateDays` skips every day (it needs all three series). So the summary computes the user's own numbers from consumption alone in that case, which keeps the spec's "own numbers still shown" promise.

```ts
import type { ApiPeriod } from '../api/types'
import { toNodes } from './adapt'
import { aggregateDays } from './dataprep'
import { consumptionShares, meanPricePerHour, profileShares } from './histogram'
import { computeVerdict, type Verdict } from './verdict'
import type { Aggregation } from './types'
import { stockholmDateKey } from './time'

export interface Summary {
  aggregation: Aggregation
  verdict: Verdict
  hourly: {
    consumption: number[]
    profile: number[]
    meanPrice: (number | null)[]
  }
  daysCovered: number
  expectedDays: number
}

export function summarize(p: ApiPeriod): Summary {
  const nodes = toNodes(p)
  const aggregation = aggregateDays(nodes.consumption, nodes.price, nodes.profile)

  let verdict = computeVerdict(aggregation, p.profileAvailable)
  let daysCovered = aggregation.days.length

  if (!p.profileAvailable) {
    // Own numbers without the area comparison.
    const used = nodes.consumption.filter((c) => c.consumption != null)
    const consumption = used.reduce((s, c) => s + (c.consumption ?? 0), 0)
    const totalCost = used.reduce((s, c) => s + (c.unitCost ?? 0), 0)
    daysCovered = new Set(used.map((c) => stockholmDateKey(new Date(c.from)))).size
    verdict = {
      ...verdict,
      kind: consumption > 0 ? 'unavailable' : 'empty',
      consumption,
      totalCost,
      avgPrice: consumption > 0 ? totalCost / consumption : null,
    }
  }

  return {
    aggregation,
    verdict,
    hourly: {
      consumption: consumptionShares(nodes.consumption),
      profile: profileShares(nodes.profile),
      meanPrice: meanPricePerHour(nodes.price),
    },
    daysCovered,
    expectedDays: p.period.expectedDays,
  }
}
```

- [ ] **Step 8: Run all frontend tests and the type check**

Run: `yarn test && yarn test:utc && yarn tsc -p .`
Expected: all pass, no type errors.

- [ ] **Step 9: Commit**

```bash
git add src/api src/calc src/test
git commit -m "feat(calc): verdict, API adapter and period summary"
```

### Checkpoint A

- [ ] Run `yarn test && yarn test:utc && yarn build`; all green.
- [ ] Invoke the `requesting-code-review` skill on commits since `323dfd2`. Fix findings and re-run tests.
- [ ] Report to the user: done / tested how / open issues / next (Phase 2, server). Update the **Status** block in this plan and commit.

---

# Phase 2: Server

### Task 7: Server skeleton, config and Docker-based Go commands

**Files:**
- Delete: `server/main.go` (rewritten), `server/cache.go`, `server/httputils.go`, `server/types.go`, `server/client.example.env`, `server/go.sum`
- Replace: `server/go.mod`, `server/Makefile`
- Create: `server/internal/config/config.go`, `server/internal/config/config_test.go`, `server/main.go`, `server/internal/api/router.go`, `server/internal/api/router_test.go`

**Interfaces:**
- Produces:
  - `config.Config { TibberToken string; Port string; LogLevel logrus.Level; TibberEndpoint string; EsettEndpoint string }`, `config.Load(getenv func(string) string) (Config, error)`.
  - `api.Deps { …; Log logrus.FieldLogger; StaticDir string; Version string }` (more fields in Task 13), `api.NewRouter(d Deps) http.Handler` with `/healthz`, `/api/*` 404 JSON and static fallback to `index.html`.
  - `make -C server test | vet | tidy | build`.

- [ ] **Step 1: Remove the old server**

```bash
git rm -q server/main.go server/cache.go server/httputils.go server/types.go server/client.example.env server/go.sum
```

- [ ] **Step 2: Write `server/go.mod`**

```
module github.com/calzonswe/off-peak/server

go 1.25
```

- [ ] **Step 3: Write `server/Makefile`** (Go runs in Docker as your own user, so files aren't owned by root)

```make
GO_IMAGE ?= golang:1.25-alpine
DOCKER_GO = docker run --rm \
	-u $(shell id -u):$(shell id -g) \
	-e HOME=/tmp -e GOCACHE=/src/.gocache/build -e GOMODCACHE=/src/.gocache/mod \
	-v $(CURDIR):/src -w /src $(GO_IMAGE)

.PHONY: test vet tidy build
test:
	$(DOCKER_GO) go test ./...
vet:
	$(DOCKER_GO) go vet ./...
tidy:
	$(DOCKER_GO) go mod tidy
build:
	$(DOCKER_GO) go build -o bin/offpeak .
```

- [ ] **Step 4: Write the failing config test** (`server/internal/config/config_test.go`)

```go
package config

import (
	"testing"

	"github.com/sirupsen/logrus"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestDefaults(t *testing.T) {
	c, err := Load(env(map[string]string{}))
	if err != nil {
		t.Fatal(err)
	}
	if c.Port != "8080" || c.LogLevel != logrus.InfoLevel || c.TibberToken != "" {
		t.Fatalf("unexpected defaults: %+v", c)
	}
	if c.TibberEndpoint != "https://api.tibber.com/v1-beta/gql" || c.EsettEndpoint != "https://api.opendata.esett.com" {
		t.Fatalf("unexpected endpoints: %+v", c)
	}
}

func TestReadsAndTrimsValues(t *testing.T) {
	c, err := Load(env(map[string]string{"TIBBER_TOKEN": "  abc \n", "PORT": "9000", "LOG_LEVEL": "debug"}))
	if err != nil {
		t.Fatal(err)
	}
	if c.TibberToken != "abc" || c.Port != "9000" || c.LogLevel != logrus.DebugLevel {
		t.Fatalf("unexpected config: %+v", c)
	}
}

func TestRejectsBadLogLevel(t *testing.T) {
	if _, err := Load(env(map[string]string{"LOG_LEVEL": "loud"})); err == nil {
		t.Fatal("expected an error for LOG_LEVEL=loud")
	}
}

func TestRejectsBadPort(t *testing.T) {
	if _, err := Load(env(map[string]string{"PORT": "eighty"})); err == nil {
		t.Fatal("expected an error for PORT=eighty")
	}
}
```

Run: `make -C server test` → Expected: FAIL, `undefined: Load` (or a missing logrus module; continue to Step 5).

- [ ] **Step 5: Implement `server/internal/config/config.go`**

```go
// Package config reads Off-peak's settings from environment variables.
package config

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/sirupsen/logrus"
)

const (
	defaultTibberEndpoint = "https://api.tibber.com/v1-beta/gql"
	defaultEsettEndpoint  = "https://api.opendata.esett.com"
)

// Config holds all runtime settings. TibberToken may be empty: the server
// still starts so the setup screen and health check work.
type Config struct {
	TibberToken    string
	Port           string
	LogLevel       logrus.Level
	TibberEndpoint string
	EsettEndpoint  string
}

// Load reads the configuration using getenv (normally os.Getenv).
func Load(getenv func(string) string) (Config, error) {
	get := func(key, def string) string {
		if v := strings.TrimSpace(getenv(key)); v != "" {
			return v
		}
		return def
	}

	c := Config{
		TibberToken:    strings.TrimSpace(getenv("TIBBER_TOKEN")),
		Port:           get("PORT", "8080"),
		TibberEndpoint: get("TIBBER_ENDPOINT", defaultTibberEndpoint),
		EsettEndpoint:  get("ESETT_ENDPOINT", defaultEsettEndpoint),
	}

	if p, err := strconv.Atoi(c.Port); err != nil || p < 1 || p > 65535 {
		return Config{}, fmt.Errorf("PORT must be a number between 1 and 65535, got %q", c.Port)
	}

	level, err := logrus.ParseLevel(get("LOG_LEVEL", "info"))
	if err != nil {
		return Config{}, fmt.Errorf("LOG_LEVEL must be debug, info, warn or error: %w", err)
	}
	c.LogLevel = level
	return c, nil
}
```

Run: `make -C server tidy && make -C server test`
Expected: `go mod tidy` adds logrus; `ok  github.com/calzonswe/off-peak/server/internal/config`.

- [ ] **Step 6: Write the failing router test** (`server/internal/api/router_test.go`)

```go
package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/sirupsen/logrus"
	"github.com/sirupsen/logrus/hooks/test"
)

func newTestLogger() (*logrus.Logger, *test.Hook) {
	log, hook := test.NewNullLogger()
	return log, hook
}

func get(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

func TestHealthz(t *testing.T) {
	log, _ := newTestLogger()
	rec := get(t, NewRouter(Deps{Log: log}), "/healthz")
	if rec.Code != 200 || rec.Body.String() != "OK" {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
}

func TestUnknownAPIPathIsJSON404(t *testing.T) {
	log, _ := newTestLogger()
	rec := get(t, NewRouter(Deps{Log: log}), "/api/nope")
	if rec.Code != 404 || !strings.Contains(rec.Body.String(), `"error":"not_found"`) {
		t.Fatalf("got %d %q", rec.Code, rec.Body.String())
	}
}

func TestStaticFilesAndIndexFallback(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "index.html"), []byte("<h1>app</h1>"), 0o644)
	os.MkdirAll(filepath.Join(dir, "assets"), 0o755)
	os.WriteFile(filepath.Join(dir, "assets", "a.js"), []byte("js"), 0o644)
	log, _ := newTestLogger()
	r := NewRouter(Deps{Log: log, StaticDir: dir})

	if body := get(t, r, "/assets/a.js").Body.String(); body != "js" {
		t.Fatalf("asset: %q", body)
	}
	if body := get(t, r, "/some/client/route").Body.String(); body != "<h1>app</h1>" {
		t.Fatalf("fallback: %q", body)
	}
	rec := get(t, r, "/../../etc/passwd")
	b, _ := io.ReadAll(rec.Body)
	if string(b) != "<h1>app</h1>" {
		t.Fatalf("path traversal not contained: %q", b)
	}
}
```

Run: `make -C server test` → Expected: FAIL, `undefined: NewRouter`.

- [ ] **Step 7: Implement `server/internal/api/router.go`** (no gin-contrib/static: one small, testable fallback instead)

```go
// Package api exposes Off-peak's HTTP endpoints.
package api

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/sirupsen/logrus"
)

// Deps are everything the handlers need. Fields are added in Task 13.
type Deps struct {
	Log       logrus.FieldLogger
	StaticDir string
	Version   string
}

type apiError struct {
	Error   string `json:"error"`
	Message string `json:"message,omitempty"`
}

// NewRouter builds the HTTP handler.
func NewRouter(d Deps) http.Handler {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())

	r.GET("/healthz", func(c *gin.Context) { c.String(http.StatusOK, "OK") })
	r.NoRoute(func(c *gin.Context) { serveStatic(c, d.StaticDir) })
	return r
}

// serveStatic serves files from the built web page and falls back to
// index.html so client-side URLs survive a reload.
func serveStatic(c *gin.Context, dir string) {
	if strings.HasPrefix(c.Request.URL.Path, "/api/") || dir == "" {
		c.JSON(http.StatusNotFound, apiError{Error: "not_found"})
		return
	}
	// Clean against "/" so ".." can never leave dir.
	rel := filepath.Clean("/" + c.Request.URL.Path)
	path := filepath.Join(dir, rel)
	if info, err := os.Stat(path); err == nil && !info.IsDir() {
		c.File(path)
		return
	}
	c.File(filepath.Join(dir, "index.html"))
}
```

Run: `make -C server tidy && make -C server test`
Expected: `ok` for `internal/api` and `internal/config`.

- [ ] **Step 8: Write `server/main.go`** (completed in Task 13)

```go
// Command off-peak serves the Off-peak web app and its API.
package main

import (
	"context"
	"errors"
	"flag"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/calzonswe/off-peak/server/internal/api"
	"github.com/calzonswe/off-peak/server/internal/config"
	"github.com/sirupsen/logrus"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	static := flag.String("static", "", "folder containing the built web page")
	flag.Parse()

	log := logrus.New()
	log.SetOutput(os.Stdout)
	log.SetFormatter(&logrus.TextFormatter{FullTimestamp: true})

	cfg, err := config.Load(os.Getenv)
	if err != nil {
		log.WithError(err).Fatal("invalid configuration")
	}
	log.SetLevel(cfg.LogLevel)

	if cfg.TibberToken == "" {
		log.Error(`tibber token not set – see README "Setup"`)
	}

	handler := api.NewRouter(api.Deps{Log: log, StaticDir: *static, Version: version})

	srv := &http.Server{Addr: ":" + cfg.Port, Handler: handler, ReadHeaderTimeout: 10 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Infof("off-peak started, version %s, listening on :%s", version, cfg.Port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.WithError(err).Fatal("server stopped unexpectedly")
		}
	}()

	<-ctx.Done()
	log.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.WithError(err).Error("shutdown did not finish cleanly")
	}
}
```

- [ ] **Step 9: Build and vet**

Run: `make -C server tidy && make -C server vet && make -C server build && ls -la server/bin/offpeak`
Expected: no vet output, the binary exists.

- [ ] **Step 10: Commit**

Add `server/bin` is already ignored. Append to `docs/decisions.md`:

```markdown
## 2026-12-04 — Server simplifications

- Removed the HSTS/HTTPS-redirect middleware: on a home server, TLS belongs to the reverse proxy.
- Replaced gin-contrib/static with a 15-line static handler (one dependency fewer, tested against path traversal).
- Graceful shutdown on SIGTERM so `docker compose stop` finishes in-flight requests.
```

```bash
git add server docs/decisions.md
git commit -m "feat(server): new skeleton with config, health check and static serving"
```

### Task 8: Periods in Stockholm time

**Files:**
- Create: `server/internal/period/period.go`, `server/internal/period/period_test.go`

**Interfaces:**
- Produces: `period.Stockholm *time.Location`; `period.Period { From, To time.Time; Label string; Partial bool }`; `period.Month(ym string, now time.Time) (Period, error)`; `period.Last32(now time.Time) Period`; `(Period) Hours() int`; `(Period) CompleteDays(now time.Time) []string`; errors `ErrBadMonth`, `ErrFutureMonth`.

- [ ] **Step 1: Write the failing tests** (`server/internal/period/period_test.go`)

```go
package period

import (
	"errors"
	"reflect"
	"testing"
	"time"
)

var now = time.Date(2026, 12, 4, 15, 30, 0, 0, Stockholm)

func TestMonthBoundariesInStockholm(t *testing.T) {
	p, err := Month("2026-11", now)
	if err != nil {
		t.Fatal(err)
	}
	if !p.From.Equal(time.Date(2026, 10, 31, 23, 0, 0, 0, time.UTC)) {
		t.Fatalf("from = %s", p.From.UTC())
	}
	if !p.To.Equal(time.Date(2026, 11, 30, 23, 0, 0, 0, time.UTC)) {
		t.Fatalf("to = %s", p.To.UTC())
	}
	if p.Label != "2026-11" || p.Partial || p.Hours() != 720 {
		t.Fatalf("unexpected %+v hours=%d", p, p.Hours())
	}
}

func TestOctoberHas745HoursBecauseOfDST(t *testing.T) {
	p, _ := Month("2026-10", now)
	if p.Hours() != 745 {
		t.Fatalf("hours = %d", p.Hours())
	}
	m, _ := Month("2026-03", now)
	if m.Hours() != 743 {
		t.Fatalf("march hours = %d", m.Hours())
	}
}

func TestCurrentMonthIsPartial(t *testing.T) {
	p, err := Month("2026-12", now)
	if err != nil || !p.Partial {
		t.Fatalf("p=%+v err=%v", p, err)
	}
	want := []string{"2026-12-01", "2026-12-02", "2026-12-03"}
	if got := p.CompleteDays(now); !reflect.DeepEqual(got, want) {
		t.Fatalf("complete days = %v", got)
	}
}

func TestMonthValidation(t *testing.T) {
	for _, bad := range []string{"", "2026-13", "2026-1", "26-11", "2026-11-01", "abcd-ef"} {
		if _, err := Month(bad, now); !errors.Is(err, ErrBadMonth) {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
	if _, err := Month("2027-01", now); !errors.Is(err, ErrFutureMonth) {
		t.Fatalf("future: err = %v", err)
	}
}

func TestLast32(t *testing.T) {
	p := Last32(now)
	if !p.To.Equal(time.Date(2026, 12, 4, 0, 0, 0, 0, Stockholm)) {
		t.Fatalf("to = %s", p.To)
	}
	if !p.From.Equal(time.Date(2026, 11, 2, 0, 0, 0, 0, Stockholm)) {
		t.Fatalf("from = %s", p.From)
	}
	if p.Label != "last32" || !p.Partial || len(p.CompleteDays(now)) != 32 {
		t.Fatalf("unexpected %+v days=%d", p, len(p.CompleteDays(now)))
	}
}

func TestCompleteDaysForPastMonth(t *testing.T) {
	p, _ := Month("2026-10", now)
	days := p.CompleteDays(now)
	if len(days) != 31 || days[0] != "2026-10-01" || days[30] != "2026-10-31" {
		t.Fatalf("days = %v", days)
	}
}
```

Run: `make -C server test` → Expected: FAIL, undefined symbols in `internal/period`.

- [ ] **Step 2: Implement `server/internal/period/period.go`**

```go
// Package period turns "a month" or "the last 32 days" into exact time ranges
// in Swedish time, including daylight saving changes.
package period

import (
	"errors"
	"regexp"
	"time"
	_ "time/tzdata" // embed zone data so the container needs no tzdata package
)

// Stockholm is the time zone all calendar logic uses.
var Stockholm = mustLoad("Europe/Stockholm")

var (
	ErrBadMonth    = errors.New("month must look like 2026-11")
	ErrFutureMonth = errors.New("month is in the future")
)

var monthPattern = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)

// Period is a half-open time range [From, To).
type Period struct {
	From    time.Time
	To      time.Time
	Label   string // "2026-11" or "last32"
	Partial bool   // data may still change (current month, rolling range)
}

// Month returns the calendar month ym ("YYYY-MM") in Stockholm time.
func Month(ym string, now time.Time) (Period, error) {
	if !monthPattern.MatchString(ym) {
		return Period{}, ErrBadMonth
	}
	from, err := time.ParseInLocation("2006-01", ym, Stockholm)
	if err != nil {
		return Period{}, ErrBadMonth
	}
	n := now.In(Stockholm)
	current := time.Date(n.Year(), n.Month(), 1, 0, 0, 0, 0, Stockholm)
	if from.After(current) {
		return Period{}, ErrFutureMonth
	}
	return Period{From: from, To: from.AddDate(0, 1, 0), Label: ym, Partial: from.Equal(current)}, nil
}

// Last32 returns the 32 complete days before today.
func Last32(now time.Time) Period {
	today := startOfDay(now)
	return Period{From: today.AddDate(0, 0, -32), To: today, Label: "last32", Partial: true}
}

// Hours is the number of whole hours in the period.
func (p Period) Hours() int { return int(p.To.Sub(p.From) / time.Hour) }

// CompleteDays lists the dates (YYYY-MM-DD) in the period that are fully in the past.
func (p Period) CompleteDays(now time.Time) []string {
	end := p.To
	if today := startOfDay(now); today.Before(end) {
		end = today
	}
	days := []string{}
	for d := p.From.In(Stockholm); d.Before(end); d = d.AddDate(0, 0, 1) {
		days = append(days, d.Format("2006-01-02"))
	}
	return days
}

func startOfDay(t time.Time) time.Time {
	s := t.In(Stockholm)
	return time.Date(s.Year(), s.Month(), s.Day(), 0, 0, 0, 0, Stockholm)
}

func mustLoad(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		panic("cannot load time zone " + name + ": " + err.Error())
	}
	return loc
}
```

Run: `make -C server test` → Expected: `ok` for `internal/period`.

- [ ] **Step 3: Commit**

```bash
git add server/internal/period
git commit -m "feat(server): month and rolling periods in Stockholm time"
```

### Task 9: Series types, alignment and gap detection

**Files:**
- Create: `server/internal/series/series.go`, `server/internal/series/series_test.go`

**Interfaces:**
- Produces: `series.Consumption { Start time.Time; KWh *float64; Cost *float64 }` (JSON `start`, `kwh`, `cost`); `series.Price { Start; Total float64 }` (`start`, `total`); `series.Profile { Start; Value float64 }` (`start`, `value`); `series.Aligned { Step time.Duration; Consumption []Consumption; Prices []Price; Profile []Profile }`; `series.Align(c []Consumption, cStep time.Duration, p []Price, pStep time.Duration, pr []Profile, prStep time.Duration) (Aligned, error)`; `series.MissingDays(days []string, c []Consumption, loc *time.Location) []string`; `series.ResolutionName(step time.Duration) string` (`"PT15M"`/`"PT1H"`).

- [ ] **Step 1: Write the failing tests** (`server/internal/series/series_test.go`)

```go
package series

import (
	"reflect"
	"testing"
	"time"
)

func f(v float64) *float64 { return &v }

var t0 = time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)

func at(min int) time.Time { return t0.Add(time.Duration(min) * time.Minute) }

func TestAlignSameStepIsUnchanged(t *testing.T) {
	c := []Consumption{{Start: at(0), KWh: f(1), Cost: f(2)}}
	p := []Price{{Start: at(0), Total: 2}}
	pr := []Profile{{Start: at(0), Value: 10}}
	a, err := Align(c, time.Hour, p, time.Hour, pr, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if a.Step != time.Hour || !reflect.DeepEqual(a.Consumption, c) || !reflect.DeepEqual(a.Prices, p) || !reflect.DeepEqual(a.Profile, pr) {
		t.Fatalf("got %+v", a)
	}
}

func TestAlignQuarterConsumptionToHourlyProfile(t *testing.T) {
	c := []Consumption{
		{Start: at(0), KWh: f(1), Cost: f(1)},
		{Start: at(15), KWh: f(3), Cost: f(6)},
		{Start: at(30), KWh: nil, Cost: nil},
		{Start: at(45), KWh: f(0), Cost: f(0)},
	}
	p := []Price{{Start: at(0), Total: 1}, {Start: at(15), Total: 2}, {Start: at(30), Total: 5}, {Start: at(45), Total: 4}}
	pr := []Profile{{Start: at(0), Value: 100}}
	a, err := Align(c, 15*time.Minute, p, 15*time.Minute, pr, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if a.Step != time.Hour || len(a.Consumption) != 1 || len(a.Prices) != 1 {
		t.Fatalf("got %+v", a)
	}
	if *a.Consumption[0].KWh != 4 || *a.Consumption[0].Cost != 7 {
		t.Fatalf("consumption %+v", a.Consumption[0])
	}
	// weighted by consumption: (1*1 + 2*3 + 5*0 + 4*0) / 4 = 1.75
	if a.Prices[0].Total != 1.75 {
		t.Fatalf("price = %v", a.Prices[0].Total)
	}
}

func TestAlignPricesWithoutConsumptionUseEqualWeights(t *testing.T) {
	p := []Price{{Start: at(0), Total: 1}, {Start: at(15), Total: 2}, {Start: at(30), Total: 3}, {Start: at(45), Total: 6}}
	c := []Consumption{{Start: at(0), KWh: f(1), Cost: f(3)}}
	a, err := Align(c, time.Hour, p, 15*time.Minute, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if a.Prices[0].Total != 3 {
		t.Fatalf("price = %v", a.Prices[0].Total)
	}
	if len(a.Profile) != 0 {
		t.Fatalf("profile should stay empty: %+v", a.Profile)
	}
}

func TestAllNilBucketStaysNil(t *testing.T) {
	c := []Consumption{{Start: at(0)}, {Start: at(15)}, {Start: at(30)}, {Start: at(45)}}
	a, _ := Align(c, 15*time.Minute, nil, 0, nil, 0)
	if a.Consumption[0].KWh != nil || a.Consumption[0].Cost != nil {
		t.Fatalf("expected nil, got %+v", a.Consumption[0])
	}
}

func TestAlignRejectsOddSteps(t *testing.T) {
	if _, err := Align([]Consumption{{Start: at(0)}}, 7*time.Minute, nil, 0, nil, 0); err == nil {
		t.Fatal("expected error for 7 minute step")
	}
}

func TestMissingDays(t *testing.T) {
	loc, _ := time.LoadLocation("Europe/Stockholm")
	c := []Consumption{
		{Start: time.Date(2026, 11, 1, 10, 0, 0, 0, loc), KWh: f(1)},
		{Start: time.Date(2026, 11, 2, 10, 0, 0, 0, loc), KWh: nil},
	}
	got := MissingDays([]string{"2026-11-01", "2026-11-02", "2026-11-03"}, c, loc)
	if !reflect.DeepEqual(got, []string{"2026-11-02", "2026-11-03"}) {
		t.Fatalf("got %v", got)
	}
}

func TestResolutionName(t *testing.T) {
	if ResolutionName(15*time.Minute) != "PT15M" || ResolutionName(time.Hour) != "PT1H" {
		t.Fatal("wrong names")
	}
}
```

Run: `make -C server test` → Expected: FAIL, undefined symbols in `internal/series`.

- [ ] **Step 2: Implement `server/internal/series/series.go`**

```go
// Package series holds the time-series types the API returns and the logic
// that brings series with different time steps onto one shared step.
package series

import (
	"fmt"
	"time"
)

type Consumption struct {
	Start time.Time `json:"start"`
	KWh   *float64  `json:"kwh"`
	Cost  *float64  `json:"cost"`
}

type Price struct {
	Start time.Time `json:"start"`
	Total float64   `json:"total"`
}

type Profile struct {
	Start time.Time `json:"start"`
	Value float64   `json:"value"`
}

type Aligned struct {
	Step        time.Duration
	Consumption []Consumption
	Prices      []Price
	Profile     []Profile
}

// Align brings the three series to the coarsest step among the non-empty ones.
// Consumption, cost and profile are summed per step. Prices are averaged,
// weighted by consumption when consumption has the same step as the prices,
// otherwise with equal weights.
func Align(c []Consumption, cStep time.Duration, p []Price, pStep time.Duration, pr []Profile, prStep time.Duration) (Aligned, error) {
	step := time.Duration(0)
	for _, s := range []struct {
		n    int
		step time.Duration
	}{{len(c), cStep}, {len(p), pStep}, {len(pr), prStep}} {
		if s.n == 0 {
			continue
		}
		if s.step != 15*time.Minute && s.step != 30*time.Minute && s.step != time.Hour {
			return Aligned{}, fmt.Errorf("unsupported time step %s", s.step)
		}
		if s.step > step {
			step = s.step
		}
	}
	if step == 0 {
		step = time.Hour
	}

	weights := map[int64]float64{}
	if cStep == pStep {
		for _, x := range c {
			if x.KWh != nil {
				weights[x.Start.Unix()] = *x.KWh
			}
		}
	}

	return Aligned{
		Step:        step,
		Consumption: sumConsumption(c, step),
		Prices:      averagePrices(p, step, weights),
		Profile:     sumProfile(pr, step),
	}, nil
}

// bucket groups items by Start truncated to step, keeping first-seen order.
func bucket[T any](items []T, start func(T) time.Time, step time.Duration) ([]time.Time, map[int64][]T) {
	order := []time.Time{}
	groups := map[int64][]T{}
	for _, it := range items {
		b := start(it).Truncate(step)
		k := b.Unix()
		if _, ok := groups[k]; !ok {
			order = append(order, b)
		}
		groups[k] = append(groups[k], it)
	}
	return order, groups
}

func sumConsumption(c []Consumption, step time.Duration) []Consumption {
	order, groups := bucket(c, func(x Consumption) time.Time { return x.Start }, step)
	out := make([]Consumption, 0, len(order))
	for _, b := range order {
		var kwh, cost *float64
		for _, x := range groups[b.Unix()] {
			kwh = addPtr(kwh, x.KWh)
			cost = addPtr(cost, x.Cost)
		}
		out = append(out, Consumption{Start: b, KWh: kwh, Cost: cost})
	}
	return out
}

func averagePrices(p []Price, step time.Duration, weights map[int64]float64) []Price {
	order, groups := bucket(p, func(x Price) time.Time { return x.Start }, step)
	out := make([]Price, 0, len(order))
	for _, b := range order {
		items := groups[b.Unix()]
		var wSum, wTotal, plain float64
		for _, x := range items {
			plain += x.Total
			if w, ok := weights[x.Start.Unix()]; ok {
				wSum += w * x.Total
				wTotal += w
			}
		}
		total := plain / float64(len(items))
		if wTotal > 0 {
			total = wSum / wTotal
		}
		out = append(out, Price{Start: b, Total: total})
	}
	return out
}

func sumProfile(pr []Profile, step time.Duration) []Profile {
	order, groups := bucket(pr, func(x Profile) time.Time { return x.Start }, step)
	out := make([]Profile, 0, len(order))
	for _, b := range order {
		var v float64
		for _, x := range groups[b.Unix()] {
			v += x.Value
		}
		out = append(out, Profile{Start: b, Value: v})
	}
	return out
}

func addPtr(acc, v *float64) *float64 {
	if v == nil {
		return acc
	}
	if acc == nil {
		x := *v
		return &x
	}
	x := *acc + *v
	return &x
}

// MissingDays returns the entries of days (YYYY-MM-DD in loc) that have no
// consumption value at all.
func MissingDays(days []string, c []Consumption, loc *time.Location) []string {
	have := map[string]bool{}
	for _, x := range c {
		if x.KWh != nil {
			have[x.Start.In(loc).Format("2006-01-02")] = true
		}
	}
	missing := []string{}
	for _, d := range days {
		if !have[d] {
			missing = append(missing, d)
		}
	}
	return missing
}

// ResolutionName is the ISO-8601 name of a step as used in the API.
func ResolutionName(step time.Duration) string {
	if step == 15*time.Minute {
		return "PT15M"
	}
	return "PT1H"
}
```

Run: `make -C server test` → Expected: `ok` for `internal/series`.

Note: `Truncate` works on absolute time, which is correct for 15/30/60-minute steps because Stockholm's UTC offset is a whole number of hours.

- [ ] **Step 3: Commit**

```bash
git add server/internal/series
git commit -m "feat(server): align series to a shared time step and find missing days"
```

### Task 10: In-memory cache

**Files:**
- Create: `server/internal/cache/cache.go`, `server/internal/cache/cache_test.go`

**Interfaces:**
- Produces: `cache.New(max int, now func() time.Time) *Cache`; `(*Cache) Get(key string) ([]byte, bool)`; `(*Cache) Set(key string, value []byte, ttl time.Duration)` where `ttl == 0` means "until restart"; `(*Cache) Len() int`.

- [ ] **Step 1: Write the failing tests** (`server/internal/cache/cache_test.go`)

```go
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
```

Run: `make -C server test` → Expected: FAIL, undefined `New`.

- [ ] **Step 2: Implement `server/internal/cache/cache.go`**

```go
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
	for len(c.order) > c.max {
		c.remove(c.order[0])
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
```

Run: `make -C server test` → Expected: `ok` for `internal/cache`.

- [ ] **Step 3: Commit**

```bash
git add server/internal/cache
git commit -m "feat(server): size-capped in-memory cache with TTL"
```

### Task 11: Tibber client

Use the field and type names confirmed in R1 (Task 1). The queries below assume the expected names (`ID!`, `String`, `Int`, `unitCost`); change them here if R1 says otherwise.

**Files:**
- Create: `server/internal/tibber/client.go`, `server/internal/tibber/client_test.go`

**Interfaces:**
- Consumes: `series.Consumption`, `series.Price`.
- Produces: `tibber.DefaultEndpoint`; `tibber.Resolution` (`Hourly = "HOURLY"`, `QuarterHourly = "QUARTER_HOURLY"`) with `Step() time.Duration`; `tibber.Home { ID; Address; PriceArea; GridArea }` (JSON `id`, `address`, `priceArea`, `gridArea`); `tibber.New(endpoint, token string, log logrus.FieldLogger) *Client` with exported `RetryDelay time.Duration`; methods `Homes(ctx) ([]Home, error)`, `Consumption(ctx, homeID string, from time.Time, count int, res Resolution) ([]series.Consumption, error)`, `Prices(ctx, homeID string, from time.Time, count int, res Resolution) ([]series.Price, error)`; errors `ErrNoToken`, `ErrUnauthorized`, `ErrRateLimited`.

- [ ] **Step 1: Write the failing tests** (`server/internal/tibber/client_test.go`)

```go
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
			{"id":"h2","address":{"address1":"Nowhere"},"meteringPointData":null}]}}}`)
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
			{"from":"2026-11-01T00:00:00+01:00","consumption":1.5,"unitCost":2.25},
			{"from":"2026-11-01T01:00:00+01:00","consumption":null,"unitCost":null}]}}}}}`)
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
	if len(nodes) != 2 || *nodes[0].KWh != 1.5 || *nodes[0].Cost != 2.25 || nodes[1].KWh != nil {
		t.Fatalf("nodes = %+v", nodes)
	}
}

func TestPrices(t *testing.T) {
	s := server(t, func(w http.ResponseWriter, req captured, _ string) {
		io.WriteString(w, `{"data":{"viewer":{"home":{"currentSubscription":{"priceInfo":{"range":{"nodes":[
			{"startsAt":"2026-11-01T00:00:00+01:00","total":1.23}]}}}}}}}`)
	})
	c, _ := newClient(s.URL)
	p, err := c.Prices(context.Background(), "h1", time.Now(), 24, QuarterHourly)
	if err != nil || len(p) != 1 || p[0].Total != 1.23 {
		t.Fatalf("p=%+v err=%v", p, err)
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
```

Run: `make -C server test` → Expected: FAIL, undefined symbols in `internal/tibber`.

- [ ] **Step 2: Implement `server/internal/tibber/client.go`**

```go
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
    nodes { from consumption unitCost } } } } }`

const pricesQuery = `query Prices($homeId: ID!, $after: String, $first: Int) {
  viewer { home(id: $homeId) { currentSubscription { priceInfo {
    range(resolution: %s, after: $after, first: $first) { nodes { startsAt total } } } } } } }`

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
		if h.MeteringPointData == nil || h.MeteringPointData.PriceAreaCode == "" {
			c.log.Warnf("tibber home %s has no metering point data, skipping it", h.ID)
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

func (c *Client) Consumption(ctx context.Context, homeID string, from time.Time, count int, res Resolution) ([]series.Consumption, error) {
	if err := checkResolution(res); err != nil {
		return nil, err
	}
	var out struct {
		Viewer struct {
			Home *struct {
				Consumption *struct {
					Nodes []struct {
						From        time.Time
						Consumption *float64
						UnitCost    *float64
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
		nodes = append(nodes, series.Consumption{Start: n.From, KWh: n.Consumption, Cost: n.UnitCost})
	}
	return nodes, nil
}

func (c *Client) Prices(ctx context.Context, homeID string, from time.Time, count int, res Resolution) ([]series.Price, error) {
	if err := checkResolution(res); err != nil {
		return nil, err
	}
	var out struct {
		Viewer struct {
			Home *struct {
				CurrentSubscription *struct {
					PriceInfo *struct {
						Range *struct {
							Nodes []struct {
								StartsAt time.Time
								Total    float64
							}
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
	if h == nil || h.CurrentSubscription == nil || h.CurrentSubscription.PriceInfo == nil || h.CurrentSubscription.PriceInfo.Range == nil {
		return nil, errors.New("tibber returned no price data")
	}
	prices := make([]series.Price, 0, len(h.CurrentSubscription.PriceInfo.Range.Nodes))
	for _, n := range h.CurrentSubscription.PriceInfo.Range.Nodes {
		prices = append(prices, series.Price{Start: n.StartsAt, Total: n.Total})
	}
	return prices, nil
}

func checkResolution(r Resolution) error {
	if r != Hourly && r != QuarterHourly {
		return fmt.Errorf("unsupported resolution %q", string(r))
	}
	return nil
}

// rangeVars builds the paging variables. Tibber's "after" is exclusive, so we
// step back one millisecond to include the first slot (as the old app did).
func rangeVars(homeID string, from time.Time, count int) map[string]any {
	after := from.Add(-time.Millisecond).UTC().Format("2006-01-02T15:04:05.000Z")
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
			return fmt.Errorf("tibber request failed: %w", err)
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
			return fmt.Errorf("tibber query error %s: %s", e.Extensions.Code, e.Message)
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
```

Note: Go's JSON decoding matches field names case-insensitively, so `UnitCost` matches `unitCost` without tags. The expected `after` value in the test is the base64 of `2026-10-31T22:59:59.999Z`. If the test reports a different string, re-check with `printf '2026-10-31T22:59:59.999Z' | base64` and fix the **test** constant only if the encoding command disagrees.

Run: `make -C server test` → Expected: `ok` for `internal/tibber`.

- [ ] **Step 3: Commit**

```bash
git add server/internal/tibber
git commit -m "feat(server): Tibber client with variables, timeout and single retry"
```

### Task 12: eSett client

**Files:**
- Create: `server/internal/esett/client.go`, `server/internal/esett/client_test.go`

**Interfaces:**
- Produces: `esett.DefaultEndpoint`; `esett.New(endpoint string) *Client`; `(*Client) Profile(ctx, priceArea, gridArea string, from, to time.Time) ([]series.Profile, time.Duration, error)`; errors `ErrNotPublished`, `ErrUnknownArea`.

- [ ] **Step 1: Write the failing tests** (`server/internal/esett/client_test.go`)

```go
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
```

Run: `make -C server test` → Expected: FAIL, undefined symbols in `internal/esett`.

- [ ] **Step 2: Implement `server/internal/esett/client.go`**

```go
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
```

Run: `make -C server test` → Expected: `ok` for `internal/esett`.

- [ ] **Step 3: Commit**

```bash
git add server/internal/esett
git commit -m "feat(server): eSett load-profile client"
```

### Task 13: API endpoints and wiring

**Files:**
- Modify: `server/internal/api/router.go` (extend `Deps`, register routes)
- Create: `server/internal/api/handlers.go`, `server/internal/api/handlers_test.go`
- Modify: `server/main.go`
- Modify: `docs/decisions.md`

**Interfaces:**
- Consumes: everything from Tasks 8–12.
- Produces: final `api.Deps`:
  ```go
  type Deps struct {
      Tibber          TibberAPI
      Esett           EsettAPI
      Cache           *cache.Cache
      Log             logrus.FieldLogger
      Now             func() time.Time
      TokenConfigured bool
      Resolution      tibber.Resolution
      StaticDir       string
      Version         string
  }
  ```
  Endpoints `GET /api/status`, `GET /api/homes`, `GET /api/period` with the JSON shapes of `src/api/types.ts` (Task 6). Error JSON `{"error": "<code>", "message": "..."}` with codes `token_missing` (503), `token_rejected` (401), `rate_limited` (503), `tibber_unreachable` (502), `bad_request` (400), `not_found` (404).

- [ ] **Step 1: Write the failing handler tests** (`server/internal/api/handlers_test.go`)

```go
package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/calzonswe/off-peak/server/internal/cache"
	"github.com/calzonswe/off-peak/server/internal/esett"
	"github.com/calzonswe/off-peak/server/internal/period"
	"github.com/calzonswe/off-peak/server/internal/series"
	"github.com/calzonswe/off-peak/server/internal/tibber"
)

type fakeTibber struct {
	homes       []tibber.Home
	homesErr    error
	consumption []series.Consumption
	prices      []series.Price
	dataErr     error
	calls       int
}

func (f *fakeTibber) Homes(context.Context) ([]tibber.Home, error) { f.calls++; return f.homes, f.homesErr }
func (f *fakeTibber) Consumption(context.Context, string, time.Time, int, tibber.Resolution) ([]series.Consumption, error) {
	f.calls++
	return f.consumption, f.dataErr
}
func (f *fakeTibber) Prices(context.Context, string, time.Time, int, tibber.Resolution) ([]series.Price, error) {
	f.calls++
	return f.prices, f.dataErr
}

type fakeEsett struct {
	profile []series.Profile
	err     error
}

func (f *fakeEsett) Profile(context.Context, string, string, time.Time, time.Time) ([]series.Profile, time.Duration, error) {
	return f.profile, time.Hour, f.err
}

var testNow = time.Date(2026, 12, 4, 12, 0, 0, 0, period.Stockholm)

func fp(v float64) *float64 { return &v }

func novemberData() ([]series.Consumption, []series.Price, []series.Profile) {
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, period.Stockholm)
	var c []series.Consumption
	var p []series.Price
	var pr []series.Profile
	for i := 0; i < 720; i++ {
		t := start.Add(time.Duration(i) * time.Hour)
		if t.Day() == 15 {
			continue // a missing day
		}
		c = append(c, series.Consumption{Start: t, KWh: fp(1), Cost: fp(1.5)})
		p = append(p, series.Price{Start: t, Total: 1.5})
		pr = append(pr, series.Profile{Start: t, Value: 100})
	}
	return c, p, pr
}

func setup(t *testing.T) (*fakeTibber, *fakeEsett, Deps) {
	t.Helper()
	c, p, pr := novemberData()
	ft := &fakeTibber{homes: []tibber.Home{{ID: "h1", Address: "Storgatan 1, Stockholm", PriceArea: "SE3", GridArea: "STH"}}, consumption: c, prices: p}
	fe := &fakeEsett{profile: pr}
	log, _ := newTestLogger()
	return ft, fe, Deps{
		Tibber: ft, Esett: fe, Cache: cache.New(200, func() time.Time { return testNow }),
		Log: log, Now: func() time.Time { return testNow }, TokenConfigured: true,
		Resolution: tibber.Hourly, Version: "test",
	}
}

func decode(t *testing.T, body string, v any) {
	t.Helper()
	if err := json.Unmarshal([]byte(body), v); err != nil {
		t.Fatalf("invalid JSON %q: %v", body, err)
	}
}

func TestStatusWithoutToken(t *testing.T) {
	_, _, d := setup(t)
	d.TokenConfigured = false
	rec := get(t, NewRouter(d), "/api/status")
	if rec.Body.String() != `{"tokenConfigured":false,"tokenValid":null,"version":"test"}` {
		t.Fatalf("got %s", rec.Body.String())
	}
}

func TestStatusTokenValidAndRejected(t *testing.T) {
	_, _, d := setup(t)
	if body := get(t, NewRouter(d), "/api/status").Body.String(); !strings.Contains(body, `"tokenValid":true`) {
		t.Fatalf("got %s", body)
	}
	ft, _, d2 := setup(t)
	ft.homesErr = tibber.ErrUnauthorized
	if body := get(t, NewRouter(d2), "/api/status").Body.String(); !strings.Contains(body, `"tokenValid":false`) {
		t.Fatalf("got %s", body)
	}
}

func TestHomes(t *testing.T) {
	_, _, d := setup(t)
	rec := get(t, NewRouter(d), "/api/homes")
	if rec.Code != 200 || rec.Body.String() != `[{"id":"h1","address":"Storgatan 1, Stockholm","priceArea":"SE3","gridArea":"STH"}]` {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestHomesErrorsMapToCodes(t *testing.T) {
	cases := map[error]struct {
		code int
		name string
	}{
		tibber.ErrNoToken:         {503, "token_missing"},
		tibber.ErrUnauthorized:    {401, "token_rejected"},
		tibber.ErrRateLimited:     {503, "rate_limited"},
		errors.New("dial failed"): {502, "tibber_unreachable"},
	}
	for err, want := range cases {
		ft, _, d := setup(t)
		ft.homesErr = err
		rec := get(t, NewRouter(d), "/api/homes")
		if rec.Code != want.code || !strings.Contains(rec.Body.String(), `"error":"`+want.name+`"`) {
			t.Errorf("%v: %d %s", err, rec.Code, rec.Body.String())
		}
	}
}

func TestPeriodMonth(t *testing.T) {
	_, _, d := setup(t)
	rec := get(t, NewRouter(d), "/api/period?home=h1&month=2026-11")
	if rec.Code != 200 {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Period struct {
			Label        string `json:"label"`
			Partial      bool   `json:"partial"`
			ExpectedDays int    `json:"expectedDays"`
		} `json:"period"`
		Resolution       string            `json:"resolution"`
		Consumption      []json.RawMessage `json:"consumption"`
		Prices           []json.RawMessage `json:"prices"`
		Profile          []json.RawMessage `json:"profile"`
		ProfileAvailable bool              `json:"profileAvailable"`
		Gaps             []string          `json:"gaps"`
	}
	decode(t, rec.Body.String(), &resp)
	if resp.Period.Label != "2026-11" || resp.Period.Partial || resp.Period.ExpectedDays != 30 {
		t.Fatalf("period %+v", resp.Period)
	}
	if resp.Resolution != "PT1H" || !resp.ProfileAvailable || len(resp.Consumption) != 696 || len(resp.Profile) != 696 {
		t.Fatalf("resp %+v", resp)
	}
	if len(resp.Gaps) != 1 || resp.Gaps[0] != "2026-11-15" {
		t.Fatalf("gaps %v", resp.Gaps)
	}
}

func TestPeriodIsCached(t *testing.T) {
	ft, _, d := setup(t)
	r := NewRouter(d)
	get(t, r, "/api/period?home=h1&month=2026-11")
	before := ft.calls
	get(t, r, "/api/period?home=h1&month=2026-11")
	if ft.calls != before {
		t.Fatalf("second request called Tibber again (%d → %d)", before, ft.calls)
	}
}

func TestPeriodErrorsAreNotCached(t *testing.T) {
	ft, _, d := setup(t)
	r := NewRouter(d)
	ft.dataErr = errors.New("timeout")
	if rec := get(t, r, "/api/period?home=h1&month=2026-11"); rec.Code != 502 {
		t.Fatalf("code %d", rec.Code)
	}
	ft.dataErr = nil
	if rec := get(t, r, "/api/period?home=h1&month=2026-11"); rec.Code != 200 {
		t.Fatalf("code %d after recovery", rec.Code)
	}
}

func TestPeriodWithoutProfileStillReturnsOwnData(t *testing.T) {
	_, fe, d := setup(t)
	fe.err = esett.ErrNotPublished
	rec := get(t, NewRouter(d), "/api/period?home=h1&month=2026-11")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"profileAvailable":false`) || !strings.Contains(rec.Body.String(), `"profile":[]`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestPeriodLast32(t *testing.T) {
	_, _, d := setup(t)
	rec := get(t, NewRouter(d), "/api/period?home=h1&range=last32")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"label":"last32"`) {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
}

func TestPeriodBadRequests(t *testing.T) {
	_, _, d := setup(t)
	r := NewRouter(d)
	for _, q := range []string{
		"/api/period?home=h1",
		"/api/period?home=h1&month=2026-11&range=last32",
		"/api/period?home=h1&month=2027-01",
		"/api/period?home=h1&month=11-2026",
		"/api/period?home=h1&range=last7",
		"/api/period?home=nope&month=2026-11",
	} {
		rec := get(t, r, q)
		if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"error":"bad_request"`) {
			t.Errorf("%s: %d %s", q, rec.Code, rec.Body.String())
		}
	}
}

func TestTokenNeverInResponses(t *testing.T) {
	_, _, d := setup(t)
	r := NewRouter(d)
	for _, p := range []string{"/api/status", "/api/homes", "/api/period?home=h1&month=2026-11"} {
		if strings.Contains(get(t, r, p).Body.String(), "Bearer") {
			t.Errorf("%s leaks an auth header", p)
		}
	}
}
```

Run: `make -C server test` → Expected: FAIL (`Deps` has no field `Tibber`, etc.).

- [ ] **Step 2: Extend `router.go`**

Replace the `Deps` struct and `NewRouter` in `server/internal/api/router.go`:

```go
// TibberAPI is the part of the Tibber client the handlers use.
type TibberAPI interface {
	Homes(ctx context.Context) ([]tibber.Home, error)
	Consumption(ctx context.Context, homeID string, from time.Time, count int, res tibber.Resolution) ([]series.Consumption, error)
	Prices(ctx context.Context, homeID string, from time.Time, count int, res tibber.Resolution) ([]series.Price, error)
}

// EsettAPI is the part of the eSett client the handlers use.
type EsettAPI interface {
	Profile(ctx context.Context, priceArea, gridArea string, from, to time.Time) ([]series.Profile, time.Duration, error)
}

type Deps struct {
	Tibber          TibberAPI
	Esett           EsettAPI
	Cache           *cache.Cache
	Log             logrus.FieldLogger
	Now             func() time.Time
	TokenConfigured bool
	Resolution      tibber.Resolution
	StaticDir       string
	Version         string
}

func NewRouter(d Deps) http.Handler {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())

	h := &handlers{d: d}
	r.GET("/healthz", func(c *gin.Context) { c.String(http.StatusOK, "OK") })
	r.GET("/api/status", h.status)
	r.GET("/api/homes", h.homes)
	r.GET("/api/period", h.period)
	r.NoRoute(func(c *gin.Context) { serveStatic(c, d.StaticDir) })
	return r
}
```

Add the imports `context`, `time`, and the `cache`, `series`, `tibber` packages.

- [ ] **Step 3: Implement `server/internal/api/handlers.go`**

```go
package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/calzonswe/off-peak/server/internal/period"
	"github.com/calzonswe/off-peak/server/internal/series"
	"github.com/calzonswe/off-peak/server/internal/tibber"
	"github.com/gin-gonic/gin"
)

type handlers struct{ d Deps }

type statusResponse struct {
	TokenConfigured bool   `json:"tokenConfigured"`
	TokenValid      *bool  `json:"tokenValid"`
	Version         string `json:"version"`
}

type periodInfo struct {
	From         time.Time `json:"from"`
	To           time.Time `json:"to"`
	Label        string    `json:"label"`
	Partial      bool      `json:"partial"`
	ExpectedDays int       `json:"expectedDays"`
}

type periodResponse struct {
	Period           periodInfo           `json:"period"`
	Resolution       string               `json:"resolution"`
	Consumption      []series.Consumption `json:"consumption"`
	Prices           []series.Price       `json:"prices"`
	Profile          []series.Profile     `json:"profile"`
	ProfileAvailable bool                 `json:"profileAvailable"`
	Gaps             []string             `json:"gaps"`
}

func (h *handlers) status(c *gin.Context) {
	resp := statusResponse{TokenConfigured: h.d.TokenConfigured, Version: h.d.Version}
	if h.d.TokenConfigured {
		_, err := h.loadHomes(c.Request.Context())
		switch {
		case err == nil:
			resp.TokenValid = boolPtr(true)
		case errors.Is(err, tibber.ErrUnauthorized):
			h.d.Log.Error("tibber rejected token (401)")
			resp.TokenValid = boolPtr(false)
		default:
			h.d.Log.Warnf("could not verify tibber token: %v", err)
		}
	}
	c.JSON(http.StatusOK, resp)
}

func (h *handlers) homes(c *gin.Context) {
	homes, err := h.loadHomes(c.Request.Context())
	if err != nil {
		h.fail(c, err)
		return
	}
	c.JSON(http.StatusOK, homes)
}

func (h *handlers) period(c *gin.Context) {
	month, rng := c.Query("month"), c.Query("range")
	var p period.Period
	var err error
	switch {
	case month != "" && rng == "":
		p, err = period.Month(month, h.d.Now())
	case month == "" && rng == "last32":
		p = period.Last32(h.d.Now())
	default:
		err = errors.New("give either month=YYYY-MM or range=last32")
	}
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

	key := "period:" + home.ID + ":" + p.Label
	if b, ok := h.d.Cache.Get(key); ok {
		c.Data(http.StatusOK, "application/json; charset=utf-8", b)
		return
	}

	resp, err := h.buildPeriod(ctx, *home, p)
	if err != nil {
		h.fail(c, err)
		return
	}
	b, err := json.Marshal(resp)
	if err != nil {
		h.fail(c, err)
		return
	}
	ttl := time.Duration(0)
	if p.Partial || !resp.ProfileAvailable {
		ttl = time.Hour
	}
	h.d.Cache.Set(key, b, ttl)
	c.Data(http.StatusOK, "application/json; charset=utf-8", b)
}

func (h *handlers) buildPeriod(ctx context.Context, home tibber.Home, p period.Period) (periodResponse, error) {
	res := h.d.Resolution
	count := p.Hours() * int(time.Hour/res.Step())

	consumption, err := h.d.Tibber.Consumption(ctx, home.ID, p.From, count, res)
	if err != nil {
		return periodResponse{}, err
	}
	prices, err := h.d.Tibber.Prices(ctx, home.ID, p.From, count, res)
	if err != nil {
		return periodResponse{}, err
	}

	profileAvailable := true
	profile, profileStep, err := h.d.Esett.Profile(ctx, home.PriceArea, home.GridArea, p.From, p.To)
	if err != nil {
		h.d.Log.Warnf("esett profile missing for %s %s: %v", home.GridArea, p.Label, err)
		profileAvailable, profile, profileStep = false, nil, 0
	}

	aligned, err := series.Align(consumption, res.Step(), prices, res.Step(), profile, profileStep)
	if err != nil {
		return periodResponse{}, err
	}

	days := p.CompleteDays(h.d.Now())
	gaps := series.MissingDays(days, aligned.Consumption, period.Stockholm)
	if len(gaps) > 0 {
		h.d.Log.Infof("period has gaps: %v", gaps)
	}

	return periodResponse{
		Period:           periodInfo{From: p.From, To: p.To, Label: p.Label, Partial: p.Partial, ExpectedDays: len(days)},
		Resolution:       series.ResolutionName(aligned.Step),
		Consumption:      nonNil(aligned.Consumption),
		Prices:           nonNil(aligned.Prices),
		Profile:          nonNil(aligned.Profile),
		ProfileAvailable: profileAvailable,
		Gaps:             gaps,
	}, nil
}

func (h *handlers) loadHomes(ctx context.Context) ([]tibber.Home, error) {
	if b, ok := h.d.Cache.Get("homes"); ok {
		var homes []tibber.Home
		if json.Unmarshal(b, &homes) == nil {
			return homes, nil
		}
	}
	homes, err := h.d.Tibber.Homes(ctx)
	if err != nil {
		return nil, err
	}
	if b, err := json.Marshal(homes); err == nil {
		h.d.Cache.Set("homes", b, 5*time.Minute)
	}
	return homes, nil
}

func (h *handlers) fail(c *gin.Context, err error) {
	switch {
	case errors.Is(err, tibber.ErrNoToken):
		h.d.Log.Error(`tibber token not set – see README "Setup"`)
		c.JSON(http.StatusServiceUnavailable, apiError{Error: "token_missing"})
	case errors.Is(err, tibber.ErrUnauthorized):
		h.d.Log.Error("tibber rejected token (401)")
		c.JSON(http.StatusUnauthorized, apiError{Error: "token_rejected"})
	case errors.Is(err, tibber.ErrRateLimited):
		h.d.Log.Warn("tibber rate limited, retried")
		c.JSON(http.StatusServiceUnavailable, apiError{Error: "rate_limited"})
	default:
		h.d.Log.Warnf("tibber request failed: %v", err)
		c.JSON(http.StatusBadGateway, apiError{Error: "tibber_unreachable"})
	}
}

func (h *handlers) badRequest(c *gin.Context, msg string) {
	h.d.Log.Warnf("bad request: %s", msg)
	c.JSON(http.StatusBadRequest, apiError{Error: "bad_request", Message: msg})
}

func boolPtr(b bool) *bool { return &b }

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}
```

Run: `make -C server test` → Expected: `ok` for every package. If `TestStatusWithoutToken` fails on key order, check the JSON tags match `statusResponse` exactly.

- [ ] **Step 4: Complete `server/main.go`**

Replace the `handler := ...` line with:

```go
	handler := api.NewRouter(api.Deps{
		Tibber:          tibber.New(cfg.TibberEndpoint, cfg.TibberToken, log),
		Esett:           esett.New(cfg.EsettEndpoint),
		Cache:           cache.New(200, time.Now),
		Log:             log,
		Now:             time.Now,
		TokenConfigured: cfg.TibberToken != "",
		Resolution:      resolution,
		StaticDir:       *static,
		Version:         version,
	})
```

Add near the top of the file, using result R1:

```go
// resolution is the Tibber data step, chosen from the live probe (R1 in docs/decisions.md).
const resolution = tibber.Hourly // or tibber.QuarterHourly if R1 confirmed 15-minute consumption
```

Add the imports for `cache`, `esett`, `tibber`.

- [ ] **Step 5: Vet, test, build**

Run: `make -C server tidy && make -C server vet && make -C server test && make -C server build`
Expected: no vet output, all `ok`, the binary builds.

- [ ] **Step 6: Smoke-test the binary locally (no token)**

Run:
```bash
docker run --rm -d --name offpeak-smoke -p 18080:8080 -v "$PWD/server/bin":/app -v "$PWD/build":/www alpine:3 /app/offpeak -static /www
sleep 1; curl -s localhost:18080/healthz; echo; curl -s localhost:18080/api/status; echo; curl -s -o /dev/null -w '%{http_code}\n' localhost:18080/
docker logs offpeak-smoke; docker stop offpeak-smoke
```
Expected: `OK`, `{"tokenConfigured":false,"tokenValid":null,"version":"dev"}`, `200`, and the log contains `ERROR` with `tibber token not set` and `off-peak started`.

- [ ] **Step 7: Record and commit**

Append to `docs/decisions.md`: "Resolution set to `<HOURLY|QUARTER_HOURLY>` in `server/main.go` based on R1."

```bash
git add server docs/decisions.md
git commit -m "feat(server): status, homes and period endpoints with caching and error codes"
```

### Checkpoint B

- [ ] `make -C server vet && make -C server test`: all green.
- [ ] Invoke `requesting-code-review` on the Phase 2 commits. Fix findings, re-run tests.
- [ ] Report to the user, update the **Status** block, commit.

---

# Phase 3: User interface

### Task 14: Translations and number formatting

**Files:**
- Create: `src/i18n/en.ts`, `src/i18n/sv.ts`, `src/i18n/index.tsx`, `src/i18n/format.ts`, `src/i18n/i18n.test.ts`, `src/i18n/format.test.ts`

**Interfaces:**
- Produces: `type Lang = 'en' | 'sv'`; `type MessageKey = keyof typeof en`; `translate(lang, key, vars?)`; `detectLanguage(stored: string | null, browser: readonly string[]): Lang`; `readStoredLanguage()`, `storeLanguage(l)`; `<LanguageProvider initial={lang}>`; `useI18n(): { lang; setLang; t(key, vars?) }`; formatters `formatNumber(v, lang, digits)`, `formatKr(v, lang)` (0 decimals, "214 kr"), `formatPrice(v, lang)` ("1.12 kr/kWh", "1,12 kr/kWh"), `formatKwh(v, lang)` ("612 kWh"), `formatPercent(v, lang)` (v in %, 0 decimals), `formatMonth(ym, lang)` ("November 2026" / "november 2026"), `formatSoFar(ym, days, lang)` ("1–4 Dec" / "1–4 dec."), `formatDayLabel(d: Date, lang)` ("3 Nov").

- [ ] **Step 1: Write the failing i18n tests** (`src/i18n/i18n.test.ts`)

```ts
import { expect, test } from 'vitest'
import { en } from './en'
import { sv } from './sv'
import { detectLanguage, translate } from './index'

test('English and Swedish have exactly the same keys', () => {
  expect(Object.keys(sv).sort()).toEqual(Object.keys(en).sort())
})

test('no translation is empty', () => {
  for (const [key, value] of [...Object.entries(en), ...Object.entries(sv)]) {
    expect(value.trim(), key).not.toBe('')
  }
})

test('placeholders match between languages', () => {
  const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    expect(vars(sv[key]), key).toEqual(vars(en[key]))
  }
})

test('translate fills placeholders', () => {
  expect(translate('en', 'verdict.saved', { amount: '214 kr' })).toBe('You saved 214 kr')
  expect(translate('sv', 'verdict.saved', { amount: '214 kr' })).toBe('Du sparade 214 kr')
})

test('language detection: stored choice wins, then browser, then English', () => {
  expect(detectLanguage('sv', ['en-US'])).toBe('sv')
  expect(detectLanguage(null, ['sv-SE', 'en'])).toBe('sv')
  expect(detectLanguage(null, ['de-DE'])).toBe('en')
  expect(detectLanguage('xx', ['en'])).toBe('en')
})
```

Run: `yarn test src/i18n` → Expected: FAIL, missing modules.

- [ ] **Step 2: Write `src/i18n/en.ts`**

```ts
export const en = {
  'app.name': 'Off-peak',
  'nav.previousMonth': 'Previous month',
  'nav.nextMonth': 'Next month',
  'nav.more': 'More options',
  'period.label': 'Period',
  'period.month': 'Month',
  'period.last32': 'Last 32 days',
  'period.soFar': '{month} so far ({range})',
  'home.label': 'Home',
  'language.label': 'Language',
  'about.open': 'About',
  'about.title': 'About Off-peak',
  'about.body1':
    'Off-peak compares what you paid with hourly metering against what a monthly-average contract would have cost for the same usage.',
  'about.body2':
    'On a monthly-average contract your usage is spread over the month following the average household pattern in your grid area, so you pay for expensive hours even if you avoided them.',
  'about.sources':
    'Your usage and prices come from Tibber. The average household pattern comes from eSett, the Nordic settlement service.',
  'about.license': 'Open source under the AGPL-3.0 license.',
  'about.version': 'Version {version}',
  'about.close': 'Close',
  'verdict.saved': 'You saved {amount}',
  'verdict.savedDetail': '{percent} less than a monthly-average contract',
  'verdict.costMore': 'Hourly metering cost you {amount} more',
  'verdict.costMoreDetail': '{percent} more than a monthly-average contract',
  'verdict.unavailable': 'Comparison not available yet',
  'verdict.unavailableDetail': "Area data for this period isn't published yet.",
  'metrics.used': 'Energy used',
  'metrics.yourPrice': 'Your average price',
  'metrics.areaPrice': 'Area average price',
  'metrics.totalCost': 'Total spot cost',
  'metrics.coverage': 'Based on {covered} of {expected} days',
  'metrics.vatNote': 'All amounts include VAT.',
  'chart.daily.title': 'Day by day',
  'chart.daily.usage': 'Usage (kWh)',
  'chart.daily.yourPrice': 'Your price (kr/kWh)',
  'chart.daily.monthlyPrice': 'Monthly contract price (kr/kWh)',
  'chart.daily.explain':
    'Bars show how much you used each day. The lines compare the price you paid per kWh with what a monthly-average contract would have charged that day. When your line is below the other, hourly metering paid off that day.',
  'chart.hourly.title': 'By hour of day',
  'chart.hourly.yours': 'Your usage (% per hour)',
  'chart.hourly.average': 'Average household (% per hour)',
  'chart.hourly.price': 'Mean price (kr/kWh)',
  'chart.hourly.explain':
    'Bars show when you use electricity on an average day. The line shows the average household in your area. Using less than average when prices are high, and more when they are low, is what saves money on hourly metering.',
  'explain.toggle': 'What does this mean?',
  'state.loading': 'Loading your data…',
  'state.empty': 'No usage recorded for this period yet.',
  'state.noHomes': 'No homes with a meter were found on your Tibber account.',
  'error.tibber': "Couldn't reach Tibber. Try again.",
  'error.server': "Couldn't reach the Off-peak server. Try again.",
  'error.rateLimited': 'Tibber is busy right now. Try again in a minute.',
  'error.retry': 'Try again',
  'error.crash': 'Something went wrong. Reload the page.',
  'error.reload': 'Reload',
  'setup.title': 'Connect your Tibber account',
  'setup.missing': 'No Tibber token is set on the server yet.',
  'setup.rejected': 'Your Tibber token was rejected. It may have expired or been revoked.',
  'setup.step1': 'Create a personal access token at developer.tibber.com.',
  'setup.step2': 'Open the .env file next to docker-compose.yml and set TIBBER_TOKEN to your token.',
  'setup.step3': 'Restart Off-peak with: docker compose up -d',
  'setup.step4': 'Reload this page.',
  'setup.note': 'For your security, the token is never entered in the browser.',
} as const
```

- [ ] **Step 3: Write `src/i18n/sv.ts`**

```ts
import type { en } from './en'

export const sv: { [K in keyof typeof en]: string } = {
  'app.name': 'Off-peak',
  'nav.previousMonth': 'Föregående månad',
  'nav.nextMonth': 'Nästa månad',
  'nav.more': 'Fler val',
  'period.label': 'Period',
  'period.month': 'Månad',
  'period.last32': 'Senaste 32 dagarna',
  'period.soFar': '{month} hittills ({range})',
  'home.label': 'Hem',
  'language.label': 'Språk',
  'about.open': 'Om',
  'about.title': 'Om Off-peak',
  'about.body1':
    'Off-peak jämför vad du betalade med timmätning mot vad ett avtal med månadsmedelpris hade kostat för samma förbrukning.',
  'about.body2':
    'Med månadsmedelpris fördelas din förbrukning över månaden enligt snitthushållets mönster i ditt nätområde, så du betalar för dyra timmar även om du undvek dem.',
  'about.sources':
    'Din förbrukning och dina priser kommer från Tibber. Snitthushållets mönster kommer från eSett, den nordiska avräkningstjänsten.',
  'about.license': 'Öppen källkod under licensen AGPL-3.0.',
  'about.version': 'Version {version}',
  'about.close': 'Stäng',
  'verdict.saved': 'Du sparade {amount}',
  'verdict.savedDetail': '{percent} mindre än ett avtal med månadsmedelpris',
  'verdict.costMore': 'Timmätning kostade dig {amount} mer',
  'verdict.costMoreDetail': '{percent} mer än ett avtal med månadsmedelpris',
  'verdict.unavailable': 'Jämförelsen är inte tillgänglig än',
  'verdict.unavailableDetail': 'Områdesdata för perioden är inte publicerad än.',
  'metrics.used': 'Förbrukning',
  'metrics.yourPrice': 'Ditt snittpris',
  'metrics.areaPrice': 'Områdets snittpris',
  'metrics.totalCost': 'Total spotkostnad',
  'metrics.coverage': 'Baserat på {covered} av {expected} dagar',
  'metrics.vatNote': 'Alla belopp inkluderar moms.',
  'chart.daily.title': 'Dag för dag',
  'chart.daily.usage': 'Förbrukning (kWh)',
  'chart.daily.yourPrice': 'Ditt pris (kr/kWh)',
  'chart.daily.monthlyPrice': 'Pris med månadsmedel (kr/kWh)',
  'chart.daily.explain':
    'Staplarna visar hur mycket du använde varje dag. Linjerna jämför priset du betalade per kWh med vad ett avtal med månadsmedelpris hade kostat den dagen. När din linje ligger under den andra lönade sig timmätningen den dagen.',
  'chart.hourly.title': 'Per timme på dygnet',
  'chart.hourly.yours': 'Din förbrukning (% per timme)',
  'chart.hourly.average': 'Snitthushåll (% per timme)',
  'chart.hourly.price': 'Medelpris (kr/kWh)',
  'chart.hourly.explain':
    'Staplarna visar när du använder el under ett genomsnittligt dygn. Linjen visar snitthushållet i ditt område. Att använda mindre än snittet när priset är högt, och mer när det är lågt, är det som sparar pengar med timmätning.',
  'explain.toggle': 'Vad betyder det här?',
  'state.loading': 'Hämtar din data…',
  'state.empty': 'Ingen förbrukning registrerad för perioden än.',
  'state.noHomes': 'Inga hem med elmätare hittades på ditt Tibber-konto.',
  'error.tibber': 'Kunde inte nå Tibber. Försök igen.',
  'error.server': 'Kunde inte nå Off-peak-servern. Försök igen.',
  'error.rateLimited': 'Tibber är upptaget just nu. Försök igen om en minut.',
  'error.retry': 'Försök igen',
  'error.crash': 'Något gick fel. Ladda om sidan.',
  'error.reload': 'Ladda om',
  'setup.title': 'Koppla ditt Tibber-konto',
  'setup.missing': 'Ingen Tibber-token är inställd på servern än.',
  'setup.rejected': 'Din Tibber-token nekades. Den kan ha gått ut eller dragits tillbaka.',
  'setup.step1': 'Skapa en personlig åtkomsttoken på developer.tibber.com.',
  'setup.step2': 'Öppna filen .env bredvid docker-compose.yml och sätt TIBBER_TOKEN till din token.',
  'setup.step3': 'Starta om Off-peak med: docker compose up -d',
  'setup.step4': 'Ladda om den här sidan.',
  'setup.note': 'För din säkerhet skrivs token aldrig in i webbläsaren.',
}
```

- [ ] **Step 4: Write `src/i18n/index.tsx`**

```tsx
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { en } from './en'
import { sv } from './sv'

export type Lang = 'en' | 'sv'
export type MessageKey = keyof typeof en
type Vars = Record<string, string | number>

const messages: Record<Lang, Record<MessageKey, string>> = { en, sv }
const STORAGE_KEY = 'offpeak.lang'

export function translate(lang: Lang, key: MessageKey, vars?: Vars): string {
  let text = messages[lang][key]
  for (const [name, value] of Object.entries(vars ?? {})) {
    text = text.split(`{${name}}`).join(String(value))
  }
  return text
}

export function detectLanguage(stored: string | null, browser: readonly string[]): Lang {
  if (stored === 'en' || stored === 'sv') return stored
  return browser.some((l) => l.toLowerCase().startsWith('sv')) ? 'sv' : 'en'
}

export function readStoredLanguage(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function storeLanguage(lang: Lang): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang)
  } catch {
    // Storage blocked (private mode): the choice simply isn't remembered.
  }
}

const LangContext = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({
  lang: 'en',
  setLang: () => {},
})

export function LanguageProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial)
  const setLang = useCallback((l: Lang) => {
    setLangState(l)
    storeLanguage(l)
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}

export function useI18n() {
  const { lang, setLang } = useContext(LangContext)
  const t = useCallback((key: MessageKey, vars?: Vars) => translate(lang, key, vars), [lang])
  return { lang, setLang, t }
}
```

Run: `yarn test src/i18n/i18n.test.ts` → Expected: `5 passed`.

- [ ] **Step 5: Write the failing format tests** (`src/i18n/format.test.ts`)

```ts
import { expect, test } from 'vitest'
import { formatKr, formatKwh, formatMonth, formatPercent, formatPrice, formatSoFar } from './format'

const nbsp = (s: string) => s.replace(/[  ]/g, ' ')

test('kronor, kWh and prices', () => {
  expect(nbsp(formatKr(214.4, 'en'))).toBe('214 kr')
  expect(nbsp(formatKr(1214.4, 'sv'))).toBe('1 214 kr')
  expect(nbsp(formatKwh(612.3, 'en'))).toBe('612 kWh')
  expect(nbsp(formatPrice(1.1234, 'en'))).toBe('1.12 kr/kWh')
  expect(nbsp(formatPrice(1.1234, 'sv'))).toBe('1,12 kr/kWh')
})

test('percent takes a value already in percent', () => {
  expect(nbsp(formatPercent(8.4, 'en'))).toBe('8%')
  expect(nbsp(formatPercent(8.4, 'sv'))).toBe('8 %')
})

test('month names', () => {
  expect(formatMonth('2026-11', 'en')).toBe('November 2026')
  expect(formatMonth('2026-11', 'sv')).toBe('november 2026')
})

test('so-far range', () => {
  expect(nbsp(formatSoFar('2026-12', 4, 'en'))).toBe('1–4 Dec')
  expect(nbsp(formatSoFar('2026-12', 1, 'en'))).toBe('1 Dec')
})
```

Run: `yarn test src/i18n/format.test.ts` → Expected: FAIL, missing module.

- [ ] **Step 6: Implement `src/i18n/format.ts`**

```ts
import type { Lang } from './index'

const locale = (lang: Lang) => (lang === 'sv' ? 'sv-SE' : 'en-GB')

export const formatNumber = (v: number, lang: Lang, digits: number): string =>
  new Intl.NumberFormat(locale(lang), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v)

export const formatKr = (v: number, lang: Lang) => `${formatNumber(v, lang, 0)} kr`
export const formatKwh = (v: number, lang: Lang) => `${formatNumber(v, lang, 0)} kWh`
export const formatPrice = (v: number, lang: Lang) => `${formatNumber(v, lang, 2)} kr/kWh`

/** v is already a percentage (8.4 means 8.4 %). */
export const formatPercent = (v: number, lang: Lang) =>
  new Intl.NumberFormat(locale(lang), { style: 'percent', maximumFractionDigits: 0 }).format(v / 100)

const monthDate = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1))
}

export const formatMonth = (ym: string, lang: Lang) =>
  new Intl.DateTimeFormat(locale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    monthDate(ym)
  )

/** "1–4 Dec" for the first `days` days of month `ym`. */
export function formatSoFar(ym: string, days: number, lang: Lang): string {
  const month = new Intl.DateTimeFormat(locale(lang), { month: 'short', timeZone: 'UTC' }).format(
    monthDate(ym)
  )
  return days <= 1 ? `1 ${month}` : `1–${days} ${month}`
}

/** Short day label for chart axes, in Stockholm time. */
export const formatDayLabel = (d: Date, lang: Lang) =>
  new Intl.DateTimeFormat(locale(lang), {
    day: 'numeric',
    month: 'short',
    timeZone: 'Europe/Stockholm',
  }).format(d)
```

Run: `yarn test src/i18n` → Expected: all pass. If a formatting expectation differs only in Intl spacing (for example a narrow no-break space), adjust the `nbsp` helper in the test, not the formatter.

- [ ] **Step 7: Commit**

```bash
git add src/i18n
git commit -m "feat(i18n): English and Swedish texts with a key-parity test, and formatters"
```

### Task 15: API client, URL view state and period loading

**Files:**
- Create: `src/api/client.ts`, `src/api/client.test.ts`, `src/state/viewState.ts`, `src/state/viewState.test.ts`, `src/state/usePeriodData.ts`, `src/state/usePeriodData.test.tsx`

**Interfaces:**
- Consumes: `ApiError`, `ApiPeriod`, `ApiHome`, `ApiStatus` (Task 6).
- Produces:
  - `client.ts`: `getStatus(): Promise<ApiStatus>`, `getHomes(): Promise<ApiHome[]>`, `getPeriod(home: string, sel: PeriodSelection): Promise<ApiPeriod>`, `toApiError(e: unknown): ApiError`.
  - `viewState.ts`: `type PeriodSelection = { kind: 'month'; month: string } | { kind: 'last32' }`; `interface ViewState { home: string | null; period: PeriodSelection }`; `stockholmMonth(now: Date): string`; `shiftMonth(ym: string, delta: number): string`; `defaultPeriod(now: Date): PeriodSelection` (last month); `parseView(search: string, now: Date): ViewState`; `serializeView(v: ViewState): string`; `useViewState(now?: () => Date): [ViewState, (v: ViewState) => void]`.
  - `usePeriodData.ts`: `type PeriodState = { status: 'idle' } | { status: 'loading' } | { status: 'ready'; data: ApiPeriod } | { status: 'error'; error: ApiError }`; `usePeriodData(home: string | null, sel: PeriodSelection, fetcher?: typeof getPeriod): PeriodState & { retry: () => void }`; `clearPeriodMemory(): void` (tests).

- [ ] **Step 1: Write the failing view-state tests** (`src/state/viewState.test.ts`)

```ts
import { expect, test } from 'vitest'
import { defaultPeriod, parseView, serializeView, shiftMonth, stockholmMonth } from './viewState'

const now = new Date('2026-12-04T12:00:00Z')

test('month helpers', () => {
  expect(stockholmMonth(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12') // already Dec in Stockholm
  expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  expect(shiftMonth('2026-12', 1)).toBe('2027-01')
})

test('default is last month', () => {
  expect(defaultPeriod(now)).toEqual({ kind: 'month', month: '2026-11' })
})

test('parse valid URLs', () => {
  expect(parseView('?home=h1&month=2026-10', now)).toEqual({ home: 'h1', period: { kind: 'month', month: '2026-10' } })
  expect(parseView('?range=last32', now)).toEqual({ home: null, period: { kind: 'last32' } })
})

test('invalid or future months fall back to the default', () => {
  expect(parseView('?month=2027-01', now).period).toEqual({ kind: 'month', month: '2026-11' })
  expect(parseView('?month=garbage', now).period).toEqual({ kind: 'month', month: '2026-11' })
})

test('serialize round-trips', () => {
  const v = { home: 'h1', period: { kind: 'month', month: '2026-10' } } as const
  expect(serializeView(v)).toBe('?home=h1&month=2026-10')
  expect(parseView(serializeView(v), now)).toEqual(v)
  expect(serializeView({ home: null, period: { kind: 'last32' } })).toBe('?range=last32')
})
```

Run: `yarn test src/state/viewState.test.ts` → Expected: FAIL, missing module.

- [ ] **Step 2: Implement `src/state/viewState.ts`**

```ts
import { useCallback, useEffect, useState } from 'react'

export type PeriodSelection = { kind: 'month'; month: string } | { kind: 'last32' }

export interface ViewState {
  home: string | null
  period: PeriodSelection
}

const monthFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric',
  month: '2-digit',
})
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/** "YYYY-MM" of `now` in Stockholm. */
export const stockholmMonth = (now: Date): string => monthFormat.format(now)

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export const defaultPeriod = (now: Date): PeriodSelection => ({
  kind: 'month',
  month: shiftMonth(stockholmMonth(now), -1),
})

export function parseView(search: string, now: Date): ViewState {
  const q = new URLSearchParams(search)
  const home = q.get('home') || null
  if (q.get('range') === 'last32') return { home, period: { kind: 'last32' } }
  const month = q.get('month')
  if (month && MONTH.test(month) && month <= stockholmMonth(now)) {
    return { home, period: { kind: 'month', month } }
  }
  return { home, period: defaultPeriod(now) }
}

export function serializeView(v: ViewState): string {
  const q = new URLSearchParams()
  if (v.home) q.set('home', v.home)
  if (v.period.kind === 'month') q.set('month', v.period.month)
  else q.set('range', 'last32')
  return `?${q.toString()}`
}

/** View state mirrored to the URL, so reload, bookmarks and the back button work. */
export function useViewState(now: () => Date = () => new Date()): [ViewState, (v: ViewState) => void] {
  const [view, setViewState] = useState(() => parseView(window.location.search, now()))

  useEffect(() => {
    const onPop = () => setViewState(parseView(window.location.search, now()))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [now])

  const setView = useCallback((v: ViewState) => {
    setViewState(v)
    const next = serializeView(v)
    if (next !== window.location.search) window.history.pushState(null, '', next)
  }, [])

  return [view, setView]
}
```

Run: `yarn test src/state/viewState.test.ts` → Expected: `5 passed`.

- [ ] **Step 3: Write the failing client tests** (`src/api/client.test.ts`)

```ts
import { afterEach, expect, test, vi } from 'vitest'
import { getPeriod, getStatus, toApiError } from './client'
import { ApiError } from './types'

afterEach(() => vi.unstubAllGlobals())

const respond = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))

test('getStatus returns JSON', async () => {
  respond(200, { tokenConfigured: true, tokenValid: true, version: 'v' })
  expect(await getStatus()).toEqual({ tokenConfigured: true, tokenValid: true, version: 'v' })
})

test('getPeriod builds the query string', async () => {
  respond(200, {})
  await getPeriod('h 1', { kind: 'month', month: '2026-11' })
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/period?home=h+1&month=2026-11')
  await getPeriod('h1', { kind: 'last32' })
  expect(vi.mocked(fetch).mock.calls[1][0]).toBe('/api/period?home=h1&range=last32')
})

test('server error codes become ApiError codes', async () => {
  respond(401, { error: 'token_rejected' })
  await expect(getStatus()).rejects.toMatchObject({ code: 'token_rejected' })
})

test('network failure becomes server_unreachable', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  await expect(getStatus()).rejects.toMatchObject({ code: 'server_unreachable' })
})

test('toApiError keeps ApiErrors and wraps the rest', () => {
  const e = new ApiError('rate_limited')
  expect(toApiError(e)).toBe(e)
  expect(toApiError(new Error('x')).code).toBe('unknown')
})
```

Run: `yarn test src/api` → Expected: FAIL, missing module.

- [ ] **Step 4: Implement `src/api/client.ts`**

```ts
import type { PeriodSelection } from '../state/viewState'
import { ApiError, type ApiErrorCode, type ApiHome, type ApiPeriod, type ApiStatus } from './types'

const KNOWN: ApiErrorCode[] = ['token_missing', 'token_rejected', 'rate_limited', 'tibber_unreachable', 'bad_request']

async function getJson<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { headers: { Accept: 'application/json' } })
  } catch {
    throw new ApiError('server_unreachable')
  }
  if (!res.ok) {
    let code: ApiErrorCode = 'unknown'
    try {
      const body = (await res.json()) as { error?: string }
      if (body.error && (KNOWN as string[]).includes(body.error)) code = body.error as ApiErrorCode
    } catch {
      // not JSON (e.g. a reverse-proxy error page)
      code = res.status >= 500 ? 'server_unreachable' : 'unknown'
    }
    throw new ApiError(code, `HTTP ${res.status} for ${path}`)
  }
  return (await res.json()) as T
}

export const getStatus = () => getJson<ApiStatus>('/api/status')
export const getHomes = () => getJson<ApiHome[]>('/api/homes')

export function getPeriod(home: string, sel: PeriodSelection): Promise<ApiPeriod> {
  const q = new URLSearchParams({ home })
  if (sel.kind === 'month') q.set('month', sel.month)
  else q.set('range', 'last32')
  return getJson<ApiPeriod>(`/api/period?${q.toString()}`)
}

export const toApiError = (e: unknown): ApiError =>
  e instanceof ApiError ? e : new ApiError('unknown', e instanceof Error ? e.message : String(e))
```

Run: `yarn test src/api` → Expected: `5 passed`.

- [ ] **Step 5: Write the failing hook tests** (`src/state/usePeriodData.test.tsx`)

```tsx
import { beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { clearPeriodMemory, usePeriodData } from './usePeriodData'
import { ApiError } from '../api/types'
import { octoberApiPeriod } from '../test/apiFixture'

beforeEach(() => clearPeriodMemory())

const sel = { kind: 'month', month: '2026-10' } as const

test('idle without a home', () => {
  const { result } = renderHook(() => usePeriodData(null, sel, vi.fn()))
  expect(result.current.status).toBe('idle')
})

test('loads, then serves the same period from memory', async () => {
  const fetcher = vi.fn(async () => octoberApiPeriod())
  const { result, rerender } = renderHook(() => usePeriodData('h1', sel, fetcher))
  expect(result.current.status).toBe('loading')
  await waitFor(() => expect(result.current.status).toBe('ready'))
  rerender()
  renderHook(() => usePeriodData('h1', sel, fetcher))
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('error, then retry succeeds', async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new ApiError('tibber_unreachable'))
    .mockResolvedValueOnce(octoberApiPeriod())
  const { result } = renderHook(() => usePeriodData('h1', sel, fetcher))
  await waitFor(() => expect(result.current.status).toBe('error'))
  if (result.current.status === 'error') expect(result.current.error.code).toBe('tibber_unreachable')
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.status).toBe('ready'))
})
```

Run: `yarn test src/state/usePeriodData.test.tsx` → Expected: FAIL, missing module.

- [ ] **Step 6: Implement `src/state/usePeriodData.ts`**

```ts
import { useCallback, useEffect, useState } from 'react'
import { getPeriod, toApiError } from '../api/client'
import type { ApiError, ApiPeriod } from '../api/types'
import type { PeriodSelection } from './viewState'

export type PeriodState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: ApiPeriod }
  | { status: 'error'; error: ApiError }

// Periods already loaded this session, so stepping back and forth is instant.
const memory = new Map<string, ApiPeriod>()
export const clearPeriodMemory = () => memory.clear()

const keyOf = (home: string, sel: PeriodSelection) =>
  `${home}|${sel.kind === 'month' ? sel.month : 'last32'}`

export function usePeriodData(
  home: string | null,
  sel: PeriodSelection,
  fetcher: typeof getPeriod = getPeriod
): PeriodState & { retry: () => void } {
  const key = home ? keyOf(home, sel) : null
  const [state, setState] = useState<PeriodState>(() => {
    const hit = key ? memory.get(key) : undefined
    return hit ? { status: 'ready', data: hit } : { status: key ? 'loading' : 'idle' }
  })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!home || !key) {
      setState({ status: 'idle' })
      return
    }
    const hit = memory.get(key)
    if (hit) {
      setState({ status: 'ready', data: hit })
      return
    }
    let cancelled = false
    setState({ status: 'loading' })
    fetcher(home, sel).then(
      (data) => {
        memory.set(key, data)
        if (!cancelled) setState({ status: 'ready', data })
      },
      (e: unknown) => {
        if (!cancelled) setState({ status: 'error', error: toApiError(e) })
      }
    )
    return () => {
      cancelled = true
    }
    // `sel` is fully described by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, fetcher])

  const retry = useCallback(() => setAttempt((a) => a + 1), [])
  return { ...state, retry }
}
```

Run: `yarn test src/state src/api` → Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add src/api src/state
git commit -m "feat: API client, URL-backed view state and period loading hook"
```

### Task 16: Design tokens, base styles, icons and disclosure

Apply the apple-design guidance here: system font, size-specific tracking, `rem` sizing, light/dark tokens, press feedback on pointer-down, interruptible CSS transitions (no animation library), reduced-motion and reduced-transparency fallbacks.

**Files:**
- Create: `src/styles/tokens.css`, `src/styles/base.css`, `src/components/Icon.tsx`, `src/components/Disclosure.tsx`, `src/components/Disclosure.css`, `src/components/Disclosure.test.tsx`

**Interfaces:**
- Produces: CSS custom properties (`--bg`, `--surface`, `--surface-sidebar`, `--text`, `--text-secondary`, `--border`, `--accent`, `--positive`, `--positive-bg`, `--caution`, `--caution-bg`, `--chart-usage`, `--chart-1`, `--chart-2`, `--chart-3`, `--chart-grid`, `--bar-bg`, `--radius-card`, `--radius-control`, `--topbar-h`, `--ease-out`); utility classes `.button`, `.icon-button`, `.card`, `.sr-only`; `<Icon name="chevron-left" | "chevron-right" | "info" | "refresh" | "close" | "more" />`; `<Disclosure label children />`.

- [ ] **Step 1: Write `src/styles/tokens.css`**

```css
/* Colors: chart colors are from the Okabe–Ito colorblind-safe palette. */
:root {
  color-scheme: light dark;
  --font: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', sans-serif;

  --bg: #f5f5f7;
  --surface: #ffffff;
  --surface-sidebar: #ebebf0;
  --text: #1d1d1f;
  --text-secondary: #5f5f66;
  --border: rgba(0, 0, 0, 0.1);
  --accent: #0060c0;
  --positive: #1d7037;
  --positive-bg: #e6f4ea;
  --caution: #845400;
  --caution-bg: #fdf1dc;
  --bar-bg: rgba(245, 245, 247, 0.72);

  --chart-usage: #b8b8bf;
  --chart-1: #0072b2;
  --chart-2: #d55e00;
  --chart-3: #009e73;
  --chart-grid: rgba(0, 0, 0, 0.07);

  --radius-card: 1rem;
  --radius-control: 0.5rem;
  --topbar-h: 3.5rem;
  --ease-out: cubic-bezier(0.25, 1, 0.5, 1);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #000000;
    --surface: #1c1c1e;
    --surface-sidebar: #2a2a2d;
    --text: #f5f5f7;
    --text-secondary: #a8a8ae;
    --border: rgba(255, 255, 255, 0.12);
    --accent: #4aa3ff;
    --positive: #5ad384;
    --positive-bg: #0f2d1a;
    --caution: #ffb84d;
    --caution-bg: #33240a;
    --bar-bg: rgba(0, 0, 0, 0.62);

    --chart-usage: #4a4a50;
    --chart-1: #56b4e9;
    --chart-2: #e69f00;
    --chart-3: #3ccf9f;
    --chart-grid: rgba(255, 255, 255, 0.09);
  }
}

@media (prefers-contrast: more) {
  :root {
    --border: currentColor;
    --text-secondary: var(--text);
  }
}
```

- [ ] **Step 2: Write `src/styles/base.css`**

```css
*,
*::before,
*::after {
  box-sizing: border-box;
}

html {
  font: 100%/1.5 var(--font);
  -webkit-text-size-adjust: 100%;
}

body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  -webkit-font-smoothing: antialiased;
}

h1,
h2,
h3 {
  margin: 0;
  line-height: 1.2;
  letter-spacing: -0.01em;
}

p {
  margin: 0;
}

.card {
  background: var(--surface);
  border-radius: var(--radius-card);
  border: 1px solid var(--border);
  padding: 1.25rem;
}

.button,
.icon-button {
  font: inherit;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  min-height: 2.25rem;
  padding: 0 0.875rem;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.375rem;
  transition: transform 100ms ease-out, background-color 150ms ease-out;
}

.icon-button {
  width: 2.25rem;
  padding: 0;
  border-color: transparent;
  background: transparent;
}

/* Feedback on press, not on release */
.button:active:not(:disabled),
.icon-button:active:not(:disabled) {
  transform: scale(0.96);
}

.button:disabled,
.icon-button:disabled {
  opacity: 0.35;
  cursor: default;
}

:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition-property: opacity, background-color, color !important;
  }
  .button:active,
  .icon-button:active {
    transform: none;
  }
}
```

- [ ] **Step 3: Write `src/components/Icon.tsx`**

```tsx
const paths = {
  'chevron-left': ['M15 18l-6-6 6-6'],
  'chevron-right': ['M9 18l6-6-6-6'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'],
  refresh: ['M21 12a9 9 0 1 1-3-6.7L21 8', 'M21 3v5h-5'],
  close: ['M18 6L6 18', 'M6 6l12 12'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
} as const

export type IconName = keyof typeof paths

/** Simple line icon. Decorative: label the surrounding button instead. */
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false">
      {paths[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
```

- [ ] **Step 4: Write the failing disclosure test** (`src/components/Disclosure.test.tsx`)

```tsx
import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Disclosure } from './Disclosure'

test('toggles open and closed, and can be clicked again mid-way', async () => {
  render(<Disclosure label="What does this mean?">Explanation</Disclosure>)
  const button = screen.getByRole('button', { name: 'What does this mean?' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('Explanation')).toBeVisible()
  await userEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'false')
})
```

Run: `yarn test src/components/Disclosure.test.tsx` → Expected: FAIL, missing module.

- [ ] **Step 5: Implement `src/components/Disclosure.tsx` and its CSS**

```tsx
import { useId, useState, type ReactNode } from 'react'
import { Icon } from './Icon'
import './Disclosure.css'

/** Expands in place. CSS transitions start from the current height, so it can be reversed mid-way. */
export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className={`disclosure${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="disclosure-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}>
        <Icon name="info" size={18} />
        <span>{label}</span>
      </button>
      <div id={id} className="disclosure-panel" inert={!open}>
        <div className="disclosure-inner">{children}</div>
      </div>
    </div>
  )
}
```

`src/components/Disclosure.css`:

```css
.disclosure-toggle {
  font: inherit;
  font-size: 0.9375rem;
  color: var(--accent);
  background: none;
  border: 0;
  padding: 0.5rem 0;
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  cursor: pointer;
}

.disclosure-panel {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 320ms var(--ease-out),
    opacity 220ms ease-out;
}

.disclosure.is-open .disclosure-panel {
  grid-template-rows: 1fr;
  opacity: 1;
}

.disclosure-inner {
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 0.9375rem;
  line-height: 1.6;
}

.disclosure.is-open .disclosure-inner {
  padding-bottom: 0.25rem;
}

@media (prefers-reduced-motion: reduce) {
  .disclosure-panel {
    transition: opacity 150ms ease;
  }
}
```

Run: `yarn test src/components` → Expected: `1 passed`.

- [ ] **Step 6: Commit**

```bash
git add src/styles src/components
git commit -m "feat(ui): design tokens, base styles, icons and disclosure"
```

### Task 17: Top bar

**Files:**
- Create: `src/components/MonthNav.tsx`, `src/components/PeriodMenu.tsx`, `src/components/LanguageSwitch.tsx`, `src/components/HomePicker.tsx`, `src/components/TopBar.tsx`, `src/components/TopBar.css`, `src/components/TopBar.test.tsx`

**Interfaces:**
- Consumes: `useI18n`, `formatMonth`, `shiftMonth`, `PeriodSelection`, `ViewState`, `ApiHome`, `Icon`.
- Produces:
  - `<MonthNav month: string; maxMonth: string; onChange(month: string) />`, with ← / → keys, › disabled at `maxMonth`.
  - `<PeriodMenu period: PeriodSelection; lastMonth: string; onChange(p: PeriodSelection) />`, a segmented control.
  - `<LanguageSwitch />` (uses context).
  - `<HomePicker homes: ApiHome[]; value: string; onChange(id: string) />`, which renders nothing for fewer than 2 homes.
  - `<TopBar homes: ApiHome[]; view: ViewState; homeId: string | null; maxMonth: string; onViewChange(v: ViewState); onOpenAbout() />`.

- [ ] **Step 1: Write the failing tests** (`src/components/TopBar.test.tsx`)

```tsx
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LanguageProvider } from '../i18n'
import { TopBar } from './TopBar'
import { MonthNav } from './MonthNav'

const wrap = (ui: React.ReactNode) => render(<LanguageProvider initial="en">{ui}</LanguageProvider>)

test('month navigation with buttons and keys', async () => {
  const onChange = vi.fn()
  wrap(<MonthNav month="2026-11" maxMonth="2026-12" onChange={onChange} />)
  expect(screen.getByText('November 2026')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Previous month' }))
  expect(onChange).toHaveBeenLastCalledWith('2026-10')
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(onChange).toHaveBeenLastCalledWith('2026-12')
})

test('next is disabled on the newest month', () => {
  const onChange = vi.fn()
  wrap(<MonthNav month="2026-12" maxMonth="2026-12" onChange={onChange} />)
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled()
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(onChange).not.toHaveBeenCalled()
})

test('top bar switches period and language, hides home picker for one home', async () => {
  const onViewChange = vi.fn()
  wrap(
    <TopBar
      homes={[{ id: 'h1', address: 'A', priceArea: 'SE3', gridArea: 'X' }]}
      homeId="h1"
      view={{ home: 'h1', period: { kind: 'month', month: '2026-11' } }}
      maxMonth="2026-12"
      onViewChange={onViewChange}
      onOpenAbout={() => {}}
    />
  )
  expect(screen.queryByLabelText('Home')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Last 32 days' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h1', period: { kind: 'last32' } })
  await userEvent.click(screen.getByRole('button', { name: 'SV' }))
  expect(screen.getByRole('button', { name: 'Senaste 32 dagarna' })).toBeInTheDocument()
})

test('home picker appears with several homes', async () => {
  const onViewChange = vi.fn()
  wrap(
    <TopBar
      homes={[
        { id: 'h1', address: 'Storgatan 1', priceArea: 'SE3', gridArea: 'X' },
        { id: 'h2', address: 'Sommarstugan', priceArea: 'SE2', gridArea: 'Y' },
      ]}
      homeId="h1"
      view={{ home: 'h1', period: { kind: 'last32' } }}
      maxMonth="2026-12"
      onViewChange={onViewChange}
      onOpenAbout={() => {}}
    />
  )
  await userEvent.selectOptions(screen.getByLabelText('Home'), 'h2')
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h2', period: { kind: 'last32' } })
})
```

Run: `yarn test src/components/TopBar.test.tsx` → Expected: FAIL, missing modules.

- [ ] **Step 2: Implement the pieces**

`src/components/MonthNav.tsx`:

```tsx
import { useEffect } from 'react'
import { useI18n } from '../i18n'
import { formatMonth } from '../i18n/format'
import { shiftMonth } from '../state/viewState'
import { Icon } from './Icon'

export function MonthNav(props: { month: string; maxMonth: string; onChange: (m: string) => void }) {
  const { month, maxMonth, onChange } = props
  const { t, lang } = useI18n()
  const atMax = month >= maxMonth

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, select, textarea, [role="dialog"]')) return
      if (e.key === 'ArrowLeft') onChange(shiftMonth(month, -1))
      if (e.key === 'ArrowRight' && !atMax) onChange(shiftMonth(month, 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [month, atMax, onChange])

  return (
    <div className="month-nav">
      <button type="button" className="icon-button" aria-label={t('nav.previousMonth')} onClick={() => onChange(shiftMonth(month, -1))}>
        <Icon name="chevron-left" />
      </button>
      <span className="month-nav-label" aria-live="polite">
        {formatMonth(month, lang)}
      </span>
      <button type="button" className="icon-button" aria-label={t('nav.nextMonth')} disabled={atMax} onClick={() => onChange(shiftMonth(month, 1))}>
        <Icon name="chevron-right" />
      </button>
    </div>
  )
}
```

`src/components/PeriodMenu.tsx`:

```tsx
import { useI18n } from '../i18n'
import type { PeriodSelection } from '../state/viewState'

export function PeriodMenu(props: {
  period: PeriodSelection
  lastMonth: string
  onChange: (p: PeriodSelection) => void
}) {
  const { t } = useI18n()
  const isMonth = props.period.kind === 'month'
  return (
    <div className="segmented" role="group" aria-label={t('period.label')}>
      <button type="button" aria-pressed={isMonth} onClick={() => !isMonth && props.onChange({ kind: 'month', month: props.lastMonth })}>
        {t('period.month')}
      </button>
      <button type="button" aria-pressed={!isMonth} onClick={() => isMonth && props.onChange({ kind: 'last32' })}>
        {t('period.last32')}
      </button>
    </div>
  )
}
```

`src/components/LanguageSwitch.tsx`:

```tsx
import { useI18n, type Lang } from '../i18n'

export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n()
  return (
    <div className="segmented segmented-small" role="group" aria-label={t('language.label')}>
      {(['en', 'sv'] as Lang[]).map((l) => (
        <button key={l} type="button" aria-pressed={lang === l} onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  )
}
```

`src/components/HomePicker.tsx`:

```tsx
import { useI18n } from '../i18n'
import type { ApiHome } from '../api/types'

export function HomePicker(props: { homes: ApiHome[]; value: string; onChange: (id: string) => void }) {
  const { t } = useI18n()
  if (props.homes.length < 2) return null
  return (
    <label className="home-picker">
      <span className="sr-only">{t('home.label')}</span>
      <select aria-label={t('home.label')} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.homes.map((h) => (
          <option key={h.id} value={h.id}>
            {h.address || h.id}
          </option>
        ))}
      </select>
    </label>
  )
}
```

(`aria-label` and the hidden span both name the field; keep both so it works with every screen reader.)

`src/components/TopBar.tsx`:

```tsx
import { useState } from 'react'
import { useI18n } from '../i18n'
import type { ApiHome } from '../api/types'
import { shiftMonth, type ViewState } from '../state/viewState'
import { HomePicker } from './HomePicker'
import { Icon } from './Icon'
import { LanguageSwitch } from './LanguageSwitch'
import { MonthNav } from './MonthNav'
import { PeriodMenu } from './PeriodMenu'
import './TopBar.css'

export function TopBar(props: {
  homes: ApiHome[]
  homeId: string | null
  view: ViewState
  maxMonth: string
  onViewChange: (v: ViewState) => void
  onOpenAbout: () => void
}) {
  const { t } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const { view, onViewChange } = props
  const lastMonth = view.period.kind === 'month' ? view.period.month : shiftMonth(props.maxMonth, -1)

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <h1 className="topbar-title">{t('app.name')}</h1>

        <div className="topbar-center">
          {view.period.kind === 'month' ? (
            <MonthNav
              month={view.period.month}
              maxMonth={props.maxMonth}
              onChange={(month) => onViewChange({ ...view, period: { kind: 'month', month } })}
            />
          ) : (
            <span className="month-nav-label">{t('period.last32')}</span>
          )}
        </div>

        <button
          type="button"
          className="icon-button topbar-more"
          aria-label={t('nav.more')}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}>
          <Icon name="more" />
        </button>

        <div className={`topbar-controls${menuOpen ? ' is-open' : ''}`}>
          {props.homeId && (
            <HomePicker homes={props.homes} value={props.homeId} onChange={(home) => onViewChange({ ...view, home })} />
          )}
          <PeriodMenu period={view.period} lastMonth={lastMonth} onChange={(period) => onViewChange({ ...view, period })} />
          <LanguageSwitch />
          <button type="button" className="button" onClick={props.onOpenAbout}>
            {t('about.open')}
          </button>
        </div>
      </div>
    </header>
  )
}
```

`src/components/TopBar.css`:

```css
.topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bar-bg);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  border-bottom: 1px solid var(--border);
}

.topbar-inner {
  max-width: 80rem;
  margin: 0 auto;
  min-height: var(--topbar-h);
  padding: 0.5rem 1rem;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.topbar-title {
  font-size: 1.0625rem;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.topbar-center {
  flex: 1;
  display: flex;
  justify-content: center;
}

.month-nav {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}

.month-nav-label {
  font-weight: 600;
  min-width: 9.5rem;
  text-align: center;
}

.topbar-controls {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.topbar-more {
  display: none;
}

.segmented {
  display: inline-flex;
  background: var(--border);
  border-radius: var(--radius-control);
  padding: 2px;
}

.segmented button {
  font: inherit;
  font-size: 0.875rem;
  color: var(--text);
  background: transparent;
  border: 0;
  border-radius: calc(var(--radius-control) - 2px);
  padding: 0.3rem 0.75rem;
  cursor: pointer;
  transition: background-color 150ms ease-out;
}

.segmented button[aria-pressed='true'] {
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}

.home-picker select {
  font: inherit;
  font-size: 0.875rem;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  padding: 0.35rem 0.5rem;
  max-width: 12rem;
}

@media (max-width: 899px) {
  .topbar-more {
    display: inline-flex;
  }
  .topbar-center {
    order: 3;
    flex-basis: 100%;
  }
  .topbar-title {
    flex: 1;
  }
  .topbar-controls {
    display: none;
    order: 4;
    flex-basis: 100%;
    flex-wrap: wrap;
    padding-bottom: 0.25rem;
  }
  .topbar-controls.is-open {
    display: flex;
  }
}

@media (prefers-reduced-transparency: reduce) {
  .topbar {
    background: var(--bg);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}
```

- [ ] **Step 3: Run the tests**

Run: `yarn test src/components` → Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add src/components
git commit -m "feat(ui): top bar with month navigation, period, language and home picker"
```

### Task 18: Sidebar with verdict and key numbers

**Files:**
- Create: `src/components/Sidebar.tsx`, `src/components/Sidebar.css`, `src/components/Sidebar.test.tsx`

**Interfaces:**
- Consumes: `Summary` (Task 6), formatters, `PeriodSelection`.
- Produces: `<Sidebar summary: Summary; period: PeriodSelection; partial: boolean />`.

- [ ] **Step 1: Write the failing tests** (`src/components/Sidebar.test.tsx`)

```tsx
import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LanguageProvider } from '../i18n'
import { Sidebar } from './Sidebar'
import type { Summary } from '../calc/summary'

const base: Summary = {
  aggregation: { days: [], totalConsumption: 0, weightedAverage: 1 },
  verdict: {
    kind: 'saved', consumption: 612, totalCost: 685, potentialCost: 899, difference: 214,
    percent: 23.8, avgPrice: 1.12, areaAvgPrice: 1.47,
  },
  hourly: { consumption: [], profile: [], meanPrice: [] },
  daysCovered: 30,
  expectedDays: 30,
}

const nb = (s: string) => new RegExp(s.replace(/ /g, '[\\s\\u00a0\\u202f]'))
const show = (s: Summary, lang: 'en' | 'sv' = 'en') =>
  render(
    <LanguageProvider initial={lang}>
      <Sidebar summary={s} period={{ kind: 'month', month: '2026-11' }} partial={false} />
    </LanguageProvider>
  )

test('saved verdict and the four numbers', () => {
  show(base)
  expect(screen.getByRole('heading', { name: nb('You saved 214 kr') })).toBeInTheDocument()
  expect(screen.getByText(nb('24% less than a monthly-average contract'))).toBeInTheDocument()
  expect(screen.getByText(nb('612 kWh'))).toBeInTheDocument()
  expect(screen.getByText(nb('1.12 kr/kWh'))).toBeInTheDocument()
  expect(screen.getByText(nb('1.47 kr/kWh'))).toBeInTheDocument()
  expect(screen.getByText(nb('685 kr'))).toBeInTheDocument()
  expect(screen.queryByText(/Based on/)).not.toBeInTheDocument()
})

test('cost-more verdict is neutral, not alarming', () => {
  show({ ...base, verdict: { ...base.verdict, kind: 'cost-more', difference: -52, percent: -6 } })
  const heading = screen.getByRole('heading', { name: nb('Hourly metering cost you 52 kr more') })
  expect(heading.closest('.verdict')).toHaveClass('verdict-caution')
})

test('unavailable verdict still shows own numbers', () => {
  show({ ...base, verdict: { ...base.verdict, kind: 'unavailable', potentialCost: null, difference: null, percent: null, areaAvgPrice: null } })
  expect(screen.getByRole('heading', { name: 'Comparison not available yet' })).toBeInTheDocument()
  expect(screen.getByText(nb('612 kWh'))).toBeInTheDocument()
  expect(screen.getByText('–')).toBeInTheDocument() // area price placeholder
})

test('coverage note when days are missing, in Swedish', () => {
  show({ ...base, daysCovered: 27 }, 'sv')
  expect(screen.getByText('Baserat på 27 av 30 dagar')).toBeInTheDocument()
})
```

Run: `yarn test src/components/Sidebar.test.tsx` → Expected: FAIL, missing module.

- [ ] **Step 2: Implement `src/components/Sidebar.tsx`**

```tsx
import { useI18n } from '../i18n'
import { formatKr, formatKwh, formatPercent, formatPrice } from '../i18n/format'
import type { Summary } from '../calc/summary'
import type { PeriodSelection } from '../state/viewState'
import './Sidebar.css'

export function Sidebar({ summary }: { summary: Summary; period: PeriodSelection; partial: boolean }) {
  const { t, lang } = useI18n()
  const v = summary.verdict

  let heading: string
  let detail: string
  let tone: string
  switch (v.kind) {
    case 'saved':
      heading = t('verdict.saved', { amount: formatKr(v.difference ?? 0, lang) })
      detail = t('verdict.savedDetail', { percent: formatPercent(v.percent ?? 0, lang) })
      tone = 'verdict-positive'
      break
    case 'cost-more':
      heading = t('verdict.costMore', { amount: formatKr(Math.abs(v.difference ?? 0), lang) })
      detail = t('verdict.costMoreDetail', { percent: formatPercent(Math.abs(v.percent ?? 0), lang) })
      tone = 'verdict-caution'
      break
    default:
      heading = t('verdict.unavailable')
      detail = t('verdict.unavailableDetail')
      tone = 'verdict-neutral'
  }

  const metrics: [string, string][] = [
    [t('metrics.used'), formatKwh(v.consumption, lang)],
    [t('metrics.yourPrice'), v.avgPrice != null ? formatPrice(v.avgPrice, lang) : '–'],
    [t('metrics.areaPrice'), v.areaAvgPrice != null ? formatPrice(v.areaAvgPrice, lang) : '–'],
    [t('metrics.totalCost'), formatKr(v.totalCost, lang)],
  ]

  return (
    <div className="sidebar">
      <section className={`verdict ${tone}`} aria-live="polite">
        <h2 className="verdict-heading">{heading}</h2>
        <p className="verdict-detail">{detail}</p>
      </section>

      <dl className="metrics">
        {metrics.map(([label, value]) => (
          <div key={label} className="metric">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <div className="sidebar-notes">
        {summary.daysCovered < summary.expectedDays && (
          <p>{t('metrics.coverage', { covered: summary.daysCovered, expected: summary.expectedDays })}</p>
        )}
        <p>{t('metrics.vatNote')}</p>
      </div>
    </div>
  )
}
```

`src/components/Sidebar.css`:

```css
.sidebar {
  background: var(--surface-sidebar);
  border-radius: var(--radius-card);
  padding: 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.verdict-heading {
  font-size: clamp(1.75rem, 1.2rem + 1.6vw, 2.25rem);
  line-height: 1.08;
  letter-spacing: -0.02em;
  font-weight: 700;
}

.verdict-detail {
  margin-top: 0.5rem;
  color: var(--text-secondary);
}

.verdict-positive .verdict-heading {
  color: var(--positive);
}

.verdict-caution .verdict-heading {
  color: var(--caution);
}

.metrics {
  margin: 0;
  display: grid;
  gap: 0.75rem;
}

.metric {
  background: var(--surface);
  border-radius: calc(var(--radius-card) - 0.25rem);
  padding: 0.75rem 1rem;
}

.metric dt {
  font-size: 0.8125rem;
  color: var(--text-secondary);
  letter-spacing: 0.01em;
}

.metric dd {
  margin: 0.125rem 0 0;
  font-size: 1.25rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
}

.sidebar-notes {
  font-size: 0.8125rem;
  color: var(--text-secondary);
  display: grid;
  gap: 0.25rem;
}

@media (max-width: 899px) {
  .metrics {
    grid-template-columns: 1fr 1fr;
  }
}
```

- [ ] **Step 3: Run the tests**

Run: `yarn test src/components/Sidebar.test.tsx` → Expected: `4 passed`. (24% comes from 23.8 rounded; the test expects that.)

- [ ] **Step 4: Commit**

```bash
git add src/components
git commit -m "feat(ui): sidebar with verdict, key numbers and coverage note"
```

### Task 19: Charts

**Files:**
- Create: `src/components/chartColors.ts`, `src/components/chartData.ts`, `src/components/chartData.test.ts`, `src/components/ChartCard.tsx`, `src/components/ChartCard.css`, `src/components/DailyChart.tsx`, `src/components/HourlyChart.tsx`

**Interfaces:**
- Consumes: `Day`, `Summary['hourly']`, `formatDayLabel`, `MessageKey`/`t`.
- Produces:
  - `chartColors.ts`: `ChartColors { usage; line1; line2; line3; grid; text }`, `useChartColors(): ChartColors`, `prefersReducedMotion(): boolean`.
  - `chartData.ts` (pure, tested): `dailyChartData(days: Day[], colors: ChartColors, t, lang)`, `hourlyChartData(hourly, colors, t)`, both returning `ChartData<'bar' | 'line'>`.
  - `<ChartCard title explain children />`, `<DailyChart days />`, `<HourlyChart hourly />`.

- [ ] **Step 1: Write the failing chart-data tests** (`src/components/chartData.test.ts`)

```ts
import { expect, test } from 'vitest'
import { dailyChartData, hourlyChartData } from './chartData'
import { translate } from '../i18n'
import type { Day } from '../calc/types'

const colors = { usage: 'u', line1: 'a', line2: 'b', line3: 'c', grid: 'g', text: 't' }
const t = (k: Parameters<typeof translate>[1]) => translate('en', k)

const day: Day = {
  startTime: new Date('2026-11-02T23:00:00Z'),
  endTime: new Date('2026-11-03T22:00:00Z'),
  consumption: 20,
  totalCost: 24,
  actualKwhPrice: 1.2,
  potentialCost: 30,
  pricePeak: 2,
  priceTrough: 0.5,
}

test('daily: usage bars plus your price and monthly-contract price lines', () => {
  const d = dailyChartData([day], colors, t, 'en')
  expect(d.labels).toEqual(['3 Nov'])
  expect(d.datasets.map((s) => s.label)).toEqual([
    'Usage (kWh)',
    'Your price (kr/kWh)',
    'Monthly contract price (kr/kWh)',
  ])
  expect(d.datasets[0].data).toEqual([20])
  expect(d.datasets[1].data).toEqual([1.2])
  expect(d.datasets[2].data).toEqual([1.5])
})

test('hourly: 24 labels, bars, profile line and mean price line', () => {
  const zeros = Array.from({ length: 24 }, () => 0)
  const d = hourlyChartData({ consumption: zeros, profile: zeros, meanPrice: zeros.map(() => null) }, colors, t)
  expect(d.labels).toHaveLength(24)
  expect(d.labels?.[0]).toBe('00')
  expect(d.datasets).toHaveLength(3)
})
```

Run: `yarn test src/components/chartData.test.ts` → Expected: FAIL, missing module.

- [ ] **Step 2: Implement `src/components/chartColors.ts`**

```ts
import { useEffect, useState } from 'react'

export interface ChartColors {
  usage: string
  line1: string
  line2: string
  line3: string
  grid: string
  text: string
}

const FALLBACK: ChartColors = {
  usage: '#b8b8bf', line1: '#0072b2', line2: '#d55e00', line3: '#009e73', grid: 'rgba(0,0,0,0.07)', text: '#5f5f66',
}

function read(): ChartColors {
  if (typeof window === 'undefined') return FALLBACK
  const s = getComputedStyle(document.documentElement)
  const v = (name: string, fb: string) => s.getPropertyValue(name).trim() || fb
  return {
    usage: v('--chart-usage', FALLBACK.usage),
    line1: v('--chart-1', FALLBACK.line1),
    line2: v('--chart-2', FALLBACK.line2),
    line3: v('--chart-3', FALLBACK.line3),
    grid: v('--chart-grid', FALLBACK.grid),
    text: v('--text-secondary', FALLBACK.text),
  }
}

/** Chart colors from the CSS tokens, refreshed when light/dark mode changes. */
export function useChartColors(): ChartColors {
  const [colors, setColors] = useState(read)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setColors(read())
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return colors
}

export const prefersReducedMotion = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
```

- [ ] **Step 3: Implement `src/components/chartData.ts`**

```ts
import type { ChartData } from 'chart.js'
import type { Day } from '../calc/types'
import type { Summary } from '../calc/summary'
import type { Lang, MessageKey } from '../i18n'
import { formatDayLabel } from '../i18n/format'
import type { ChartColors } from './chartColors'

type T = (key: MessageKey) => string
type Mixed = ChartData<'bar' | 'line', (number | null)[], string>

const line = (label: string, data: (number | null)[], color: string, yAxisID: string) => ({
  type: 'line' as const,
  label,
  data,
  yAxisID,
  borderColor: color,
  backgroundColor: color,
  borderWidth: 2,
  pointRadius: 0,
  pointHoverRadius: 4,
  tension: 0.25,
  spanGaps: true,
})

export function dailyChartData(days: Day[], c: ChartColors, t: T, lang: Lang): Mixed {
  return {
    labels: days.map((d) => formatDayLabel(d.startTime, lang)),
    datasets: [
      {
        type: 'bar' as const,
        label: t('chart.daily.usage'),
        data: days.map((d) => d.consumption),
        yAxisID: 'kwh',
        backgroundColor: c.usage,
        borderRadius: 4,
        order: 2,
      },
      { ...line(t('chart.daily.yourPrice'), days.map((d) => d.actualKwhPrice), c.line1, 'price'), order: 1 },
      {
        ...line(
          t('chart.daily.monthlyPrice'),
          days.map((d) => (d.consumption > 0 ? d.potentialCost / d.consumption : null)),
          c.line2,
          'price'
        ),
        borderDash: [6, 4],
        order: 1,
      },
    ],
  }
}

export function hourlyChartData(h: Summary['hourly'], c: ChartColors, t: T): Mixed {
  return {
    labels: Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')),
    datasets: [
      {
        type: 'bar' as const,
        label: t('chart.hourly.yours'),
        data: h.consumption,
        yAxisID: 'share',
        backgroundColor: c.usage,
        borderRadius: 3,
        order: 2,
      },
      { ...line(t('chart.hourly.average'), h.profile, c.line1, 'share'), order: 1 },
      { ...line(t('chart.hourly.price'), h.meanPrice, c.line3, 'price'), order: 1 },
    ],
  }
}
```

Run: `yarn test src/components/chartData.test.ts` → Expected: `2 passed`.

- [ ] **Step 4: Implement the chart components**

`src/components/ChartCard.tsx`:

```tsx
import type { ReactNode } from 'react'
import { useI18n } from '../i18n'
import { Disclosure } from './Disclosure'
import './ChartCard.css'

export function ChartCard(props: { title: string; explain: string; children: ReactNode }) {
  const { t } = useI18n()
  return (
    <section className="card chart-card">
      <h2 className="chart-card-title">{props.title}</h2>
      <div className="chart-card-canvas">{props.children}</div>
      <Disclosure label={t('explain.toggle')}>
        <p>{props.explain}</p>
      </Disclosure>
    </section>
  )
}
```

`src/components/ChartCard.css`:

```css
.chart-card {
  display: grid;
  gap: 0.75rem;
}

.chart-card-title {
  font-size: 1.125rem;
  font-weight: 600;
}

.chart-card-canvas {
  position: relative;
  height: 18rem;
}

@media (max-width: 899px) {
  .chart-card-canvas {
    height: 15rem;
  }
}
```

`src/components/DailyChart.tsx`:

```tsx
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LineElement, LinearScale, PointElement, Tooltip } from 'chart.js'
import { Chart } from 'react-chartjs-2'
import type { Day } from '../calc/types'
import { useI18n } from '../i18n'
import { formatNumber } from '../i18n/format'
import { dailyChartData } from './chartData'
import { prefersReducedMotion, useChartColors } from './chartColors'

ChartJS.register(BarElement, CategoryScale, Legend, LineElement, LinearScale, PointElement, Tooltip)

export function DailyChart({ days }: { days: Day[] }) {
  const { t, lang } = useI18n()
  const c = useChartColors()
  return (
    <Chart
      type="bar"
      aria-label={t('chart.daily.title')}
      role="img"
      data={dailyChartData(days, c, t, lang)}
      options={{
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 400 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { color: c.text, usePointStyle: true, boxWidth: 8 } },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${formatNumber(Number(ctx.parsed.y), lang, ctx.dataset.yAxisID === 'kwh' ? 1 : 2)}`,
            },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: c.text, maxRotation: 0, autoSkipPadding: 12 } },
          kwh: { position: 'left', beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text }, title: { display: true, text: 'kWh', color: c.text } },
          price: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { color: c.text }, title: { display: true, text: 'kr/kWh', color: c.text } },
        },
      }}
    />
  )
}
```

`src/components/HourlyChart.tsx`:

```tsx
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LineElement, LinearScale, PointElement, Tooltip } from 'chart.js'
import { Chart } from 'react-chartjs-2'
import type { Summary } from '../calc/summary'
import { useI18n } from '../i18n'
import { formatNumber } from '../i18n/format'
import { hourlyChartData } from './chartData'
import { prefersReducedMotion, useChartColors } from './chartColors'

ChartJS.register(BarElement, CategoryScale, Legend, LineElement, LinearScale, PointElement, Tooltip)

export function HourlyChart({ hourly }: { hourly: Summary['hourly'] }) {
  const { t, lang } = useI18n()
  const c = useChartColors()
  return (
    <Chart
      type="bar"
      aria-label={t('chart.hourly.title')}
      role="img"
      data={hourlyChartData(hourly, c, t)}
      options={{
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 400 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { color: c.text, usePointStyle: true, boxWidth: 8 } },
          tooltip: {
            callbacks: {
              label: (ctx) =>
                `${ctx.dataset.label}: ${formatNumber(Number(ctx.parsed.y), lang, ctx.dataset.yAxisID === 'share' ? 1 : 2)}`,
            },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: c.text, maxRotation: 0, autoSkipPadding: 8 } },
          share: { position: 'left', beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text }, title: { display: true, text: '%', color: c.text } },
          price: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { color: c.text }, title: { display: true, text: 'kr/kWh', color: c.text } },
        },
      }}
    />
  )
}
```

- [ ] **Step 5: Type-check and test**

Run: `yarn tsc -p . && yarn test src/components`
Expected: no type errors, all pass. If Chart.js typings reject a mixed `type` dataset, type the data as `ChartData<'bar', (number | null)[], string>` and cast the line datasets with `as unknown as ChartDataset<'bar', (number | null)[]>`. This is the documented react-chartjs-2 pattern for mixed charts.

- [ ] **Step 6: Commit**

```bash
git add src/components
git commit -m "feat(ui): day-by-day and hour-of-day charts with theme-aware colors"
```

### Task 20: Setup screen, About panel, state views and crash fallback

**Files:**
- Create: `src/components/SetupScreen.tsx`, `src/components/AboutPanel.tsx`, `src/components/AboutPanel.css`, `src/components/StateViews.tsx`, `src/components/StateViews.css`, `src/components/ErrorBoundary.tsx`, `src/components/screens.test.tsx`

**Interfaces:**
- Produces: `<SetupScreen reason: 'missing' | 'rejected' />`; `<AboutPanel open: boolean; version: string; onClose() />`; `<LoadingView />`, `<EmptyView messageKey: MessageKey />`, `<ErrorView error: ApiError; onRetry() />`; `<ErrorBoundary>` (class component, uses `translate` directly because it sits outside the language provider).

- [ ] **Step 1: Write the failing tests** (`src/components/screens.test.tsx`)

```tsx
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LanguageProvider } from '../i18n'
import { SetupScreen } from './SetupScreen'
import { AboutPanel } from './AboutPanel'
import { EmptyView, ErrorView, LoadingView } from './StateViews'
import { ErrorBoundary } from './ErrorBoundary'
import { ApiError } from '../api/types'

const wrap = (ui: React.ReactNode) => render(<LanguageProvider initial="en">{ui}</LanguageProvider>)

test('setup screen explains how to add the token, without an input', () => {
  wrap(<SetupScreen reason="rejected" />)
  expect(screen.getByRole('heading', { name: 'Connect your Tibber account' })).toBeInTheDocument()
  expect(screen.getByText(/was rejected/)).toBeInTheDocument()
  expect(screen.getByText(/TIBBER_TOKEN/)).toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

test('about panel closes with Escape and the close button', async () => {
  const onClose = vi.fn()
  wrap(<AboutPanel open version="v1.2" onClose={onClose} />)
  expect(screen.getByRole('dialog', { name: 'About Off-peak' })).toBeInTheDocument()
  expect(screen.getByText('Version v1.2')).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(onClose).toHaveBeenCalledTimes(2)
})

test('error view maps codes to messages and retries', async () => {
  const onRetry = vi.fn()
  wrap(<ErrorView error={new ApiError('rate_limited')} onRetry={onRetry} />)
  expect(screen.getByText('Tibber is busy right now. Try again in a minute.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(onRetry).toHaveBeenCalled()
})

test('loading and empty views', () => {
  wrap(<><LoadingView /><EmptyView messageKey="state.empty" /></>)
  expect(screen.getByText('Loading your data…')).toBeInTheDocument()
  expect(screen.getByText('No usage recorded for this period yet.')).toBeInTheDocument()
})

test('error boundary shows a reload panel instead of a blank page', () => {
  const Boom = () => {
    throw new Error('boom')
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  render(<ErrorBoundary><Boom /></ErrorBoundary>)
  expect(screen.getByRole('button', { name: /Reload|Ladda om/ })).toBeInTheDocument()
})
```

Run: `yarn test src/components/screens.test.tsx` → Expected: FAIL, missing modules.

- [ ] **Step 2: Implement the components**

`src/components/SetupScreen.tsx`:

```tsx
import { useI18n } from '../i18n'

export function SetupScreen({ reason }: { reason: 'missing' | 'rejected' }) {
  const { t } = useI18n()
  return (
    <main className="state-view">
      <div className="card state-card setup">
        <h2>{t('setup.title')}</h2>
        <p>{t(reason === 'missing' ? 'setup.missing' : 'setup.rejected')}</p>
        <ol>
          <li>{t('setup.step1')}</li>
          <li>{t('setup.step2')}</li>
          <li><code>{t('setup.step3')}</code></li>
          <li>{t('setup.step4')}</li>
        </ol>
        <p className="state-note">{t('setup.note')}</p>
      </div>
    </main>
  )
}
```

`src/components/StateViews.tsx`:

```tsx
import { useI18n, type MessageKey } from '../i18n'
import type { ApiError, ApiErrorCode } from '../api/types'
import { Icon } from './Icon'
import './StateViews.css'

export function LoadingView() {
  const { t } = useI18n()
  return (
    <div className="layout" aria-busy="true">
      <p className="sr-only" role="status">{t('state.loading')}</p>
      <div className="skeleton skeleton-sidebar" />
      <div className="layout-main">
        <div className="skeleton skeleton-chart" />
        <div className="skeleton skeleton-chart" />
      </div>
    </div>
  )
}

export function EmptyView({ messageKey }: { messageKey: MessageKey }) {
  const { t } = useI18n()
  return (
    <div className="state-view">
      <div className="card state-card"><p>{t(messageKey)}</p></div>
    </div>
  )
}

const errorKey: Record<ApiErrorCode, MessageKey> = {
  token_missing: 'setup.missing',
  token_rejected: 'setup.rejected',
  rate_limited: 'error.rateLimited',
  tibber_unreachable: 'error.tibber',
  server_unreachable: 'error.server',
  bad_request: 'error.crash',
  unknown: 'error.tibber',
}

export function ErrorView({ error, onRetry }: { error: ApiError; onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <div className="state-view" role="alert">
      <div className="card state-card">
        <p>{t(errorKey[error.code])}</p>
        <button type="button" className="button" onClick={onRetry}>
          <Icon name="refresh" size={18} />
          {t('error.retry')}
        </button>
      </div>
    </div>
  )
}
```

`src/components/StateViews.css`:

```css
.state-view {
  display: grid;
  place-items: center;
  padding: 3rem 1rem;
}

.state-card {
  max-width: 34rem;
  display: grid;
  gap: 1rem;
  justify-items: start;
}

.setup ol {
  margin: 0;
  padding-left: 1.25rem;
  display: grid;
  gap: 0.5rem;
}

.setup code {
  font-size: 0.9em;
}

.state-note {
  color: var(--text-secondary);
  font-size: 0.875rem;
}

.skeleton {
  background: var(--surface);
  border-radius: var(--radius-card);
  border: 1px solid var(--border);
  animation: pulse 1.6s ease-in-out infinite;
}

.skeleton-sidebar {
  min-height: 22rem;
}

.skeleton-chart {
  min-height: 20rem;
}

@keyframes pulse {
  50% {
    opacity: 0.55;
  }
}

@media (prefers-reduced-motion: reduce) {
  .skeleton {
    animation: none;
  }
}
```

`src/components/AboutPanel.tsx`:

```tsx
import { useEffect, useRef } from 'react'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import './AboutPanel.css'

/** Side sheet that enters and leaves along the same path (from the right). */
export function AboutPanel({ open, version, onClose }: { open: boolean; version: string; onClose: () => void }) {
  const { t } = useI18n()
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <div className={`about${open ? ' is-open' : ''}`} inert={!open} aria-hidden={!open}>
      <div className="about-scrim" onClick={onClose} />
      <div className="about-sheet" role="dialog" aria-modal="true" aria-labelledby="about-title">
        <div className="about-header">
          <h2 id="about-title">{t('about.title')}</h2>
          <button ref={closeRef} type="button" className="icon-button" aria-label={t('about.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <p>{t('about.body1')}</p>
        <p>{t('about.body2')}</p>
        <p>{t('about.sources')}</p>
        <p className="about-meta">{t('about.license')}</p>
        <p className="about-meta">{t('about.version', { version })}</p>
      </div>
    </div>
  )
}
```

`src/components/AboutPanel.css`:

```css
.about {
  position: fixed;
  inset: 0;
  z-index: 20;
  pointer-events: none;
}

.about.is-open {
  pointer-events: auto;
}

.about-scrim {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.32);
  opacity: 0;
  transition: opacity 250ms ease-out;
}

.about-sheet {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(26rem, 100%);
  background: var(--surface);
  border-left: 1px solid var(--border);
  padding: 1.25rem 1.5rem;
  display: grid;
  align-content: start;
  gap: 1rem;
  line-height: 1.6;
  transform: translateX(100%);
  transition: transform 350ms var(--ease-out);
  overflow-y: auto;
}

.about.is-open .about-scrim {
  opacity: 1;
}

.about.is-open .about-sheet {
  transform: none;
}

.about-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.about-meta {
  color: var(--text-secondary);
  font-size: 0.875rem;
}

@media (prefers-reduced-motion: reduce) {
  .about-sheet {
    transform: none;
    opacity: 0;
    transition: opacity 200ms ease;
  }
  .about.is-open .about-sheet {
    opacity: 1;
  }
}
```

`src/components/ErrorBoundary.tsx`:

```tsx
import { Component, type ReactNode } from 'react'
import { detectLanguage, readStoredLanguage, translate } from '../i18n'

/** Last line of defence: a reload panel instead of a blank white page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('Off-peak crashed:', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    const lang = detectLanguage(readStoredLanguage(), navigator.languages ?? [])
    return (
      <div className="state-view" role="alert">
        <div className="card state-card">
          <p>{translate(lang, 'error.crash')}</p>
          <button type="button" className="button" onClick={() => window.location.reload()}>
            {translate(lang, 'error.reload')}
          </button>
        </div>
      </div>
    )
  }
}
```

- [ ] **Step 3: Run the tests**

Run: `yarn test src/components` → Expected: all pass.

- [ ] **Step 4: Commit**

```bash
git add src/components
git commit -m "feat(ui): setup screen, about panel, loading/empty/error views and crash fallback"
```

### Task 21: Assemble the app and the responsive layout

**Files:**
- Replace: `src/App.tsx`, `src/App.test.tsx`, `src/main.tsx`
- Create: `src/App.css`

**Interfaces:**
- Consumes: everything from Tasks 14–20.
- Produces: `App({ now?: () => Date })`, the full screen flow: status → setup, or homes → period → sidebar + charts.

- [ ] **Step 1: Write the failing app tests** (`src/App.test.tsx`)

```tsx
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import App from './App'
import { LanguageProvider } from './i18n'
import { clearPeriodMemory } from './state/usePeriodData'
import { octoberApiPeriod } from './test/apiFixture'

vi.mock('react-chartjs-2', () => ({ Chart: () => <div data-testid="chart" /> }))

const now = () => new Date('2026-11-15T12:00:00Z')

function mockApi(routes: Record<string, [number, unknown]>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.split('?')[0]
      const [status, body] = routes[path] ?? [404, { error: 'not_found' }]
      return new Response(JSON.stringify(body), { status })
    })
  )
}

const renderApp = () =>
  render(
    <LanguageProvider initial="en">
      <App now={now} />
    </LanguageProvider>
  )

beforeEach(() => {
  clearPeriodMemory()
  window.history.replaceState(null, '', '/')
})
afterEach(() => vi.unstubAllGlobals())

test('shows the setup screen when no token is configured', async () => {
  mockApi({ '/api/status': [200, { tokenConfigured: false, tokenValid: null, version: 'v' }] })
  renderApp()
  expect(await screen.findByRole('heading', { name: 'Connect your Tibber account' })).toBeInTheDocument()
})

test('shows the verdict, numbers and both charts for last month', async () => {
  mockApi({
    '/api/status': [200, { tokenConfigured: true, tokenValid: true, version: 'v' }],
    '/api/homes': [200, [{ id: 'h1', address: 'A', priceArea: 'SE3', gridArea: 'X' }]],
    '/api/period': [200, octoberApiPeriod()],
  })
  renderApp()
  expect(await screen.findByRole('heading', { name: /You saved|cost you/ })).toBeInTheDocument()
  expect(screen.getByText('October 2026')).toBeInTheDocument()
  expect(screen.getAllByTestId('chart')).toHaveLength(2)
  expect(screen.getByText('Based on 30 of 31 days')).toBeInTheDocument()
  expect(window.location.search).toBe('')
})

test('shows an error with retry when Tibber is unreachable', async () => {
  mockApi({
    '/api/status': [200, { tokenConfigured: true, tokenValid: null, version: 'v' }],
    '/api/homes': [502, { error: 'tibber_unreachable' }],
  })
  renderApp()
  expect(await screen.findByText("Couldn't reach Tibber. Try again.")).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
})
```

The expected coverage of 30 of 31 days assumes the fixture's 6-hour gap removes one day. Confirm against `daysCovered` from the golden aggregation (count of `startTime` entries in the golden file). If the golden file has a different day count, use that number in this test.

Run: `yarn test src/App.test.tsx` → Expected: FAIL (the placeholder App has none of this).

- [ ] **Step 2: Implement `src/App.tsx`**

```tsx
import { useCallback, useEffect, useMemo, useState } from 'react'
import { getHomes, getStatus, toApiError } from './api/client'
import type { ApiError, ApiHome, ApiStatus } from './api/types'
import { summarize } from './calc/summary'
import { AboutPanel } from './components/AboutPanel'
import { ChartCard } from './components/ChartCard'
import { DailyChart } from './components/DailyChart'
import { HourlyChart } from './components/HourlyChart'
import { SetupScreen } from './components/SetupScreen'
import { Sidebar } from './components/Sidebar'
import { EmptyView, ErrorView, LoadingView } from './components/StateViews'
import { TopBar } from './components/TopBar'
import { useI18n } from './i18n'
import { formatMonth, formatSoFar } from './i18n/format'
import { usePeriodData } from './state/usePeriodData'
import { stockholmMonth, useViewState } from './state/viewState'
import './App.css'

type Loadable<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'error'; error: ApiError }

const defaultNow = () => new Date()

export default function App({ now = defaultNow }: { now?: () => Date }) {
  const { t, lang } = useI18n()
  const [view, setView] = useViewState(now)
  const [status, setStatus] = useState<Loadable<ApiStatus>>({ state: 'loading' })
  const [homes, setHomes] = useState<Loadable<ApiHome[]>>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [aboutOpen, setAboutOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    setStatus({ state: 'loading' })
    getStatus().then(
      (value) => !cancelled && setStatus({ state: 'ready', value }),
      (e) => !cancelled && setStatus({ state: 'error', error: toApiError(e) })
    )
    return () => {
      cancelled = true
    }
  }, [attempt])

  const tokenOk = status.state === 'ready' && status.value.tokenConfigured && status.value.tokenValid !== false

  useEffect(() => {
    if (!tokenOk) return
    let cancelled = false
    setHomes({ state: 'loading' })
    getHomes().then(
      (value) => !cancelled && setHomes({ state: 'ready', value }),
      (e) => !cancelled && setHomes({ state: 'error', error: toApiError(e) })
    )
    return () => {
      cancelled = true
    }
  }, [tokenOk, attempt])

  const homeList = homes.state === 'ready' ? homes.value : []
  const homeId = homeList.find((h) => h.id === view.home)?.id ?? homeList[0]?.id ?? null
  const period = usePeriodData(homeId, view.period)
  const periodData = period.status === 'ready' ? period.data : null
  // Depend on the data object, not the hook result, so the maths runs once per period.
  const summary = useMemo(() => (periodData ? summarize(periodData) : null), [periodData])
  const retryAll = useCallback(() => {
    setAttempt((a) => a + 1)
    period.retry()
  }, [period])

  const version = status.state === 'ready' ? status.value.version : ''
  const maxMonth = stockholmMonth(now())

  // --- Screens that replace the whole page ---
  if (status.state === 'ready' && !status.value.tokenConfigured) return <SetupScreen reason="missing" />
  if (status.state === 'ready' && status.value.tokenValid === false) return <SetupScreen reason="rejected" />
  if (homes.state === 'error' && homes.error.code === 'token_rejected') return <SetupScreen reason="rejected" />

  let content
  if (status.state === 'error') content = <ErrorView error={status.error} onRetry={retryAll} />
  else if (homes.state === 'error') content = <ErrorView error={homes.error} onRetry={retryAll} />
  else if (status.state === 'loading' || homes.state === 'loading') content = <LoadingView />
  else if (homeList.length === 0) content = <EmptyView messageKey="state.noHomes" />
  else if (period.status === 'error') content = <ErrorView error={period.error} onRetry={period.retry} />
  else if (!summary) content = <LoadingView />
  else if (summary.verdict.kind === 'empty') content = <EmptyView messageKey="state.empty" />
  else {
    const partialMonth = view.period.kind === 'month' && period.status === 'ready' && period.data.period.partial
    content = (
      <div className="layout">
        <aside className="layout-sidebar">
          {partialMonth && view.period.kind === 'month' && (
            <p className="period-caption">
              {t('period.soFar', {
                month: formatMonth(view.period.month, lang),
                range: formatSoFar(view.period.month, summary.expectedDays, lang),
              })}
            </p>
          )}
          <Sidebar summary={summary} period={view.period} partial={partialMonth} />
        </aside>
        <div className="layout-main">
          <ChartCard title={t('chart.daily.title')} explain={t('chart.daily.explain')}>
            <DailyChart days={summary.aggregation.days} />
          </ChartCard>
          <ChartCard title={t('chart.hourly.title')} explain={t('chart.hourly.explain')}>
            <HourlyChart hourly={summary.hourly} />
          </ChartCard>
        </div>
      </div>
    )
  }

  return (
    <div className="app">
      <TopBar
        homes={homeList}
        homeId={homeId}
        view={view}
        maxMonth={maxMonth}
        onViewChange={setView}
        onOpenAbout={() => setAboutOpen(true)}
      />
      <main className="app-main">{content}</main>
      <AboutPanel open={aboutOpen} version={version} onClose={() => setAboutOpen(false)} />
    </div>
  )
}
```

- [ ] **Step 3: Write `src/App.css`**

```css
.app-main {
  max-width: 80rem;
  margin: 0 auto;
  padding: 1.25rem 1rem 3rem;
  padding-left: max(1rem, env(safe-area-inset-left));
  padding-right: max(1rem, env(safe-area-inset-right));
}

.layout {
  display: grid;
  gap: 1.25rem;
}

.layout-main {
  display: grid;
  gap: 1.25rem;
  min-width: 0;
}

.period-caption {
  color: var(--text-secondary);
  font-size: 0.875rem;
  margin-bottom: 0.5rem;
}

@media (min-width: 900px) {
  .layout {
    grid-template-columns: 20rem minmax(0, 1fr);
    align-items: start;
  }
  .layout-sidebar {
    position: sticky;
    top: calc(var(--topbar-h) + 1.25rem);
  }
}
```

- [ ] **Step 4: Write `src/main.tsx`**

```tsx
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { detectLanguage, LanguageProvider, readStoredLanguage } from './i18n'
import './styles/tokens.css'
import './styles/base.css'

const initial = detectLanguage(readStoredLanguage(), navigator.languages ?? [navigator.language])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <LanguageProvider initial={initial}>
        <App />
      </LanguageProvider>
    </ErrorBoundary>
  </StrictMode>
)
```

- [ ] **Step 5: Run everything**

Run: `yarn test && yarn test:utc && yarn build`
Expected: all tests pass, build succeeds. Note the bundle size from the build output in the checkpoint report.

- [ ] **Step 6: Commit**

```bash
git add src
git commit -m "feat(ui): assemble app with sidebar layout, states and URL-backed navigation"
```

### Checkpoint C

- [ ] `yarn test && yarn test:utc && yarn build && make -C server test`: all green.
- [ ] Invoke `requesting-code-review` on Phase 3, with the apple-design skill's principles as review criteria (focal point, wayfinding, press feedback, reduced motion, typography). Fix findings.
- [ ] Report to the user, update **Status**, commit.

---

# Phase 4: Deployment, verification and docs

### Task 22: Docker, compose, CI and cleanup

**Files:**
- Replace: `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `Makefile`
- Create: `.github/workflows/test.yml`
- Delete: `.github/workflows/go.yml`, `k8s/`, `sentry.sh`, `docker.example.env`

**Interfaces:**
- Produces: `docker compose up -d --build` serving on `${HOST_PORT:-3000}`; `make test`, `make up`, `make down`, `make logs`.

- [ ] **Step 1: Remove obsolete files**

```bash
git rm -r -q k8s sentry.sh docker.example.env .github/workflows/go.yml
```

- [ ] **Step 2: Write `Dockerfile`**

```dockerfile
# --- 1. Build the web page ---
FROM node:24-alpine AS web
WORKDIR /app
COPY package.json yarn.lock ./
RUN yarn install --frozen-lockfile --non-interactive
COPY index.html vite.config.ts tsconfig.json ./
COPY public ./public
COPY src ./src
RUN yarn build

# --- 2. Build the server ---
FROM golang:1.25-alpine AS server
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
ARG VERSION=dev
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/offpeak .

# --- 3. Small runtime image ---
FROM alpine:3.22
RUN apk add --no-cache ca-certificates \
 && adduser -D -H -u 10001 offpeak
COPY --from=server /out/offpeak /usr/local/bin/offpeak
COPY --from=web /app/build /srv/www
USER offpeak
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/offpeak", "-static", "/srv/www"]
```

- [ ] **Step 3: Write `.dockerignore`**

```
.git
.env
node_modules
build
server/bin
server/.gocache
docs
tools
*.md
```

- [ ] **Step 4: Write `docker-compose.yml`**

```yaml
services:
  offpeak:
    build:
      context: .
      args:
        VERSION: ${VERSION:-dev}
    image: off-peak:local
    container_name: off-peak
    restart: unless-stopped
    env_file: .env
    ports:
      - '${HOST_PORT:-3000}:8080'
    healthcheck:
      test: ['CMD', 'wget', '-qO-', 'http://127.0.0.1:8080/healthz']
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s
    logging:
      driver: json-file
      options:
        max-size: '10m'
        max-file: '3'
```

(No volumes: the app stores no data. See spec §4.1. Log rotation keeps logs from filling the disk.)

- [ ] **Step 5: Write the root `Makefile`**

```make
VERSION ?= $(shell git describe --always --dirty)

.PHONY: test up down logs restart
test:
	yarn test
	yarn test:utc
	$(MAKE) -C server vet test

up:
	VERSION=$(VERSION) docker compose up -d --build

down:
	docker compose down

logs:
	docker compose logs -f --tail=200

restart:
	docker compose restart
```

- [ ] **Step 6: Build and run the image without a token**

Run:
```bash
docker build -t off-peak:check --build-arg VERSION=check .
docker run --rm -d --name offpeak-check -e TIBBER_TOKEN= -p 18081:8080 off-peak:check
sleep 2
curl -s localhost:18081/healthz; echo
curl -s localhost:18081/api/status; echo
curl -s localhost:18081/ | head -c 200; echo
docker exec offpeak-check id
docker logs offpeak-check
docker stop offpeak-check
```
Expected: `OK`; `{"tokenConfigured":false,"tokenValid":null,"version":"check"}`; HTML containing `<div id="root">`; `uid=10001(offpeak)`; logs with `tibber token not set` and `off-peak started, version check`.

- [ ] **Step 7: Check the compose health check**

If `.env` doesn't exist yet, create it with `cp .env.example .env` (the dummy token is fine for this check: the server starts, and the health check doesn't call Tibber). **Never overwrite an existing `.env`**: it may hold the user's real token.

Run: `docker compose up -d --build && sleep 20 && docker compose ps && docker compose down`
Expected: the status column shows `(healthy)`.

- [ ] **Step 8: Write `.github/workflows/test.yml`**

```yaml
name: Tests

on:
  push:
    branches: [master]
  pull_request:
    branches: [master]

jobs:
  frontend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: yarn
      - run: yarn install --frozen-lockfile
      - run: yarn build
      - run: yarn test
      - run: yarn test:utc

  server:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: server
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-go@v5
        with:
          go-version-file: server/go.mod
      - run: go vet ./...
      - run: go test ./...

  docker:
    runs-on: ubuntu-latest
    needs: [frontend, server]
    steps:
      - uses: actions/checkout@v4
      - run: docker build -t off-peak:ci .
```

- [ ] **Step 9: Commit**

```bash
git add -A Dockerfile docker-compose.yml .dockerignore Makefile .github
git commit -m "build: multi-stage Docker image, compose with health check, CI and cleanup"
```

### Task 23: Fake APIs and browser verification

Lets us see and screenshot the real app with realistic data, without the user's token, and keeps that check repeatable.

**Files:**
- Create: `server/cmd/fakeapis/main.go`, `docker-compose.verify.yml`

**Interfaces:**
- Produces: a fake server on `:9000` answering Tibber GraphQL at `/gql` (homes, consumption, prices) and eSett at `/EXP18/LoadProfile`; `docker compose -f docker-compose.verify.yml up --build` serves the app at `http://localhost:3001`.

- [ ] **Step 1: Write `server/cmd/fakeapis/main.go`**

```go
// Command fakeapis imitates Tibber and eSett with deterministic data so the
// UI can be checked in a browser without a real token. Test use only.
package main

import (
	"encoding/base64"
	"encoding/json"
	"log"
	"math"
	"net/http"
	"strings"
	"time"
)

func main() {
	http.HandleFunc("/gql", gql)
	http.HandleFunc("/EXP18/LoadProfile", profile)
	log.Println("fake APIs on :9000")
	log.Fatal(http.ListenAndServe(":9000", nil))
}

type req struct {
	Query     string         `json:"query"`
	Variables map[string]any `json:"variables"`
}

func gql(w http.ResponseWriter, r *http.Request) {
	var q req
	json.NewDecoder(r.Body).Decode(&q)
	w.Header().Set("Content-Type", "application/json")
	switch {
	case strings.Contains(q.Query, "homes"):
		w.Write([]byte(`{"data":{"viewer":{"homes":[{"id":"demo-home","address":{"address1":"Exempelgatan 1","city":"Uppsala"},"meteringPointData":{"priceAreaCode":"SE3","gridAreaCode":"UPP"}}]}}}`))
	case strings.Contains(q.Query, "consumption"):
		from, n := rangeOf(q)
		nodes := []map[string]any{}
		for i := 0; i < n; i++ {
			t := from.Add(time.Duration(i) * time.Hour)
			if t.After(time.Now()) {
				break
			}
			h := float64(t.Hour())
			kwh := 0.35 + 0.25*math.Sin(float64(i)/5) + boolF(h >= 22 || h < 6)*0.9
			nodes = append(nodes, map[string]any{"from": t.Format(time.RFC3339), "consumption": kwh, "unitCost": kwh * price(t)})
		}
		writeData(w, map[string]any{"viewer": map[string]any{"home": map[string]any{"consumption": map[string]any{"nodes": nodes}}}})
	default:
		from, n := rangeOf(q)
		nodes := []map[string]any{}
		for i := 0; i < n; i++ {
			t := from.Add(time.Duration(i) * time.Hour)
			nodes = append(nodes, map[string]any{"startsAt": t.Format(time.RFC3339), "total": price(t)})
		}
		writeData(w, map[string]any{"viewer": map[string]any{"home": map[string]any{"currentSubscription": map[string]any{"priceInfo": map[string]any{"range": map[string]any{"nodes": nodes}}}}}})
	}
}

func profile(w http.ResponseWriter, r *http.Request) {
	start, _ := time.Parse("2006-01-02T15:04:05.000Z", r.URL.Query().Get("start"))
	end, _ := time.Parse("2006-01-02T15:04:05.000Z", r.URL.Query().Get("end"))
	rows := []map[string]any{}
	for t := start; t.Before(end) && t.Before(time.Now().Add(-24*time.Hour)); t = t.Add(time.Hour) {
		h := float64(t.In(time.FixedZone("CET", 3600)).Hour())
		rows = append(rows, map[string]any{"timestamp": t.UTC().Format(time.RFC3339), "quantity": -(900 + 500*math.Sin((h-11)/24*2*math.Pi))})
	}
	json.NewEncoder(w).Encode(rows)
}

func price(t time.Time) float64 {
	h := float64(t.In(time.FixedZone("CET", 3600)).Hour())
	return 0.9 + 0.7*math.Sin((h-11)/24*2*math.Pi) + 0.1*math.Sin(float64(t.YearDay()))
}

func rangeOf(q req) (time.Time, int) {
	after, _ := q.Variables["after"].(string)
	raw, _ := base64.StdEncoding.DecodeString(after)
	from, err := time.Parse("2006-01-02T15:04:05.000Z", string(raw))
	if err != nil {
		from = time.Now().Add(-30 * 24 * time.Hour)
	}
	from = from.Add(time.Millisecond)
	n, _ := q.Variables["first"].(float64)
	return from, int(n)
}

func writeData(w http.ResponseWriter, data any) { json.NewEncoder(w).Encode(map[string]any{"data": data}) }

func boolF(b bool) float64 {
	if b {
		return 1
	}
	return 0
}
```

Run: `make -C server vet` → Expected: no output.

- [ ] **Step 2: Write `docker-compose.verify.yml`**

```yaml
# Verification only: the app wired to fake Tibber/eSett data. Not for real use.
services:
  fakeapis:
    image: golang:1.25-alpine
    working_dir: /src
    volumes:
      - ./server:/src:ro
    environment:
      GOCACHE: /tmp/gocache
      GOMODCACHE: /tmp/gomod
      GOFLAGS: -buildvcs=false
    command: ['go', 'run', './cmd/fakeapis']

  offpeak:
    build: .
    environment:
      TIBBER_TOKEN: fake-token-for-verification
      TIBBER_ENDPOINT: http://fakeapis:9000/gql
      ESETT_ENDPOINT: http://fakeapis:9000
      LOG_LEVEL: debug
    ports:
      - '3001:8080'
    depends_on:
      - fakeapis
```

- [ ] **Step 3: Start the verification stack**

Run (in the background, then wait for it): `docker compose -f docker-compose.verify.yml up --build -d && sleep 20 && curl -s localhost:3001/api/status`
Expected: `{"tokenConfigured":true,"tokenValid":true,"version":"dev"}`.

- [ ] **Step 4: Check in the built-in browser** (load the `anthropic-skills:built-in-browser` skill first)

Open `http://localhost:3001` and check each item. Take a screenshot of each one and save it in the session scratchpad:

1. Desktop width (≥ 1200 px), light mode: sidebar on the left with the verdict and 4 numbers; two chart cards on the right; top bar shows the month with ‹ ›.
2. Click ‹ and › and press ← / →: the month changes, the URL updates, the browser back button returns to the previous month, › is disabled on the current month and the caption reads "… so far (1–N …)".
3. Click "What does this mean?": it expands smoothly; clicking again mid-way reverses it.
4. Switch to "Last 32 days", then back to "Month".
5. Switch `SV`: all text in Swedish; reload keeps Swedish.
6. Open About: the sheet slides in from the right; Esc closes it.
7. Phone width (375 × 812): single column, verdict first, 2×2 numbers, charts below, the "⋯" menu holds period, language and About, **no horizontal scrolling** (check `document.documentElement.scrollWidth <= window.innerWidth` with the javascript tool).
8. Dark mode (`resize_window` colorScheme `dark`): readable text, chart colors visible.
9. Stop `fakeapis` (`docker compose -f docker-compose.verify.yml stop fakeapis`), step to an unvisited month: "Couldn't reach Tibber. Try again." with a working Try again after restarting `fakeapis`.
10. Read the browser console: no errors.

Fix any defect found (test first where it's logic), re-run `yarn test`, rebuild the stack and re-check the item.

- [ ] **Step 5: Stop the stack and reset the viewport**

Run: `docker compose -f docker-compose.verify.yml down`. Reset the browser viewport to the desktop preset.

- [ ] **Step 6: Commit**

```bash
git add server/cmd/fakeapis docker-compose.verify.yml
git commit -m "test: fake Tibber/eSett stack for repeatable browser verification"
```

### Task 24: README, live check and final review

**Files:**
- Replace: `README.md`
- Modify: `docs/decisions.md`, this plan's **Status** block

- [ ] **Step 1: Write `README.md`**

````markdown
# Off-peak

See whether **hourly metering** saved you money compared with a **monthly-average contract**, using your own Tibber data.
Runs on your own server. Your Tibber token never leaves it.

Works for Swedish Tibber customers (price areas SE1–SE4).

## What you need

- A computer or home server with **Docker** and **docker compose** installed.
- A **Tibber account** with a home that has an electricity meter.

## Setup (first time)

1. **Get the code**

   ```bash
   git clone https://github.com/calzonswe/off-peak.git
   cd off-peak
   ```

2. **Create a Tibber token.** Go to <https://developer.tibber.com>, sign in, open *Settings → Access token* and create one. Copy it.

3. **Create your settings file.**

   ```bash
   cp .env.example .env
   ```

   Open `.env` in a text editor and paste your token after `TIBBER_TOKEN=`. Change `HOST_PORT` if port 3000 is taken.

4. **Start Off-peak.**

   ```bash
   docker compose up -d --build
   ```

   The first build takes a few minutes. Then open `http://<your-server>:3000`.

## Everyday use

| I want to… | Run |
|---|---|
| Start | `docker compose up -d` |
| Stop | `docker compose down` |
| Restart | `docker compose restart` |
| See if it's healthy | `docker compose ps` (look for `healthy`) |
| See the logs | `docker compose logs -f --tail=200` (Ctrl+C to leave) |

## Updating

```bash
git pull
docker compose up -d --build
```

Your `.env` is kept. Nothing else needs migrating.

## Backup and restore

Off-peak **stores no data**: everything is fetched from Tibber and eSett when you open it, and kept in memory only.

- **Backup:** keep a copy of your `.env` file somewhere safe (it holds your token; treat it like a password).
- **Restore:** clone the code again, put your `.env` back, run `docker compose up -d --build`.

## Logs

Logs are written by Docker and rotated automatically (3 files of 10 MB).
View them with `docker compose logs -f`. Every problem leaves one clear line, for example:

| Log line | Meaning | What to do |
|---|---|---|
| `tibber token not set` | `.env` has no token | Add `TIBBER_TOKEN`, then `docker compose up -d` |
| `tibber rejected token (401)` | Token expired or revoked | Create a new token, update `.env`, restart |
| `tibber request failed` | Tibber unreachable | Usually temporary; the page has a *Try again* button |
| `esett profile missing` | Area data not published yet | Normal for the most recent days; the page says so |

Set `LOG_LEVEL=debug` in `.env` for more detail.

## What happens when…

- **…the server restarts or loses power?** Docker starts Off-peak again automatically (`restart: unless-stopped`). The in-memory cache is simply rebuilt.
- **…Tibber is down?** Months you already opened stay visible; others show *Try again*.
- **…the area data is late?** Your own numbers are shown; the comparison appears once eSett publishes.

## Security

- Keep Off-peak on your home network or behind your reverse proxy with authentication. Anyone who can open the page can see your consumption.
- The token stays on the server and is never sent to the browser or written to logs.

## For developers

```bash
yarn install
yarn dev                 # frontend on :3000, proxies /api to :8080
make -C server test      # Go tests (run inside Docker)
make test                # everything
```

UI check with fake data (no token needed): `docker compose -f docker-compose.verify.yml up --build`, then open <http://localhost:3001>.

Design and decisions: `docs/specs/`, `docs/plans/`, `docs/decisions.md`.

## License

AGPL-3.0. Based on the original Off-peak by Daniel Högborg.
````

- [ ] **Step 2: Live check with the real token** (if Task 1 was skipped, run Task 1 Steps 9–10 first)

Run: `docker compose up -d --build && sleep 20 && docker compose ps && curl -s localhost:${HOST_PORT:-3000}/api/status`
Expected: `healthy`, `"tokenValid":true`. Open the app in the built-in browser and confirm a real verdict for last month. **Ask the user to compare the "Total spot cost" with their Tibber app or invoice for that month** and report any difference. Then: `docker compose logs --tail=50 | grep -i token` must show no token value.

- [ ] **Step 3: Run the full suite one last time**

Run: `make test && docker build -t off-peak:final .`
Expected: every test passes, the image builds. Show the summary lines in the report.

- [ ] **Step 4: Final code review**

Invoke `requesting-code-review` for the whole branch (`git diff master...upgrade/modernize`). Fix findings, re-run Step 3.

- [ ] **Step 5: Update docs and status, commit**

Update the **Status** block ("All tasks done; awaiting user acceptance") and append a closing entry to `docs/decisions.md` listing anything left unverified.

```bash
git add README.md docs
git commit -m "docs: README for self-hosting, final status and decisions"
```

- [ ] **Step 6: Hand over**

Report: what was built, how it was tested (with the command output), screenshots, known weaknesses and what wasn't tested. Then use the `finishing-a-development-branch` skill to agree with the user how to merge.
