import { expect, test } from 'vitest'
import { dailyChartData, dailySummary, describedBy, hourlyChartData, hourlySummary } from './chartData'
import { translate } from '../i18n'
import type { Day } from '../calc/types'

const colors = { usage: 'u', line1: 'a', line2: 'b', line3: 'c', grid: 'g', text: 't' }
const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('en', k, v)

const day: Day = {
  startTime: new Date('2026-11-02T23:00:00Z'),
  endTime: new Date('2026-11-03T22:00:00Z'),
  consumption: 20,
  totalCost: 24,
  actualKwhPrice: 1.2,
  potentialCost: 30,
  pricePeak: 2,
  priceTrough: 0.5,
}

test('daily: usage bars plus your price and monthly-contract price lines', () => {
  const d = dailyChartData([day], colors, t, 'en')
  expect(d.labels).toEqual(['3 Nov'])
  expect(d.datasets.map((s) => s.label)).toEqual([
    'Usage (kWh)',
    'Your price (kr/kWh)',
    'Monthly contract price (kr/kWh)',
  ])
  expect(d.datasets[0].data).toEqual([20])
  expect(d.datasets[1].data).toEqual([1.2])
  expect(d.datasets[2].data).toEqual([1.5])
})

test('daily: NaN prices become gaps (null)', () => {
  const empty: Day = { ...day, consumption: 0, actualKwhPrice: NaN, potentialCost: NaN }
  const d = dailyChartData([empty], colors, t, 'en')
  expect(d.datasets[1].data).toEqual([null])
  expect(d.datasets[2].data).toEqual([null])
})

test('hourly: 24 labels, bars, profile line and mean price line', () => {
  const zeros = Array.from({ length: 24 }, () => 0)
  const d = hourlyChartData({ consumption: zeros, profile: zeros, meanPrice: zeros.map(() => null) }, colors, t)
  expect(d.labels).toHaveLength(24)
  expect(d.labels?.[0]).toBe('00')
  expect(d.datasets).toHaveLength(3)
})

test('daily: NaN usage becomes a gap and lines do not span gaps', () => {
  const bad: Day = { ...day, consumption: NaN }
  const d = dailyChartData([bad], colors, t, 'en')
  expect(d.datasets[0].data).toEqual([null])
  expect(d.datasets[2].data).toEqual([null])
  for (const s of d.datasets.slice(1)) expect((s as { spanGaps?: boolean }).spanGaps).toBe(false)
})

test('hourly: NaN shares and prices become null; price line is dashed', () => {
  const nan = Array.from({ length: 24 }, () => NaN)
  const d = hourlyChartData({ consumption: nan, profile: nan, meanPrice: nan }, colors, t)
  for (const s of d.datasets) expect(s.data.every((v) => v === null)).toBe(true)
  expect((d.datasets[2] as { borderDash?: number[] }).borderDash).toEqual([2, 3])
  for (const s of d.datasets.slice(1)) expect((s as { spanGaps?: boolean }).spanGaps).toBe(false)
})

test('dailySummary: averages over finite days, omits prices when none', () => {
  expect(dailySummary([day, day], t, 'en')).toBe(
    'Days shown: 2. Your average price 1.20 kr/kWh, monthly contract average 1.50 kr/kWh.'
  )
  const empty: Day = { ...day, consumption: 0, actualKwhPrice: NaN, potentialCost: NaN }
  expect(dailySummary([empty], t, 'en')).toBe('Days shown: 1.')
})

test('hourlySummary: peak hours, skips household part when no profile', () => {
  const c = Array.from({ length: 24 }, (_, i) => (i === 18 ? 9 : 1))
  const p = Array.from({ length: 24 }, (_, i) => (i === 7 ? 9 : 1))
  const nulls = Array.from({ length: 24 }, () => null)
  expect(hourlySummary({ consumption: c, profile: p, meanPrice: nulls }, t)).toBe(
    'You use the most electricity around 18:00; the average household peaks around 07:00.'
  )
  expect(hourlySummary({ consumption: c, profile: nulls as unknown as number[], meanPrice: nulls }, t)).toBe(
    'You use the most electricity around 18:00.'
  )
})

test('describedBy: only links a description when there is text', () => {
  expect(describedBy('', 'x')).toBeUndefined()
  expect(describedBy('Some text', 'x')).toBe('x')
})
