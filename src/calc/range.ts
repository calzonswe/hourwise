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
