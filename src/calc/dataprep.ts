import { stockholmDateKey } from './time'
import type { Aggregation, ConsumptionNode, Day, PriceNode, ProfileNode } from './types'

interface Slot {
  time: Date
  consumption?: ConsumptionNode
  price?: PriceNode
  profile?: ProfileNode
}

/**
 * Sorts the three datasets into time slots, groups the slots into Stockholm
 * calendar days and computes per-day costs. Days with any missing value are skipped.
 */
export function aggregateDays(
  consumption: ConsumptionNode[],
  price: PriceNode[],
  profile: ProfileNode[]
): Aggregation {
  const index: { [key: string]: Slot } = {}
  const slot = (time: Date): Slot => {
    const key = time.toISOString()
    if (!index[key]) index[key] = { time }
    return index[key]
  }

  for (const p of price) slot(new Date(p.startsAt)).price = p
  for (const c of consumption) slot(new Date(c.from)).consumption = c
  for (const p of profile) slot(new Date(p.time)).profile = p

  // Slots with all three values. Some grid operators publish late, so a zero
  // profile value marks the slot as not usable for the weighted period price.
  const cleanSlots = Object.values(index)
    .filter((s) => s.price !== undefined && s.profile !== undefined && s.consumption !== undefined)
    .map((s) => ({ ...s, completeDsoData: s.profile!.value > 0 }))

  const groups: { [key: string]: Slot[] } = {}
  for (const key in index) {
    const s = index[key]
    const day = stockholmDateKey(s.time)
    if (!groups[day]) groups[day] = []
    groups[day].push(s)
  }

  const days: Day[] = []
  for (const key in groups) {
    const slots = groups[key]
    if (slots.length === 0) continue

    const consumptions = slots.map((s) => s.consumption)
    const prices = slots.map((s) => s.price)
    const profiles = slots.map((s) => s.profile)

    let valid = true
    for (let i = 0; i < consumptions.length; i++) {
      if (!consumptions[i] || !prices[i] || !profiles[i]) {
        valid = false
        break
      }
    }
    if (!valid) continue

    const used = consumptions.map((v) => (v && v.consumption != null ? v.consumption : 0))
    const priceValues = prices.map((v) => (v ? v.total : 0))
    const profileValues = profiles.map((v) => (v ? v.value : 0))

    const totalConsumption = used.reduce((prev, curr) => prev + curr)
    const totalCost = consumptions
      .map((v) => (v && v.unitCost != null ? v.unitCost : 0))
      .reduce((prev, curr) => prev + curr)
    const potentialCost = totalProfiledCost(used, priceValues, profileValues)

    let pricePeak = 0
    let priceTrough = 999
    for (const p of priceValues) {
      if (p > pricePeak) pricePeak = p
      if (p < priceTrough) priceTrough = p
    }

    days.push({
      startTime: slots[0].time,
      endTime: slots[slots.length - 1].time,
      consumption: totalConsumption,
      actualKwhPrice: totalCost / totalConsumption,
      potentialCost,
      totalCost,
      pricePeak,
      priceTrough,
    })
  }

  const usable = cleanSlots.filter((s) => s.completeDsoData)
  return {
    days,
    weightedAverage: weightedPeriodPrice(
      usable.map((s) => s.price!.total),
      usable.map((s) => s.profile!.value)
    ),
    totalConsumption: sum(days.map((d) => d.consumption)),
  }
}

/**
 * What a customer without hourly metering pays for `consumption`: the total is
 * spread over the slots following the area profile, then priced slot by slot.
 */
export function totalProfiledCost(consumption: number[], prices: number[], profile: number[]): number {
  const totalConsumed = consumption.reduce((prev, value) => prev + value)
  const totalProfile = profile.reduce((prev, curr) => prev + curr)
  const share = profile.map((value) => value / totalProfile)

  let paid = 0
  for (let i = 0; i < prices.length; i++) {
    paid += totalConsumed * share[i] * prices[i]
  }
  return paid
}

/** Average price over a period, weighted by the area profile. */
export function weightedPeriodPrice(prices: number[], profile: number[]): number {
  const totalProfile = sum(profile)
  const share = profile.map((value) => value / totalProfile)
  return prices.reduce((acc, price, i) => acc + price * share[i], 0)
}

function sum(series: number[]): number {
  return series.reduce((prev, curr) => prev + curr, 0)
}
