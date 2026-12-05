import type { ApiPeriod } from '../api/types'
import { octoberFixture } from '../calc/fixtures/october2026'

/** October 2026 fixture in the server's response shape. */
export function octoberApiPeriod(overrides: Partial<ApiPeriod> = {}): ApiPeriod {
  const f = octoberFixture()
  return {
    period: {
      from: '2026-09-30T22:00:00Z',
      to: '2026-10-31T23:00:00Z',
      label: '2026-10',
      partial: false,
      expectedDays: 31,
    },
    resolution: 'PT1H',
    consumption: f.consumption.map((c) => ({ start: c.from, kwh: c.consumption, cost: c.unitCost })),
    prices: f.price.map((p) => ({ start: p.startsAt, total: p.total })),
    profile: f.profile.map((p) => ({ start: p.time, value: p.value })),
    profileAvailable: true,
    profileCorrections: [],
    gaps: ['2026-10-12'],
    source: { kind: 'live' },
    ...overrides,
  }
}
