# Decisions

Each entry records what was chosen, why, and what was rejected.

## 2026-12-04 — Modernize and redesign

Spec: `docs/specs/2026-12-04-modernize-and-redesign-design.md`

- **Tibber personal access token instead of OAuth login.** The app runs for one
  household on a home server; OAuth requires developer credentials issued by
  Tibber. Rejected: OAuth only; both token and OAuth (more code and testing).
- **Token stays on the server.** The server makes all Tibber calls so the token
  never reaches the browser. Rejected: browser calling Tibber directly.
- **Snapshots and Firebase removed.** Single-household use gains little from
  shareable links, and it removes the only cloud dependency. Rejected: local
  SQLite snapshots; keeping Firebase.
- **English and Swedish with a switch.** Rejected: English only; Swedish only.
- **Verdict-first layout, sidebar on desktop, single column on phone.**
  Rejected: charts first; dashboard grid; single column everywhere; tabs.
- **Periods: this month, last month, last 32 days, plus month stepping.**
  Rejected: fixed three only; free date range.
- **Fresh frontend keeping the calculation code; Go server updated in place.**
  The screens are being redesigned anyway, so upgrading old screens first would
  be wasted work. Rejected: step-by-step in-place upgrade; server-rendered
  rewrite.
- **Removed Sentry, Redux, React Router, momentjs, k8s config.** Fewer
  dependencies; no data leaves the server. Rejected: keeping them.
- **No animation library; Chart.js kept and upgraded to v4.** Rejected: Motion
  / Framer Motion; switching chart library.
- **No persistent data, so no data volume or backup procedure.** Everything can
  be re-fetched from Tibber; only `.env` needs a backup.

## 2026-12-04 — R1: live API probe deferred

No Tibber token available yet. Defaulting to HOURLY resolution and the expected GraphQL names
(home(id: ID!), after: String, first: Int, field unitCost). Run tools/probe when a token exists
and adjust the Tibber client if the results differ.

## 2026-12-04 — Fixed mean price per hour

The old app skipped the first price of each hour of day when computing the "mean price"
line in the hour-of-day chart. Fixed; the golden file for that line was regenerated.
The verdict and all other numbers are unchanged (their golden file did not change).

## 2026-12-04 — Server simplifications

- Removed the HSTS/HTTPS-redirect middleware: on a home server, TLS belongs to the reverse proxy.
- Replaced gin-contrib/static with a 15-line static handler (one dependency fewer, tested against path traversal).
- Graceful shutdown on SIGTERM so `docker compose stop` finishes in-flight requests.

## 2026-12-04 — Calculation notes

- Periods now start and end at Stockholm midnight (the old app used UTC midnight), so monthly totals for the same month differ slightly from the old app, although the calculation itself is identical for the same data.
- A tie (hourly cost exactly equal to the monthly-average cost) is shown as "You saved 0 kr"; the old app showed "you paid more".

## 2026-12-04 — Resolution

- Resolution set to HOURLY in server/main.go (R1 not yet probed).

## 2026-12-04 — Period caching rules (server)

- A month is kept "until restart" only when it is complete and settled: it ended at least 72 hours ago (settle window, because Tibber and eSett can still add or correct data for a few days), has no missing days, has an eSett profile, and consumption and profile both have every expected slot. Anything else is cached for 1 hour.
- Considered and rejected: keeping every past month forever (a month fetched right after it ended could be stored incomplete until the next restart).
- The eSett request stops at the start of today (Stockholm); it never asks for future data.
- Identical simultaneous requests share one upstream fetch (small in-house guard, no new dependency).
- Tibber GraphQL error messages are not logged, only their code, because a server can echo our input (including the token) in the message.

## 2026-12-05 — Base images pinned by tag, not digest

