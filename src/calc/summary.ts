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

/** Hour-of-day chart data for one period (also used for the year's combined period). */
export function hourlyOf(p: ApiPeriod): Summary['hourly'] {
  const nodes = toNodes(p)
  return {
    consumption: consumptionShares(nodes.consumption),
    profile: profileShares(nodes.profile),
    meanPrice: meanPricePerHour(nodes.price),
  }
}

export function summarize(p: ApiPeriod): Summary {
  const nodes = toNodes(p)
  const aggregation = aggregateDays(nodes.consumption, nodes.price, nodes.profile)

  // An empty or all-zero profile is as good as no profile: every day would be dropped.
  const profileAvailable = p.profileAvailable && p.profile.some((x) => x.value > 0)

  let verdict = computeVerdict(aggregation, profileAvailable)
  let daysCovered = aggregation.days.length

  if (!profileAvailable) {
    // Own numbers without the area comparison.
    const used = nodes.consumption.filter((c) => c.consumption != null)
    const consumption = used.reduce((s, c) => s + (c.consumption ?? 0), 0)
    const totalCost = used.reduce((s, c) => s + (c.unitCost ?? 0), 0)
    // A day counts as covered only with at least 23 hours' worth of slots.
    const slotsPerHour = p.resolution === 'PT15M' ? 4 : 1
    const perDay = new Map<string, number>()
    for (const c of used) {
      const key = stockholmDateKey(new Date(c.from))
      perDay.set(key, (perDay.get(key) ?? 0) + 1)
    }
    daysCovered = [...perDay.values()].filter((n) => n >= 23 * slotsPerHour).length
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
    hourly: hourlyOf(p),
    daysCovered,
    expectedDays: p.period.expectedDays,
  }
}
