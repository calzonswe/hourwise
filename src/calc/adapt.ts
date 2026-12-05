import type { ApiPeriod } from '../api/types'
import type { ConsumptionNode, PriceNode, ProfileNode } from './types'

/** Maps the server's response to the node shapes the calculation code uses. */
export function toNodes(p: ApiPeriod): {
  consumption: ConsumptionNode[]
  price: PriceNode[]
  profile: ProfileNode[]
} {
  return {
    consumption: p.consumption.map((c) => ({ from: c.start, consumption: c.kwh, unitCost: c.cost })),
    price: p.prices.map((x) => ({ startsAt: x.start, total: x.total })),
    profile: p.profile.map((x) => ({ time: x.start, value: x.value })),
  }
}
