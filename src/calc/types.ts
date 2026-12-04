export interface ConsumptionNode {
  from: string
  to?: string
  unitCost: number | null
  consumption: number | null
}

export interface PriceNode {
  startsAt: string
  total: number
}

export interface ProfileNode {
  time: string
  value: number
}

export interface Day {
  startTime: Date
  endTime: Date
  /** Total consumption in kWh */
  consumption: number
  /** SEK per kWh actually paid. NaN when the day has zero consumption; chart code must treat NaN as a gap. */
  actualKwhPrice: number
  /** SEK paid with hourly metering */
  totalCost: number
  /** SEK that would have been paid on a profile (monthly-average) contract. NaN for an all-zero profile day; chart code must treat NaN as a gap. */
  potentialCost: number
  pricePeak: number
  priceTrough: number
}

export interface Aggregation {
  days: Day[]
  totalConsumption: number
  weightedAverage: number
}
