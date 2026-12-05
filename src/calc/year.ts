import type { ApiCorrection, ApiPeriod, ApiSource } from '../api/types'
import { hourlyOf, summarize, type Summary } from './summary'
import type { Verdict } from './verdict'

export type MonthStatus = 'ready' | 'loading' | 'failed' | 'not-started'
export interface YearMonth {
  month: string
  status: MonthStatus
  data?: ApiPeriod
}
export interface MonthRow {
  month: string
  status: MonthStatus
  kwh: number | null
  cost: number | null
  difference: number | null
}
export interface YearSummary {
  verdict: Verdict
  rows: MonthRow[]
  comparableMonths: string[]
  readyMonths: string[]
  /** failed or not-started */
  failedMonths: string[]
  /** [first, last] comparable month when not all ready months are comparable, else null */
  areaRange: string[] | null
  hourly: Summary['hourly']
  corrections: ApiCorrection[]
  /** per ready month, for saved-data notes */
  sources: ApiSource[]
  firstProfileMonth: string | null
}

/** Adds up the monthly summaries into one year result. Pure. */
export function summarizeYear(months: YearMonth[]): YearSummary {
  const rows: MonthRow[] = []
  const comparableMonths: string[] = []
  const readyMonths: string[] = []
  const failedMonths: string[] = []
  const corrections: ApiCorrection[] = []
  const sources: ApiSource[] = []
  const ready: ApiPeriod[] = []
  let firstProfileMonth: string | null = null

  let consumption = 0
  let totalCost = 0
  let compConsumption = 0
  let potential = 0
  let difference = 0

  for (const ym of months) {
    if (ym.status === 'failed' || ym.status === 'not-started') failedMonths.push(ym.month)
    if (ym.status !== 'ready' || !ym.data) {
      rows.push({ month: ym.month, status: ym.status, kwh: null, cost: null, difference: null })
      continue
    }
    const p = ym.data
    const v = summarize(p).verdict
    readyMonths.push(ym.month)
    ready.push(p)
    sources.push(p.source ?? { kind: 'live' })
    corrections.push(...p.profileCorrections)
    if (firstProfileMonth === null && p.profileAvailable) firstProfileMonth = ym.month

    const comparable = (v.kind === 'saved' || v.kind === 'cost-more') && v.difference !== null && v.potentialCost !== null
    if (v.kind !== 'empty') {
      consumption += v.consumption
      totalCost += v.totalCost
    }
    if (comparable) {
      comparableMonths.push(ym.month)
      compConsumption += v.consumption
      potential += v.potentialCost!
      difference += v.difference!
    }
    rows.push({
      month: ym.month,
      status: ym.status,
      kwh: v.kind === 'empty' ? null : v.consumption,
      cost: v.kind === 'empty' ? null : v.totalCost,
      difference: comparable ? v.difference : null,
    })
  }

  corrections.sort((a, b) => Date.parse(a.start) - Date.parse(b.start))

  const avgPrice = consumption > 0 ? totalCost / consumption : null
  let verdict: Verdict
  if (comparableMonths.length > 0) {
    verdict = {
      kind: difference >= 0 ? 'saved' : 'cost-more',
      consumption,
      totalCost,
      potentialCost: potential,
      difference,
      percent: potential > 0 ? (difference / potential) * 100 : null,
      avgPrice,
      areaAvgPrice: compConsumption > 0 ? potential / compConsumption : null,
    }
  } else {
    verdict = {
      kind: consumption > 0 ? 'unavailable' : 'empty',
      consumption,
      totalCost,
      potentialCost: null,
      difference: null,
      percent: null,
      avgPrice,
      areaAvgPrice: null,
    }
  }

  const areaRange =
    comparableMonths.length > 0 && comparableMonths.length < readyMonths.length
      ? [comparableMonths[0], comparableMonths[comparableMonths.length - 1]]
      : null

  return {
    verdict,
    rows,
    comparableMonths,
    readyMonths,
    failedMonths,
    areaRange,
    hourly: hourlyOf(combine(ready)),
    corrections,
    sources,
    firstProfileMonth,
  }
}

/** One synthetic period holding every ready month's consumption, prices and profile. */
function combine(ready: ApiPeriod[]): ApiPeriod {
  const first = ready[0]
  return {
    period: first?.period ?? { from: '', to: '', label: '', partial: false, expectedDays: 0 },
    resolution: first?.resolution ?? 'PT1H',
    consumption: ready.flatMap((p) => p.consumption),
    prices: ready.flatMap((p) => p.prices),
    profile: ready.flatMap((p) => p.profile),
    profileAvailable: ready.some((p) => p.profileAvailable),
    profileCorrections: [],
    gaps: [],
  }
}
