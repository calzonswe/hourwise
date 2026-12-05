import type { ApiPeriod, ApiSource } from '../api/types'
import { dayRange } from '../calc/calendar'

const HOUR = 3_600_000

/**
 * A month answer covering `days`: 1 kWh every hour, a flat price and a flat
 * profile, so the month's contract price equals `price` exactly. A profile
 * of 0 means "eSett has not published": no contract price.
 */
export function makeMonth(
  label: string,
  days: string[],
  opts: { price: number; paidPerKwh: number; profile?: number; source?: ApiSource }
): ApiPeriod {
  const consumption: ApiPeriod['consumption'] = []
  const prices: ApiPeriod['prices'] = []
  const profile: ApiPeriod['profile'] = []
  for (const day of days) {
    const { from, to } = dayRange(day)
    for (let t = from.getTime(); t < to.getTime(); t += HOUR) {
      const start = new Date(t).toISOString()
      consumption.push({ start, kwh: 1, cost: opts.paidPerKwh })
      prices.push({ start, total: opts.price })
      profile.push({ start, value: opts.profile ?? 1 })
    }
  }
  return {
    period: {
      from: dayRange(days[0]).from.toISOString(),
      to: dayRange(days[days.length - 1]).to.toISOString(),
      label,
      partial: false,
      expectedDays: days.length,
    },
    resolution: 'PT1H',
    consumption,
    prices,
    profile,
    profileAvailable: true,
    profileCorrections: [],
    gaps: [],
    source: opts.source ?? { kind: 'live' },
  }
}