- The Dockerfile uses `node:24-alpine`, `golang:1.25-alpine` and `alpine:3.22` (tags, not digests).
- Why: for a home server the small drift in base-image patch releases is accepted, and it keeps rebuilds picking up security fixes. What goes into the app itself is frozen by `yarn.lock` and `go.sum`.
- Rejected: pinning by digest (reproducible, but needs manual bumps to get security fixes and adds upkeep).

## 2026-12-05 — Closing entry: what is still unverified

The app has been tested against fake Tibber and eSett data only (unit tests, the fake stack in `docker-compose.verify.yml`, and a browser check). Not verified:

- Live Tibber and eSett field and type names (`tools/probe` has not been run; no token yet).
- Whether the live APIs support 15-minute data. The server defaults to hourly resolution.
- The real-data verdict compared with an invoice: "Total spot cost" for a real month has not been checked against the Tibber app or an invoice.

Next step when a token exists: run the probe, adjust Tasks 11/13 if names differ, then do the live check (Task 24 Step 2).

## 2026-12-05 — vitest 4 and the yarn resolution

- The dev test tool is now vitest 4.1.12; vitest 3 pulled in packages with known advisories (`yarn audit` now reports none). It only affects tests, not the app you run.
- Yarn 1 (our package manager) cannot install vitest 4 next to our vite 7 on its own, so `package.json` has `"resolutions": {"vitest/vite": "^7"}`, which makes vitest use the same vite as the app. Remove it once the project moves to a newer package manager or vite 8.
- Rejected: jumping to vite 8 and a new React plugin just to satisfy the installer (a bigger change than a test-tool bump).

## 2026-12-05 — R1 done: live Tibber and eSett check

Probe run with the real token, plus the schema reference at developer.tibber.com/docs/reference.

- **Resolution stays HOURLY.** Tibber consumption only offers HOURLY (no QUARTER_HOURLY in `EnergyResolution`). Quarter-hour prices exist, but the hourly price is exactly their average, so nothing is lost.
- **Deprecated fields replaced:** `Consumption.unitCost` → `cost`, `PriceInfo.range` → `Subscription.priceInfoRange`. Same values live; avoids breakage when Tibber removes them.
- **Requests are paged.** Tibber caps one request at 744 hourly items. "Last 32 days" (768 h) lost its last day and October 2026 (745 h, clock change) lost its last hour. Pages are cut by time.
- **Tibber cursor is inclusive.** Live Tibber starts at the slot that *contains* the `after` instant. The old app's "minus 1 ms" made every period start an hour early. Now the exact start is sent.
- **eSett time:** `timestamp` is Swedish local time without a zone; it was read as UTC, so the profile was 1–2 h late. Now `timestampUTC` is used (fallback: local Stockholm time).
- **Checked live after the fixes:** July, October, November and last 32 days have the same number of hours for usage, price and profile, the same start times, and cost ÷ kWh equals the price in every hour.
- **eSett zero days:** the latest day arrives as all-zero rows until eSett has the data; the app already treats zero as "not published".
- **eSett outlier found:** grid area VBG has one wrong quarter-hour on 2026-11-30 00:00 (−800.9 where neighbours are about −5.5). It moved the November verdict from "saved 83 kr" to "saved 30 kr" and made the hour chart say households peak at midnight. Decision below.
- **Months before the account's history:** Tibber returns its earliest data instead (August 2021 for a January 2021 request). The server now drops anything outside the requested period.
- **How far back:** Tibber usage and prices go back to the start of the account (here 2021-08-10). eSett profiles start in November 2023; earlier months show usage and prices without a verdict.

## 2026-12-05 — Smooth obvious eSett errors, and say so

