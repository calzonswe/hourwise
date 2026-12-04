import { expect, test } from 'vitest'
import { computeVerdict } from './verdict'
import type { Aggregation, Day } from './types'

const day = (consumption: number, totalCost: number): Day => ({
  startTime: new Date('2026-11-01T00:00:00Z'),
  endTime: new Date('2026-11-01T23:00:00Z'),
  consumption,
  totalCost,
  actualKwhPrice: totalCost / consumption,
  potentialCost: 0,
  pricePeak: 0,
  priceTrough: 0,
})

const agg = (days: Day[], weightedAverage: number): Aggregation => ({
  days,
  weightedAverage,
  totalConsumption: days.reduce((s, d) => s + d.consumption, 0),
})

test('saved: hourly cost below monthly-average cost', () => {
  const v = computeVerdict(agg([day(100, 80), day(100, 100)], 1.0), true)
  expect(v.kind).toBe('saved')
  expect(v.totalCost).toBe(180)
  expect(v.potentialCost).toBe(200)
  expect(v.difference).toBe(20)
  expect(v.percent).toBeCloseTo(10)
  expect(v.consumption).toBe(200)
  expect(v.avgPrice).toBeCloseTo(0.9)
  expect(v.areaAvgPrice).toBe(1.0)
})

test('cost-more: hourly cost above monthly-average cost', () => {
  const v = computeVerdict(agg([day(100, 130)], 1.0), true)
  expect(v.kind).toBe('cost-more')
  expect(v.difference).toBe(-30)
  expect(v.percent).toBeCloseTo(-30)
})

test('unavailable when the area profile is missing', () => {
  const v = computeVerdict(agg([day(100, 80)], 1.0), false)
  expect(v.kind).toBe('unavailable')
  expect(v.potentialCost).toBeNull()
  expect(v.totalCost).toBe(80)
})

test('unavailable when the weighted average is not a usable number', () => {
  expect(computeVerdict(agg([day(100, 80)], NaN), true).kind).toBe('unavailable')
  expect(computeVerdict(agg([day(100, 80)], 0), true).kind).toBe('unavailable')
})

test('empty when there are no complete days', () => {
  const v = computeVerdict(agg([], 1.0), true)
  expect(v.kind).toBe('empty')
  expect(v.avgPrice).toBeNull()
})
