# Off-peak: modernize and redesign — design spec

- **Date:** 2026-12-04
- **Status:** Approved; implemented on branch upgrade/modernize (live token check pending)
- **Branch:** `upgrade/modernize`

## 1. Goal

Bring Off-peak up to date and make it easy to understand at a glance, for one
household running it on their own home server.

The app answers one question: *"Did hourly metering (paying the spot price for
each hour you actually used) save me money compared with a monthly-average
contract (paying for your share of the area's average usage pattern)?"*

### Success criteria

1. The app runs from `docker compose up -d --build` with no errors, using only
   a Tibber personal access token in `.env`.
2. All tests pass (frontend, server, translations).
3. Opening the app shows the verdict for the selected month within one screen,
   on desktop and on phone width, in light and dark mode.
4. The calculation results for a given dataset are identical to the current
   app's results (proven by carrying the existing tests over unchanged).
5. No dependency with known security warnings, no abandoned packages.

### Out of scope

- Suggesting other electricity contracts or providers.
- Providers other than Tibber; countries other than Sweden.
- Storing history, snapshots, or shareable links.
- User accounts, login, multi-user access.
- Remote error tracking.

## 2. Current state (summary)

- Frontend: React 17, React Router 5, Redux + `connected-react-router`,
  Chart.js 2, `momentjs`, Vite 4, Sentry. All text in Swedish.
- Server: Go 1.17, gin v1.3 (2018), OAuth login against Tibber, Firebase for
  snapshots, a dead SVK "mimer" endpoint, a working eSett profile endpoint.
- Docker: expects binaries pre-built on the host, `restart: always`, no health
  check.
- Valuable and kept: the calculation code `src/lib/dataprep.ts`,
  `src/app/Graph/GraphLoader.lib.ts`, `src/app/Graph/Charts/Histogram.lib.ts`
  and its tests.

## 3. Decisions taken

| # | Decision | Rejected alternatives |
|---|----------|-----------------------|
| D1 | Tibber **personal access token** in `.env`; no login screen | OAuth (needs developer credentials from Tibber); both (more code to test) |
| D2 | **Drop snapshots** and Firebase entirely | Local SQLite snapshots; keep Firebase |
| D3 | **English and Swedish** with a switch | English only; Swedish only |
| D4 | **Verdict first**, explanations behind "What does this mean?" | Charts first; dashboard grid |
| D5 | Periods: **this month, last month, last 32 days, plus ‹ › month stepping** | Fixed three only; free date range |
| D6 | Layout: **sidebar on desktop, single column on phone** | Calm single column; verdict card + tabs |
| D7 | **Approach 1:** fresh frontend that keeps the calculation code; Go server updated in place | In-place step-by-step upgrade; server-rendered single program |
| D8 | Server proxies all Tibber calls; **the token never reaches the browser** | Browser calls Tibber directly (exposes token) |
| D9 | Remove Sentry, `k8s/`, `sentry.sh`, `docker.example.env` | Keep them |
| D10 | No animation library; plain CSS for motion | Motion / Framer Motion |
| D11 | Chart.js upgraded to v4 (same library, current version) | A different chart library |

These are also recorded in `docs/decisions.md`.

## 4. Architecture

```
Browser (React app)  ──►  Go server  ──►  Tibber GraphQL API  (token from .env)
                              │       └─►  eSett open data API  (load profiles)
                              └─ serves the built web page
```

### 4.1 Server (Go)

- Current Go release and current versions of gin and logrus.
- Removed: OAuth (`/api/v1/authorize`), `/env`, snapshots and Firebase, the
  SVK "mimer" endpoint.
- Configuration from environment variables:

  | Variable | Required | Meaning |
  |----------|----------|---------|
  | `TIBBER_TOKEN` | yes | Tibber personal access token |
  | `PORT` | no, default `8080` inside the container | Listen port |
  | `LOG_LEVEL` | no, default `info` | `debug`, `info`, `warn`, `error` |

- Endpoints:

  | Endpoint | Returns |
  |----------|---------|
  | `GET /api/status` | `{ "tokenConfigured": bool, "tokenValid": bool \| null, "version": string }`. Lets the page decide whether to show the setup screen |
  | `GET /api/homes` | List of homes: id, display address, price area (`SE1`–`SE4`), grid area code |
  | `GET /api/period?home=<id>&month=YYYY-MM` or `&range=last32` | One response with `consumption`, `prices`, `profile`, the `resolution` used and a `gaps` list |
  | `GET /healthz` | `OK`; process is alive (does not call Tibber) |
  | everything else | The built web page (`index.html` fallback for client-side routes) |

- Input validation: `home` must match a home id returned by Tibber for this
  token; `month` must match `YYYY-MM` and not be in the future; `range` must be
  `last32`. Anything else returns HTTP 400 with a short message.
- GraphQL queries are sent with **GraphQL variables**, never by pasting values
  into the query text.
- Outgoing HTTP: 15-second timeout per request. On HTTP 429 (rate limited),
  wait 2 seconds and retry once, then fail.
- Cache (in memory, lost on restart, which is acceptable):
  - Past months and eSett profiles for past periods: kept until restart,
    capped at 200 entries (oldest removed first).
  - Current month and `last32`: kept for 1 hour.
  - Errors are never cached.

### 4.2 Time resolution (15 minutes vs hourly)

Since autumn 2025 the Nordic market prices in 15-minute steps. Tibber offers
`QUARTER_HOURLY` prices; whether Tibber consumption and eSett profiles are
available in 15-minute steps is **not yet confirmed**.

- Step 1 of the implementation plan is a live check against both APIs.
- The server asks each source for its finest available step.
- A pure, tested function `alignSeries` brings all three series to the
  **finest step they all share** (normally hourly): consumption and profile
  are summed per step, prices are averaged weighted by consumption within the
  step (equal weights if consumption is zero).
- The chosen `resolution` is included in the `/api/period` response.

### 4.3 Frontend

- React 19, TypeScript, Vite, Vitest, Chart.js 4 with `react-chartjs-2`.
- No Redux and no router library: the app state is "selected home, selected
  period, language", kept in React state and mirrored to the URL query string
  (`?home=…&month=2026-11`) so a reload or bookmark returns to the same view.
- Data fetching: a small hook that calls `/api/period`, with loading, error and
  retry states, and keeps already-loaded periods in memory for instant
  back-and-forth.
- Calculation code (`dataprep.ts`, `GraphLoader.lib.ts`, `Histogram.lib.ts`)
  moved over unchanged first, with its tests; only adapted afterwards, test
  first.
- Dates handled with the built-in `Intl` and `Date` APIs (no `moment`).
- Translations: two plain files, `en.ts` and `sv.ts`, with the same keys and a
  tiny `t()` helper; no translation library. Numbers, currency and dates
  formatted with `Intl` in the chosen language.

## 5. UI design

Principles (from the Apple design guidance): one clear focal point, simplicity
rather than minimalism, specific labels, wayfinding on every screen, motion only
where it explains, accessible by default.

### 5.1 Main screen

**Top bar** (sticky, translucent with a blurred background so content scrolls
softly beneath it):

`Off-peak` · home picker (only if more than one home) · `‹ November 2026 ›` ·
period menu (*Month* / *Last 32 days*) · `EN | SV` · About

- ‹ and › step one month; keyboard ← and → do the same. › is disabled on the
  current month. In *Last 32 days* mode the arrows are hidden.
- The current month is labelled as partial, for example
  "December so far (1–4 Dec)".

**Desktop (width ≥ 900 px): sidebar + main column**

- Sidebar (slightly heavier surface, reads as structure):
  - Verdict, large: "You saved 214 kr", and under it "8% less than a
    monthly-average contract".
  - If hourly metering cost more: "Hourly metering cost you 52 kr more", in
    neutral amber (not red).
  - If the comparison can't be computed: "Comparison not available yet – area
    data for this period isn't published", with your own numbers still shown.
  - Four key numbers: energy used (kWh), your average price (kr/kWh), area
    average price (kr/kWh), energy cost (kr; spot price plus Tibber's per-kWh surcharges, incl. VAT, excl. monthly fee — renamed from "total spot cost" after the 2026-12-05 invoice check).
  - Data-coverage note when relevant: "Based on 27 of 30 days".
- Main column: two chart cards.
  1. **Day by day:** daily usage as bars, and two lines: your average price per
     kWh and the price a monthly-average contract would have charged.
  2. **By hour of day:** your average 24-hour usage pattern as bars, an average
     household's pattern as a line, and the mean price per hour as a second
     line.
  - Each card has a "What does this mean?" row that expands in place with a
    short plain-language explanation.

**Phone (width < 900 px):** single column in this order: top bar (period menu
and language move into a compact menu), verdict, key numbers in a 2×2 grid,
chart cards. No horizontal scrolling.

### 5.2 Other screens

- **Setup screen:** shown when `/api/status` reports the token missing or
  invalid. Step-by-step: create a token at developer.tibber.com, add it to
  `.env`, restart with `docker compose up -d`. There is deliberately **no token
  input in the browser**.
- **About panel:** opens from the top bar; method, data sources (Tibber, eSett),
  license (AGPL-3.0).
- **Loading:** skeleton placeholders in the shape of the verdict and charts,
  not a spinner on a blank page.
- **Error:** "Couldn't reach Tibber. Try again." with a Retry button.
- **Empty:** "No usage recorded for this period yet."
- **Crash fallback:** "Something went wrong – reload the page" instead of a
  blank page.

### 5.3 Visual and motion details

- System font stack (`system-ui`). Large verdict number: tight line-height and
  slightly negative letter-spacing (about −0.02em); body text normal.
- Sizes and spacing in `rem` so the browser's text-size setting is respected.
- Follows system light/dark mode; all colors defined as CSS variables with a
  dark-mode set.
- Chart colors: colorblind-safe, checked for contrast in both themes.
- Icons: simple line icons as inline SVG (no emoji, no icon font).
- Press feedback on pointer-down (slight scale), immediate.
- Disclosure panels: smooth height and opacity transition that can be clicked
  again mid-transition. With `prefers-reduced-motion: reduce`, fade only.
  With `prefers-reduced-transparency: reduce`, the top bar becomes solid.
- Language: browser language on first visit (Swedish if `sv`, otherwise
  English); the switch choice is remembered in `localStorage` (if storage is
  unavailable, the app still works and falls back to the browser language).

## 6. Error handling and logging

| Failure | User sees | Server log |
|---------|-----------|------------|
| `TIBBER_TOKEN` missing | Setup screen; server still starts | `ERROR tibber token not set – see README "Setup"` |
| Token rejected (401) | Setup screen, "Your token was rejected" | `ERROR tibber rejected token (401)` |
| Tibber unreachable / timeout | Error with Retry; cached periods still shown | `WARN tibber request failed: <reason>` |
| Tibber rate limit (429) | Retried once automatically; then error with Retry | `WARN tibber rate limited, retried` |
| eSett unreachable or not yet published | Own numbers shown; verdict says comparison not available | `WARN esett profile missing for <area> <period>` |
| Gaps in consumption data | Results with "Based on N of M days" | `INFO period has gaps: <dates>` |
| No data for period | Empty state | — |
| Invalid request parameters | (Should not happen from the UI) | `WARN bad request: <reason>` |
| Frontend crash | Crash fallback panel | Browser console |
| Process crash / power loss | Container restarts (`unless-stopped`); cache refills | `INFO off-peak started, version <v>` |

Rules:

- Never show a verdict that can't be computed honestly.
- One log line per event, plain text, to stdout (read with
  `docker compose logs`).
- The token is never logged or returned in any response (covered by a test).

## 7. Testing

Tests are written before the code they cover.

- **Calculation:** existing tests carried over unchanged and passing before any
  change; new tests for `alignSeries`, month and `last32` period boundaries
  (including daylight-saving changeover days), and the "cost you more" and
  "comparison not available" cases.
- **Server (Go):** each endpoint tested against fake Tibber and eSett servers:
  success, token missing, token rejected, timeout, 429 then success, 429 twice,
  eSett missing, bad parameters, cache hit, token absent from logs and
  responses.
- **Translations:** a test fails if `en.ts` and `sv.ts` don't have exactly the
  same keys.
- **Components:** verdict (saved / cost more / not available), loading, empty,
  error, setup.
- **Browser check:** the built app run in Docker and checked in a real browser
  at desktop and phone widths, in light and dark mode, with screenshots.
- **Live check:** one run against the real Tibber and eSett APIs with the
  user's own token (entered by the user in `.env`).

## 8. Deployment

- Multi-stage `Dockerfile`: Node stage builds the page, Go stage builds the
  server, final small image contains only the server binary and the page, runs
  as a non-root user.
- `docker-compose.yml`: `restart: unless-stopped`, health check on `/healthz`,
  host port from `.env` (default 3000), no volume (no stored data).
- `.env.example` with dummy values: `TIBBER_TOKEN=your-token-here`,
  `HOST_PORT=3000`, `LOG_LEVEL=info`.
- `README.md` for a non-developer: create a token, start, stop, update
  (`git pull` then `docker compose up -d --build`), view logs, and backup
  (keep a copy of `.env`; there is no other data).
- `.github/workflows/go.yml` updated to run both Go and frontend tests.

## 9. Risks and open points

- **15-minute data availability** (section 4.2) — resolved by the live check
  in step 1 of the plan; design already handles both outcomes.
- **eSett API stability** — it replaced SVK once already; it is isolated behind
  one server function so a future change touches one place.
- **Tibber rate limits** — not officially documented for personal tokens;
  mitigated by caching and a single retry.
- **Upstream fork** — this repo is a fork of `dhogborg/off-peak`; after this
  change it will no longer merge cleanly with upstream. Accepted.
