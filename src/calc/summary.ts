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
