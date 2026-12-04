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

/** Mean price per hour of day (24 entries, null where an hour has no prices). */
export function meanPricePerHour(price: PriceNode[]): (number | null)[] {
  const sums = emptyDay()
  const counts = emptyDay()
  for (const node of price) {
    const h = stockholmHour(new Date(node.startsAt))
    sums[h] += node.total
    counts[h] += 1
  }
  return sums.map((s, h) => (counts[h] === 0 ? null : s / counts[h]))
}
