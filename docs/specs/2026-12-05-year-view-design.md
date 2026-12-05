# Year view — design

- **Status:** Implemented 2026-12-05 (approved 2026-12-05; deviations recorded in `docs/decisions.md`).
- **Depends on:** local data storage (separate spec, brainstormed next). Build order: storage first, then this year view. The year view works without storage too (see "Errors and edge cases").
- **Builds on:** `docs/specs/2026-12-04-modernize-and-redesign-design.md` (month view, calculation, layout, i18n).

## Goal

Show a whole calendar year at once: how much electricity was used, what it cost, and whether hourly metering paid off compared with a monthly-average contract, month by month and for the year in total.

## Decisions (from the brainstorm)

| Question | Chosen | Rejected |
|---|---|---|
| Which year | Calendar year (2026), stepped with arrows; current year shows "so far" | Rolling last 12 months |
| What the page shows | Verdict + month-by-month chart + hour-of-day chart | Verdict + month chart only; verdict + table |
| Months without a comparison | Sum the months that have one and say which (e.g. "Based on 2 of 12 months") | Only show a verdict for complete years; never sum |
| How it is built | Browser loads the 12 months through the existing month request (2 at a time) and adds them up | New server endpoint with a year of raw data; server-side year calculation (would duplicate the maths in Go) |
| Order | Local storage first, then the year view | Year view first |

Why the year verdict is a **sum of monthly verdicts**: a monthly-average contract is settled month by month, so the honest yearly comparison is the sum of the twelve monthly comparisons, not one average over the year.

## What the user sees

### Navigation
- A third button **"Year"** ("År") next to "Month" and "Last 32 days".
- In year mode the arrows step a year at a time: "‹ 2026 ›". "›" is disabled for the current year (Stockholm time). "‹" is disabled while the shown year has no data at all, so stepping back stops at the first empty year (see Edge cases).
- URL: `?year=2026` (plus `home=` as today). `parseView`/`serializeView` gain the `year` kind. A year in the future, or not matching `^\d{4}$`, falls back to the default period (last month), as invalid months do today.
- Switching from year to month mode opens January of that year, or the current month if the year is the current year. Switching from month to year opens that month's year.

### Sidebar (same place and style as the month view)
- **Verdict:** "In 2026 you saved 640 kr" / "In 2026 hourly metering cost you 52 kr more" (sv: "Under 2026 sparade du 640 kr" / "Under 2026 kostade timmätning dig 52 kr mer"), with the percentage as today. The current year reads "2026 so far" in the caption.
- **Four numbers:** Energy used, Your average price, Area average price, Energy cost.
- **Notes**, in this order, each only when it applies:
  1. Coverage: "Based on 11 of 12 months" (months with a comparison ÷ months in the period).
  2. Failed months: "March couldn't be loaded" with a **Try again** button.
  3. Corrections: the "Corrected: …" eSett notes from all months, collected (one line per correction; when there are more than 3, the count and the first one, using the existing `metrics.correctedMany` wording).
  4. Saved data notes (only with local storage on; wording is defined in the storage spec).
  5. The existing VAT / energy cost note.
- **No comparison at all** in the year: instead of the verdict, "No comparison for 2022 – the area profile starts in November 2023" ("Ingen jämförelse för 2022 – områdesprofilen börjar i november 2023"). The month of the first profile comes from the first month that has `profileAvailable`, not from a constant.

### Month-by-month chart (new)
- One usage bar per month (kWh). A second bar shows "saved / paid extra" per month in kr, always growing up from zero: green "Saved (kr)" when hourly metering saved money, red "Paid extra (kr)" when it cost more (changed after the live test; see `docs/decisions.md`).
- Months without a comparison show the bar but no saved value, and the tooltip and screen-reader text say "no comparison".
- Months not yet loaded show an empty slot with "Loading…"; failed months show "couldn't load".
- Tapping a month (or focusing it and pressing Enter) opens that month in month view.
- A one-sentence text summary for screen readers, as for the existing charts: e.g. "Best month: March, saved 120 kr. 10 of 12 months saved money."
- "What does this mean?" panel, as the other charts.

### Hour-of-day chart
- The existing chart and its summary sentence, built from all hours of the loaded months together.

### Loading
- The page shows the layout at once and fills in month by month; a polite status line announces progress ("Loading March…"), reusing the single status announcer.

## How the numbers are worked out

