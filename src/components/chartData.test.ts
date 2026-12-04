import { expect, test } from 'vitest'
import { dailyChartData, hourlyChartData } from './chartData'
import { translate } from '../i18n'
import type { Day } from '../calc/types'

const colors = { usage: 'u', line1: 'a', line2: 'b', line3: 'c', grid: 'g', text: 't' }
const t = (k: Parameters<typeof translate>[1]) => translate('en', k)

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
