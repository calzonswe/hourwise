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