### Data loading
- New hook `useYearData(home, year)`: requests the months of the year in order (January first) through the existing client call for one month, **at most 2 in flight**. For the current year it stops at the current Stockholm month.
- It shares the browser memory used by `usePeriodData`, so a month loaded by the year view is instant in the month view and the other way round. Expiry rules are unchanged (partial months, gaps, no profile: 1 h).
- Changing year, home or period kind aborts requests still in flight (`AbortController`); late answers are dropped by key, as `usePeriodData` already does.
- On a `rate_limited` answer the hook starts no further months; the remaining months become "not loaded" with Try again.
- Try again reloads only the months that failed or were not started.

### Per-month calculation
- Each month is summarised by the existing `summarize(ApiPeriod)`; no change to the month calculation.

### Year calculation (new, pure function `summarizeYear`)
Input: the list of loaded months with their `Summary` and `ApiPeriod`. Output:
- **Comparable months:** months whose verdict kind is `saved` or `cost-more`.
- **Verdict difference:** sum of `difference` over comparable months. **Percent:** that sum ÷ sum of `potentialCost` over comparable months × 100. Kind: `saved` if the sum ≥ 0 (a tie is shown as saved, as in the month view), else `cost-more`. If no month is comparable: kind `unavailable`.
- **Energy used / Energy cost:** sums of `consumption` / `totalCost` over all loaded months with data.
- **Your average price:** energy cost ÷ energy used.
- **Area average price:** sum of `potentialCost` ÷ sum of `consumption` over comparable months only. When the comparable months are not all loaded months, the label gets the month range, e.g. "Area average price (Nov–Dec)", so two prices covering different months are never shown side by side without saying so.
- **Per-month rows** for the chart: month, kWh, energy cost, difference (or null when not comparable), status (`ready`, `loading`, `failed`, `not-started`).
- **Hour-of-day data:** the existing histogram functions run on the concatenated consumption, price and profile nodes of all loaded months.
- **Corrections:** concatenation of all months' `profileCorrections`, in time order.

### Server
- No change for the year view. It already serves one month per request and keeps settled months in memory. With local storage it will answer from disk when the upstream services fail (storage spec).

## Errors and edge cases

| Case | Behaviour |
|---|---|
| One or more months fail | Other months shown; failed months marked in the chart; sidebar note names them with Try again; verdict and totals are over loaded months and the coverage note says so. |
| Tibber rate limit | Server retries once (existing). Browser then stops starting new months; Try again for the rest. |
| Token rejected | Existing setup screen. |
| Leaving mid-load | In-flight requests aborted; late answers ignored. |
| Year with usage but no comparison | Charts shown; sidebar "No comparison for {year} – the area profile starts in {month}". |
| Year with no data at all | Empty state as today ("No data for this period"). "‹" is disabled on a year whose months all came back without consumption, so stepping back can land on at most one empty year (for this account: 2020). |
| Current year | "{year} so far ({1 Jan – 5 Dec})"; months up to and including the current one; the month in progress counts with the days it has. |
| Clock changes, gaps, eSett zeros and spikes | Handled per month by the existing month logic; nothing new at year level. |
| With local storage on | A month that cannot be fetched is served from storage with a note (defined in the storage spec); the "One or more months fail" row above applies only to months never stored. |

## Text (i18n)

All new user-facing text goes through `src/i18n/en.ts` and `src/i18n/sv.ts`: the Year button, year verdict headings, "so far" caption, coverage note, failed-month note, no-comparison note, month chart title, legend, summary sentence, explain text, and "Area average price ({range})".

## Testing

- **Year calculation** (`summarizeYear`), with fixtures: full year; partial year (only Nov–Dec comparable, checks the "(Nov–Dec)" label); year without comparison (`unavailable`); a failed month; tie (saved 0 kr); corrections collected in order.
- **Loading** (`useYearData`): at most 2 requests in flight; January first; stops at the current month; abort on year change; Try again reloads only failed/not-started months; rate limit stops new requests; shares memory with the month view.
- **View state:** `?year=` parse and serialize; invalid and future years fall back; mode switches pick the documented month/year.
- **Components:** Year button and arrow limits; tapping or Enter on a month opens it; all notes in English and Swedish; screen-reader summaries; keyboard only.
- **Browser check:** fake data stack first, then real data for 2026 (so far), 2024 (full year) and 2022 (no comparison). Check that each year's verdict equals the sum of the monthly verdicts shown in the month view.

## Out of scope

- Comparing years against each other (e.g. 2025 vs 2026 side by side).
- Rolling 12 months.
- Any change to the monthly calculation.
- Storage itself (own spec).
