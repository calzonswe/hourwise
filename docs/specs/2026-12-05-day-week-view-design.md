# Day and week views — design

- **Status:** Implemented 2026-12-05 (approved and corrected before any code: Day and Week savings use the month's contract price; deviations and rulings recorded in `docs/decisions.md`).
- **Builds on:** `docs/specs/2026-12-04-modernize-and-redesign-design.md` (month view, calculation, layout, i18n), `docs/specs/2026-12-05-local-storage-design.md` (saved months), `docs/specs/2026-12-05-year-view-design.md` (browser adds up month answers).

## Goal

Two new tabs, **Day** and **Week**, that show usage, cost and whether hourly metering paid off for a single day or a Monday–Sunday week. The Day tab also shows Tibber's new **15-minute prices**.

## What Tibber offers (checked 2026-12-05)

- Tibber's API reference (developer.tibber.com) and a live call with the owner's token agree:
  - **Usage** (`consumption`) comes by `HOURLY`, `DAILY`, `WEEKLY`, `MONTHLY` or `ANNUAL`. Asking for `QUARTER_HOURLY` usage is refused ("does not exist in EnergyResolution").
  - **Prices** (`priceInfoRange`) come by `HOURLY`, `DAILY` or `QUARTER_HOURLY`, at most 672 values per request.
  - From **October 2025** the 15-minute prices really vary within the hour. For earlier days Tibber returns the hourly price four times.
- eSett publishes the area household pattern in 15-minute steps. It runs about **2 days behind**: on 5 Dec the pattern for 4 Dec was still all zeros, 3 Dec was complete.

So the quarter-hour feature is **15-minute prices shown in the Day chart**. All usage, cost and comparison figures stay hourly. That is also how hourly metering is billed.

## Decisions (from the brainstorm)

| Question | Chosen | Rejected |
|---|---|---|
| Quarter-hour data | 15-minute prices shown in the Day chart; calculations stay hourly | Skip it; true 15-minute usage from a Tibber Pulse (needs hardware and an always-on recorder: separate project) |
| Day tab content | Savings card + one chart (hourly usage, 15-minute price, typical-home line) | Month layout for one day (two charts showing the same 24 hours) |
| Week | Calendar week Monday–Sunday (Swedish/ISO week numbers), Month layout | Rolling last 7 days |
| Where they open | Day: yesterday. Week: the current week "so far". Cannot step past these | Allow today/tomorrow with prices only; Week opens on the last complete week |
| How a day's or week's savings are worked out | Your kWh in the day/week × **that month's** contract price (the month view's profile-weighted average), against what you paid by the hour. The days of a month add up exactly to the month figure | Pricing each day with its own profile-weighted average (answers "what would a typical home have paid that day", not "what would my contract have cost"; days would not add up to the month) |
| How it is built | Browser cuts the day or week out of the ordinary month answer(s); one new small server request for a day's 15-minute prices | New `day`/`week` periods on the server (duplicates the outage and saved-data logic); saving 15-minute prices on disk (about 4× the saved data and a file-format migration) |

## What the user sees

### Tabs and addresses
- The tab row becomes **Day · Week · Month · Year · Last 32 days** (Swedish: **Dag · Vecka · Månad · År · Senaste 32 dagarna**).
- Addresses: `?day=2026-12-04` and `?week=2026-W49` (plus `home=` as today). `parseView`/`serializeView` gain the `day` and `week` kinds.
- A malformed value, today or a later day, or a week after the current one falls back to the default view (last month), as invalid months do today.
- Pressing **Day** opens yesterday; pressing **Week** opens the current week. Both in Stockholm time.

### Day tab
- **Header:** "‹ Friday 4 December 2026 ›" (Swedish: "fredag 4 december 2026"). The arrows step one day. "›" is disabled on yesterday. "‹" is always enabled.
- **Sidebar:** the same card as the month view:
  - the verdict ("You saved 3.2 kr" / "Hourly metering cost you 1.4 kr more")
  - energy used, your average price, **monthly contract price (November)**, energy cost. For a week spanning two months the label names both months and the value is the kWh-weighted mix of the two prices.