- **Chosen (user decision):** a profile value above 5 times the median of its own day is treated as a publishing error and replaced by the average of its nearest normal neighbours. Every replacement is logged and sent to the browser, and the sidebar names the time and both values ("Corrected: …"), in English and Swedish. Transparency is a requirement for this app.
- **Why 5×:** real household load varies about 1.5× within a day; the error seen was about 150×. Checked on all 38 months of live VBG data (Nov 2023 – Dec 2026): exactly one correction, the known error.
- **Rejected:** keeping the data as published (one bad value distorted the verdict by 50 kr); smoothing silently (hides a change to the user's numbers).

## 2026-12-05 — Invoice check (November 2026) and the cost label

- The app's cost total was compared with the user's Tibber invoice for November 2026. Energy matched (1,178.6 vs 1,178.71 kWh). The app's 2,876.12 kr equals the invoice's spot price **plus Tibber's per-kWh surcharges ("fasta påslag" 6.00 and "rörliga kostnader" 3.98 öre/kWh)**, incl. VAT: 2,877.90 kr, a 1.78 kr difference. The rest is most likely because the contract is quarter-hour priced while Tibber's API only gives hourly usage.
- So Tibber's `cost` and price `total` include those surcharges. The label "Total spot cost" was wrong; it is now "Energy cost", and the sidebar note says what it includes and that the monthly fee is not included.
- The verdict is unaffected: a constant per-kWh surcharge is in both your cost and the monthly-average comparison, so it cancels out.

## 2026-12-05 — Local storage

Spec: `docs/specs/2026-12-05-local-storage-design.md`. Plain JSON files on a Docker volume, off by default.

| Question | Chosen | Rejected |
|---|---|---|
| What is saved | Everything, automatically: full history downloaded slowly in the background, then kept up to date | Only months the user opens; everything on a button press only |
| What "off" means | Pause: stop collecting and stop using the saved copy; files stay. Deleting is a separate button with confirmation | Off deletes everything; off only stops collecting |
| Who may change settings | Optional `SETTINGS_PASSWORD` in `.env`; blank or missing means no password. Viewing is never protected | No password; settings only in `.env` |
| Where settled months come from | From disk once settled; newer data fetched fresh and saved; saved copy used when a fetch fails | Always fetch fresh with disk only as fallback; always from disk |
| How it is stored | Plain JSON files, one per home and month, on a named volume (`off-peak-data`) | SQLite (new dependency, backup needs care); embedded key-value store (new dependency, unreadable files) |
| Default | Off on a fresh install | On |

Decisions made while building it:

- **When a month file counts as "settled" (never fetched again):** the month ended at least 72 hours ago and is complete, **or** it ended at least 30 days ago even without an area profile or with gaps. Without the second rule, months before eSett has profiles (before November 2023) would be downloaded again every hour forever. Cost: if Tibber or eSett correct data after 30 days, the app keeps the older copy until the saved data is deleted (Settings, then switch on again). The 30-day rule applies only when eSett really has nothing for the month ("not published", or a price area eSett does not cover). If the eSett request failed (outage, error, unusable answer), the month is saved unsettled and retried on the next pass, so a temporary eSett outage cannot freeze months without the comparison.
- **A month already in memory when storage is switched on** is written to disk on the next request or background pass, but only if no file exists yet (an existing file is never overwritten by a cached copy).
- **Pacing:** the background download pauses 10 seconds after every request to Tibber, and shows "Downloading" only while history months are actually being fetched (not during the hourly keep-up-to-date pass).
- **Password guessing:** the 1 second delay after a wrong password only slows down guessing one attempt at a time. The app is meant for a home network, not the internet; the README says not to expose it without a reverse proxy that has its own login.
- **Files are not encrypted.** The server and its volume are under the owner's control. Rejected: encryption (key management with no safe place to keep the key on the same server).
- **No CSRF token (CSRF = another website making your browser send a request to this app):** changes use only `PUT` and `DELETE`. A browser sends those across websites only after asking permission first (a CORS preflight), and this server never grants it, so another site cannot change settings through a visitor's browser. The server also refuses a `PUT` whose `Content-Type` is not `application/json`. As an extra check, `PUT`/`DELETE` with an `Origin` header whose host differs from the request's `Host` are refused with 403 `bad_origin` (this blocks ordinary requests from other websites; requests without `Origin`, such as curl, pass; a reverse proxy must forward the original `Host`). **This check does not stop DNS rebinding** (a harmful website makes its own name point at this server, so the browser treats the app as part of that website; then `Origin` and `Host` both carry the website's name and match). The protection against that is `SETTINGS_PASSWORD`, which such a page cannot know; the README advises setting it when the network is not fully trusted. Rejected: an allow-list of host names in `.env` (would stop rebinding, but is extra setup for the user and breaks when the server's address changes).
- **Home list during an outage (no new data file):** the saved months are only useful if the app knows which homes exist. The last home list Tibber returned is kept in memory (separately from the 5-minute cache) and used when Tibber cannot be reached or rate limits, while storage is on. After a restart during an outage there is no list in memory, so the homes are taken from the saved folders (`/data/homes/<home ID>/`, only valid IDs with at least one saved month); those have no address or area, so the home picker shows the ID. Token problems (rejected or missing token) never use this fallback, so the setup screen still appears. `/api/status` still asks Tibber itself and says "token not checked" (`tokenValid: null`), which the page does not block on. Rejected: saving the home list to a file (`/data/homes.json`), which would be a data-model change for a small gain (the address after a restart during an outage).
- **Outage latch (don't keep knocking on a closed door):** when Tibber or eSett cannot be reached (no network answer, timeout, server error), the app stops asking that service for 2 minutes and answers from saved data at once. Before this, every request waited for the 15-second timeout plus a retry, so a page took about 70 seconds during an outage and a year view would have been unusable. Details:
  - It works **only while storage is on**. With storage off there is no saved data to show, so every request and "Try again" still asks Tibber and eSett directly. Switching storage off ends an active latch.
  - **Token problems never start it** (rejected or missing token), so the setup screen still appears. Rate limits and cancelled requests (the browser went away) don't start it either, and for eSett neither do "nothing published" and "unknown area", because those are answers, not an outage.
  - **Any other Tibber error starts it on purpose**, also an odd or broken answer from Tibber: the saved copy is the better answer for those too, and Tibber is asked again after 2 minutes.
  - **Any successful call ends it** at once. After the 2 minutes the next request tries again; if that fails, the latch starts again.
  - **The first request of an outage still waits** up to 15 seconds (plus retry) before the app knows Tibber is down; only the requests after it are fast.
  - The background download skips its pass while Tibber is latched and shows "Tibber unreachable" with the next try in an hour. The log gets one warning when an outage starts and one info line when the service is back.
  - Rejected: a shorter HTTP timeout (a slow but working Tibber would then fail), and a health check running in the background (more moving parts for the same result).
- **A write failure ends the background pass** (logged as an error, shown as a write problem in Settings); the next hourly pass tries again. This avoids one failed write and one Tibber request per month while the disk is full.
- **Format-version rule:** every saved file has a `version`. A file with a version the app does not know is treated as missing (logged, downloaded again, then replaced), so a future format change never breaks an older install. A damaged file is renamed to `.corrupt` and treated as missing.
- **Safe writing:** write to a `.tmp` file, flush to disk, rename over the real file; a `.tmp` left by a power cut is deleted at start. The old file is never half-overwritten.
- **Known limitation: eSett answering an empty list.** eSett answering "200 OK" with an empty list is treated as "not published", so after 30 days such a month is saved as final without a comparison. If eSett ever returned an empty list by mistake during the first history download, those months would stay without a comparison until the saved data is deleted (Settings) and downloaded again. Rejected: treating "not published" as final only before the first month that has a profile (more logic for an eSett incident not seen so far). The year view shows it ("Based on n of 12 months").
- **A month with unpublished area-profile hours is not settled.** eSett (or a late grid operator) publishes some days as zero values first. A month whose profile still has a zero slot is refreshed hourly and saved unsettled, so it cannot be frozen with those days missing from the comparison. The 30-day rule above still finalises it later, by which time eSett has published.
- **Saved fallback answers are not kept in the browser.** When the page shows *Saved data from …* because Tibber or eSett could not be reached, the browser does not remember that answer (the server does not cache it either). The next time the month is opened, Tibber is asked again, so the note never outlives the outage.
- **Settings refreshes the storage status every 5 seconds while it is open and storage is on** (not only while a download is shown). The server starts the history download a moment after the switch is turned on, so the first answer never says "Downloading"; polling while on is how the progress appears without reopening the panel.

## 2026-12-05 — Year view

Spec: `docs/specs/2026-12-05-year-view-design.md`. The browser loads the months of a calendar year through the ordinary month request (two at a time) and adds up the monthly results.

Decisions made while building it:

- **The year verdict is the sum of the unrounded monthly differences.** A monthly-average contract is settled month by month, so the honest yearly comparison is the sum of the twelve monthly comparisons. The sum uses the exact amounts, so it can differ by about 1–2 kr from adding up the rounded month figures (seen live: 357 kr vs 358 kr for 2024). The README says so. Rejected: summing rounded months (less exact, and the error grows with the number of months).
- **A tie counts as saved.** A month where both contracts cost the same (difference 0 kr) counts as "saved money" in the "n of 12 months saved money" summary, and a year total of exactly 0 kr uses the "saved" wording, as the month view already does, because hourly metering did not cost anything extra.
- **Area price label names its months.** The area average price uses only months that have an area profile. When those are not all the loaded months, the label lists them: consecutive months as a range ("Nov–Dec"), gaps as a list ("Jan, Mar"). Rejected: a "first–last" range, which would claim months that are not in the average.
- **"No comparison for {year} – no area profile is available"** (spec deviation). The spec said to name the month eSett's profile starts ("…starts in November 2023"). The year view only knows the months of the year it shows, so it names the start month only when that month is inside the year. For earlier years (for example 2021–2022) finding eSett's first month would need extra requests across years or a new API, so the text says "no area profile is available" instead.
- **"Loading {year}…" is announced once** (spec deviation: the spec said "Loading March…" per month). Screen readers hear one line while the year loads and the verdict when it is done, instead of twelve announcements.

## 2026-12-05 — Month-by-month chart: bars from zero, green and red

Asked for by the user after the live test: in 2026, December (in progress) had cost 90 kr extra, so the kr scale ran from below zero and every green bar started in the middle of the chart, which looked odd.

- **Every kr bar now grows up from zero at the bottom; the colour says which way it went.** Green "Saved (kr)" for months where hourly metering saved money (a tie counts as saved), red "Paid extra (kr)" for months where it cost more than the monthly-average contract. The red bar's height is the amount paid extra.
- **Not colour alone.** The two have separate legend entries, the tooltip names the one that applies ("Paid extra (kr): 90"), and the screen-reader lines say "saved" or "paid … extra". This matters because red and green are hard to tell apart for about 1 in 12 men.
- **Replaces** the year-view spec's "neutral (not red) below zero", chosen at first so that red/green colour blindness would not matter. The user prefers red for paying more, and the legend and tooltip words cover colour blindness.
- Rejected: keeping negative bars below zero and lining up the kWh and kr zero lines (wastes half the chart height on the kWh side in most years).

## 2026-12-05 — New name: Hourwise

The app was forked from [dhogborg/off-peak](https://github.com/dhogborg/off-peak) and has since been largely rebuilt, so it gets its own name to tell it apart from the original.

- **Name: Hourwise.** It says what the app answers: whether paying by the hour was the wise choice. Rejected: Timvis (Swedish "hour by hour"; less clear to non-Swedes), Spotcheck (too generic to find), Elkoll (sounds like any energy app). Nothing with "Tibber" in it: their trademark, and it could look official.
- **Credit kept visible.** The About panel (English and Swedish) and the top of the README say it is based on Off-peak by David Högborg, with a link. The AGPL-3.0 license and the GitHub fork link stay.
- **Renamed everywhere, not only on screen:** Docker image, container, service, app user, data volume (`hourwise-data`), server program, log line and Go module path (`github.com/calzonswe/hourwise/server`). Nothing was in production, so a clean break costs little; a half-renamed app would be confusing in logs and commands. The GitHub repository is renamed to `calzonswe/hourwise` by the owner (GitHub forwards the old address).
- **The compose file has a fixed project name (`hourwise`)**, so container and network names no longer depend on the folder the code is cloned into.
- **Old data volume is copied, not renamed.** Docker cannot rename a volume, and a new name means a new, empty volume. The README gives a one-time copy command that only reads `off-peak-data`, so the old copy stays as a fallback until the owner removes it.
- **The browser's saved language choice moves to a new key (`hourwise.lang`)**, so it resets once. Rejected: reading the old key as a fallback (extra code for a one-time, harmless reset).
- **Old specs and plans keep the name Off-peak:** they are a record of what was decided at the time.

## 2026-12-05 — Day and Week views, 15-minute prices

Spec: `docs/specs/2026-12-05-day-week-view-design.md`. Plan: `docs/plans/2026-12-05-day-week-view.md`.

- **"Quarter-hour readings" means 15-minute prices only.** Tibber's API reference and a live call with the owner's token (5 Dec 2026) agree: usage comes per hour at most (`QUARTER_HOURLY` usage is refused); prices come per 15 minutes (real 15-minute values from October 2025, the hourly price repeated before that). So the Day chart shows 15-minute prices; every kWh, cost and savings figure stays hourly. Rejected: true 15-minute usage from a Tibber Pulse (needs hardware and an always-on recorder: a separate project).
- **Day and Week are cut out of the month answers in the browser**, like the year view. They reuse the month cache, saved data and outage handling, and Day/Week/Month share one calculation. One new server request returns a day of 15-minute prices; it is cached in memory only (past days until restart, yesterday/today one hour) and never saved to disk. Rejected: new day/week periods on the server (duplicates the outage and saved-data logic); saving 15-minute prices (about 4× the saved data and a file-format migration).
- **A day's or week's savings use the month's contract price** (spec corrected before any code). A monthly-average contract charges one price for every kWh of the month, so a day is priced at that month's profile-weighted average, and the days of a month add up exactly to the month figure (checked on real November 2026 data: 82.77 kr both ways). Rejected: pricing each day with its own profile-weighted average (answers "what would a typical home have paid that day", not "what would my contract have cost", and does not add up to the month).
- **A partly priced week reports only its priced days** (kWh, cost, savings and price all cover the same days), and the card says "Based on n of 7 days". This happens only when a week touches a month whose area data is not published yet (its first ~2 days). Rejected: kWh and cost for all 7 days next to savings for some of them (the card would not add up).
- **The current month's contract price is labelled "so far".** It is computed from the days eSett has published, so the newest day's own prices are not in it yet; a recent, unusually cheap or expensive day can swing noticeably until the rest of the month is published. Seen live: 4 Dec 2026 showed "cost you 95 kr more" against December's price so far (2.19 kr/kWh), on an expensive day.
- **Day opens yesterday, Week the current week ("so far"); neither steps into the future.** Rejected: today/tomorrow with prices only (price planning, a different purpose); Week opening on the last complete week.
- **Amounts under 10 kr get one decimal in Day and Week**, so small days do not round to "0 kr". Elsewhere whole kronor as before.
- **A partial 15-minute answer is not drawn**; the chart falls back to hourly prices, so the price steps never misalign with the hourly bars. A failed 15-minute request leaves a warning in the browser console and the usual "tibber request failed" line in the server log.
- **Known limitations (deferred):** on a Monday the Week tab opens a week with no finished day yet ("No usage data for this week"); step back one week. Old 15-minute days are cached until restart in the shared 200-entry cache, so browsing ~200 days back can push cached months out (more Tibber calls only when local storage is off).
