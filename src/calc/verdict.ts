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
