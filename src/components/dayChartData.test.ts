import { expect, test } from 'vitest'
import { translate } from '../i18n'
import { dayRange } from '../calc/calendar'
import { slicePeriod } from '../calc/range'
import { makeMonth } from '../test/rangeFixture'
import { dayChartData, daySummary } from './dayChartData'
import type { ChartColors } from './chartColors'

const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('en', k, v)
const c: ChartColors = { usage: 'u', line1: 'a', line2: 'b', line3: 'g', bad: 'r', grid: 'x', text: 'y' }
const LATER = new Date('2026-12-20T12:00:00Z')

function day(dayKey: string) {
  const m = makeMonth(dayKey.slice(0, 7), [dayKey], { price: 2, paidPerKwh: 1.8 })
  m.consumption[18].kwh = 5 // a peak at 18:00
  const { from, to } = dayRange(dayKey)
  return slicePeriod([m], from, to, LATER)
}

const quarter = (dayKey: string) => {
  const { from, to } = dayRange(dayKey)
  const out = []
  for (let t0 = from.getTime(); t0 < to.getTime(); t0 += 900_000) out.push({ start: new Date(t0).toISOString(), total: 1 + (t0 / 900_000) % 4 / 10 })
  return out
}

test('hourly bars, a typical-home line that adds up to the same total, 15-minute prices on their own axis', () => {
  const d = day('2026-12-03')
  const r = dayChartData(d, quarter('2026-12-03'), c, t)
  expect(r.labels).toHaveLength(24)
  expect(r.labels[0]).toBe('00')
  expect(r.labels15).toHaveLength(96)
  expect(r.labels15?.[1]).toBe('00:15')
  const [bars, typical, price] = r.data.datasets
  expect(bars.label).toBe('Your usage (kWh)')
  expect(bars.data[18]).toBe(5)
  expect(typical.label).toBe('Typical home, same total (kWh)')
  const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0)
  expect(sum(typical.data)).toBeCloseTo(sum(bars.data), 9)
  expect(price.label).toBe('Price per 15 min (kr/kWh)')
  expect(price.data).toHaveLength(96)
  expect((price as { xAxisID?: string }).xAxisID).toBe('x15')
})

test('without 15-minute prices the hourly prices are drawn', () => {
  const r = dayChartData(day('2026-12-03'), null, c, t)
  expect(r.labels15).toBeNull()
  const price = r.data.datasets[r.data.datasets.length - 1]
  expect(price.label).toBe('Price per hour (kr/kWh)')
  expect(price.data).toHaveLength(24)
})

test('a partial 15-minute answer falls back to hourly prices', () => {
  const d = day('2026-12-03')
  const half = quarter('2026-12-03').slice(0, 48)
  const r = dayChartData(d, half, c, t)
  expect(r.labels15).toBeNull()
  const price = r.data.datasets[r.data.datasets.length - 1]
  expect(price.label).toBe('Price per hour (kr/kWh)')
  expect(daySummary(d, half, t, 'en')).toBe(daySummary(d, null, t, 'en'))
})

test('clock-change day: 25 hours, 100 quarters', () => {
  const r = dayChartData(day('2026-10-25'), quarter('2026-10-25'), c, t)
  expect(r.labels).toHaveLength(25)
  expect(r.labels15).toHaveLength(100)
})

test('no typical-home line before the area data is published', () => {
  const d = day('2026-12-03')
  d.profile = d.profile.map((p) => ({ ...p, value: 0 }))
  const labels = dayChartData(d, null, c, t).data.datasets.map((s) => s.label)
  expect(labels).not.toContain('Typical home, same total (kWh)')
})

test('screen-reader summary names the peak hour and the price range', () => {
  expect(daySummary(day('2026-12-03'), null, t, 'en')).toBe(
    'You used the most electricity around 18:00. Prices ranged from 2.00 kr/kWh to 2.00 kr/kWh.'
  )
})

test('an hour with usage but no hourly price keeps its bar and gets an empty price point', () => {
  const d = day('2026-12-03')
  d.prices = d.prices.filter((_, i) => i !== 5)
  const r = dayChartData(d, null, c, t)
  expect(r.labels).toHaveLength(24)
  const bars = r.data.datasets[0]
  const price = r.data.datasets[r.data.datasets.length - 1]
  expect(bars.data[5]).toBe(d.consumption[5].kwh)
  expect(price.data).toHaveLength(24)
  expect(price.data[5]).toBeNull()
  expect(price.data[6]).toBe(2)
})

test('15-minute prices are in time order and line up with their labels', () => {
  const q = quarter('2026-12-03')
  const r = dayChartData(day('2026-12-03'), [...q].reverse(), c, t)
  const price = r.data.datasets[r.data.datasets.length - 1]
  expect(price.data[0]).toBe(q[0].total)
  expect(r.labels15?.[72]).toBe('18:00')
  expect(price.data[72]).toBe(q[72].total)
})