- **Amounts under 10 kr are shown with one decimal** in the Day and Week views (verdict and energy cost), so small days do not round to "0 kr". From 10 kr up, whole kronor as elsewhere.
- **One chart, "Hour by hour":**
  - **Bars:** your usage per hour (kWh, left axis).
  - **Stepped line:** your price per 15 minutes (kr/kWh, right axis). It falls back to the hourly price (see Errors).
  - **Dotted line, "Typical home, same total":** the area household pattern for that day, scaled so it adds up to your own total for the day (kWh, left axis). It is left out when the day has no pattern yet.
  - A day when the clock changes has 23 or 25 hours, and the chart shows them all.
  - The "What does this mean?" disclosure explains the three series in plain words.

### Week tab
- **Header:** "‹ Week 49 · 30 Nov – 6 Dec 2026 ›". The current week reads "Week 49 so far (30 Nov – 4 Dec)", ending on yesterday. "›" is disabled on the current week.
- **Layout:** the same as the month view:
  - the savings card
  - **Day by day** (up to 7 days)
  - **By hour of day**, averaged over the week's days
- A week that spans two months or two years works normally (for example week 1 of 2027 starts on Monday 4 January 2027; week 53 of 2026 runs 28 Dec 2026 – 3 Jan 2027).

### Notes shown on the page
- **No contract price yet** (the month has no published area pattern at all; in practice the first ~2 days of each month, and months before eSett's data starts): the own numbers are shown without a verdict, with the note "The comparison appears when eSett publishes the area data, usually within 2 days." Yesterday normally does get a verdict, because the contract price only needs some days of the month.
- **Current month:** its contract price is "so far" and can still move a little until the month ends, the same caveat as the month view.
- **No usage at all** for the day or week: "No usage data for this day" / "… for this week" (the existing empty view).
- **Saved data:** shown with the existing "Saved data from …" note.

## How the numbers are worked out

### Data loading (browser)
- **Which months to load:**
  - Day: the month that contains the day.
  - Week: the one or two months its days fall in.
- **How they load:** through the existing month request and the same in-memory store as the month and year views (`loadPeriod`/`peekPeriod`). Stepping within a month needs no new request.
- **Cutting out the range:** a new pure function `slicePeriod(months, from, to)` builds one `ApiPeriod` for the half-open Stockholm range [from, to):
  - It keeps the consumption, price and profile slots that start inside the range. When two months are involved, it joins them in time order.
  - It keeps `gaps` inside the range.
  - It sets `period` to the range, with `partial` and `expectedDays` worked out for the range.
  - It keeps `profileCorrections` inside the range.
  - It takes the `source` note from the months used, so a saved month shows the saved note.
- **How the savings are worked out** (new pure function `summarizeRange(months, from, to)`):
  - For each month the range touches, take that month's **contract price** = the `weightedAverage` the month view already computes from the **whole month's** data (`aggregateDays(...).weightedAverage`).
  - For the range's own slots (via `slicePeriod`), compute `aggregateDays` as today: complete days, kWh, cost paid by the hour.
  - Contract cost = Σ over months (kWh of the range's complete days in that month × that month's contract price). Difference = contract cost − cost paid. Verdict kinds, percent and the "empty" / "unavailable" rules are as in `computeVerdict`.
  - "Unavailable" when any month touched has no contract price; for a week touching two months where only one has a price, the verdict covers the days of the month that has one and the card says "Based on n of 7 days".
  - Because every kWh of a month is priced at the same contract price, the day verdicts of a month add up exactly to the month verdict.
- The daily and hour-of-day charts and the "typical home" line use the sliced data as they do today (they describe usage patterns, not the contract).
- **Date helpers** (pure, Stockholm time):
  - yesterday
  - the ISO week of a date and its Monday
  - stepping by one day or one week
  - the start and end of a day or week as instants (handling 23- and 25-hour days)
  - Week labels use ISO-8601 week numbering, which is the Swedish convention.

### 15-minute prices (new server request, Day only)
- **Request:** `GET /api/prices?home=<id>&day=YYYY-MM-DD`. The answer is `{ "day": "...", "resolution": "PT15M", "prices": [{ "start": ..., "total": ... }] }`, with 92, 96 or 100 values depending on the clock change.
- **How the server gets them:** through the existing Tibber client with `QUARTER_HOURLY` resolution and the existing wrapper. That means the same token handling, the outage latch ("Tibber unreachable") and the same log lines.
- **Checks:** the home must be one of the account's homes. The day must match `^\d{4}-\d{2}-\d{2}$`, be a real date and not lie in the future (today is allowed). Anything else gets `400` with a clear message and one log line, as `/api/period` does.
- **Caching:** answers go into the existing in-memory cache.
  - A day before yesterday is final, so it is kept for a long time (same TTL as a settled month).
  - Yesterday and today are kept for one hour.
  - Requests for the same day at the same time are merged (the existing `fetchOnce`).
- **Not saved to disk** (decided). The hourly prices the calculation needs are already in the saved months.

## Errors and edge cases

| Situation | What happens |
|---|---|
| 15-minute price request fails (Tibber down, rate limit, any error) | The Day chart draws the hourly prices from the month data, with the note "15-minute prices are not available right now; showing hourly prices." The rest of the page works. The server logs one line with the reason. |
| Month request fails | As today: saved data if storage is on, otherwise the error view with *Try again*. |
| Tibber rejects the token | As today: the setup screen. |
| Day/week before the first data | The empty view. The back arrow stays enabled (no extra request to find the first day). |
| Week where only one of its two months has a contract price | The verdict covers the days of the month that has one, and the card says "Based on n of 7 days", in the same style as the year view's "Based on n of 12 months". |
| Clock-change days | 23 or 25 hourly slots and 92 or 100 price slots. Tests cover both. |
| eSett spike corrections inside the range | The existing "Corrected: …" note is shown when the correction falls in the day or week. |

## Text (i18n)

New English and Swedish strings:
- the two tab names
- the day and week headers (including "so far")
- the chart title and legend names
- the "typical home" explanation
- the 15-minute fallback note
- the "comparison appears later" note
- the "Based on n of 7 days" line
- the week empty view

Dates and week numbers are formatted with `Intl` in the page language.

## Testing (tests written first)

- **Date helpers:**
  - ISO weeks across year ends: 2026-W53, 2027-W01, and a year whose week 1 starts in December
  - weeks spanning two months
  - yesterday around midnight in Stockholm
  - 23- and 25-hour days (29 Mar 2026, 25 Oct 2026)
- **`slicePeriod`:**
  - exact slot counts for normal days and clock-change days
  - joining two months
  - gaps, corrections and source carried through correctly
- **Cross-check:** on the October 2026 golden fixture, the sum of the 31 day differences equals the month verdict's difference within 0.01 kr, and so does the sum of the week differences when each week is limited to October's days. A week spanning two months equals its Monday-to-month-end part plus its month-start-to-Sunday part.
- **Server `/api/prices`:**
  - a correct answer
  - malformed, impossible and future days
  - an unknown home
  - Tibber down, which sets the outage latch and returns an error with a log line
  - cache hits
  - the 15-minute Tibber call made with the right resolution and count on a clock-change day
- **Screens:**
  - tab order and addresses
  - arrow limits (yesterday, current week)
  - the one-decimal amounts
  - the "comparison appears later" note
  - the hourly-price fallback note
  - the week "so far" header
- **Live checks:**
  - **The fake-data setup** (`docker-compose.verify.yml`). The fake API learns to return `QUARTER_HOURLY` prices. New README screenshots of Day and Week come from this setup.
  - **The owner's real data:**
    - November 2026: day and week totals against the month figure, which matched the invoice within 2 kr
    - the 15-minute line for 4 Dec 2026
    - the fallback, by blocking Tibber with `docker network disconnect`

## Out of scope

- 15-minute usage (Tibber does not offer it; Tibber Pulse would be a separate project).
- Today and tomorrow with prices only (price planning).
- Saving 15-minute prices on disk.
- A rolling "last 7 days" view.
