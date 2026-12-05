import { expect, test } from 'vitest'
import { octoberApiPeriod } from '../test/apiFixture'
import { summarize } from './summary'
import type { Verdict } from './verdict'
import { combineMonthVerdicts, summarizeYear, type YearMonth } from './year'

const oct = octoberApiPeriod()
const noProfile = octoberApiPeriod({ profileAvailable: false, profile: [] })
const m = (month: string, data = oct, status: YearMonth['status'] = 'ready'): YearMonth => ({ month, status, data: status === 'ready' ? data : undefined })

test('year verdict is the sum of the monthly verdicts', () => {
  const one = summarize(oct).verdict
  const y = summarizeYear([m('2024-01'), m('2024-02')])
  expect(y.verdict.difference).toBeCloseTo(2 * one.difference!, 6)
  expect(y.verdict.percent).toBeCloseTo(one.percent!, 6)
  expect(y.verdict.consumption).toBeCloseTo(2 * one.consumption, 6)
  expect(y.comparableMonths).toEqual(['2024-01', '2024-02'])
  expect(y.areaMonths).toBeNull()
})

test('partial comparison names the comparable months', () => {
  const y = summarizeYear([m('2023-10', noProfile), m('2023-11'), m('2023-12')])
  expect(y.comparableMonths).toEqual(['2023-11', '2023-12'])
  expect(y.areaMonths).toEqual(['2023-11', '2023-12'])
  expect(y.firstProfileMonth).toBe('2023-11')
  expect(y.rows[0].difference).toBeNull()
})

test('no comparison at all', () => {
  const y = summarizeYear([m('2022-01', noProfile)])
  expect(y.verdict.kind).toBe('unavailable')
  expect(y.verdict.difference).toBeNull()
})

test('failed and not-started months are listed and left out of totals', () => {
  const y = summarizeYear([m('2024-01'), m('2024-02', oct, 'failed'), m('2024-03', oct, 'not-started')])
  expect(y.failedMonths).toEqual(['2024-02', '2024-03'])
  expect(y.readyMonths).toEqual(['2024-01'])
  expect(y.verdict.difference).toBeCloseTo(summarize(oct).verdict.difference!, 6)
})

test('no months at all is empty', () => {
  const y = summarizeYear([])
  expect(y.verdict.kind).toBe('empty')
})

test('corrections are collected in time order', () => {
  const c1 = { start: '2024-02-01T00:00:00Z', original: 9, replacement: 1 }
  const c2 = { start: '2024-01-05T00:00:00Z', original: 8, replacement: 1 }
  const y = summarizeYear([m('2024-02', { ...oct, profileCorrections: [c1] }), m('2024-01', { ...oct, profileCorrections: [c2] })])
  expect(y.corrections).toEqual([c2, c1])
})

test('hourly chart data equals the month view for a single month', () => {
  expect(summarizeYear([m('2024-01')]).hourly).toEqual(summarize(oct).hourly)
})

test('mixed months: money maths over saved, unavailable and cost-more', () => {
  const costMore = octoberApiPeriod({
    consumption: oct.consumption.map((c) => ({ ...c, kwh: c.kwh == null ? null : c.kwh * 0.5, cost: c.cost == null ? null : c.cost * 1.3 })),
  })
  const vA = summarize(oct).verdict
  const vN = summarize(noProfile).verdict
  const vB = summarize(costMore).verdict
  expect(vA.kind).toBe('saved')
  expect(vN.kind).toBe('unavailable')
  expect(vB.kind).toBe('cost-more')

  const y = summarizeYear([m('2024-01'), m('2024-02', noProfile), m('2024-03', costMore)])
  const v = y.verdict
  const diff = vA.difference! + vB.difference!
  const pot = vA.potentialCost! + vB.potentialCost!
  expect(v.kind).toBe('cost-more')
  expect(v.difference).toBeCloseTo(diff, 6)
  expect(v.potentialCost).toBeCloseTo(pot, 6)
  expect(v.percent).toBeCloseTo((diff / pot) * 100, 6)
  expect(Math.abs(v.percent! - (vA.percent! + vB.percent!) / 2)).toBeGreaterThan(0.01)
  expect(v.consumption).toBeCloseTo(vA.consumption + vN.consumption + vB.consumption, 6)
  expect(v.totalCost).toBeCloseTo(vA.totalCost + vN.totalCost + vB.totalCost, 6)
  expect(v.avgPrice).toBeCloseTo(v.totalCost / v.consumption, 9)
  expect(v.areaAvgPrice).toBeCloseTo(pot / (vA.consumption + vB.consumption), 9)
  expect(y.comparableMonths).toEqual(['2024-01', '2024-03'])
  expect(y.areaMonths).toEqual(['2024-01', '2024-03'])
})

test('a difference of exactly zero counts as saved', () => {
  const mk = (difference: number): Verdict => ({
    kind: difference >= 0 ? 'saved' : 'cost-more',
    consumption: 100,
    totalCost: 100,
    potentialCost: 100 + difference,
    difference,
    percent: (difference / (100 + difference)) * 100,
    avgPrice: 1,
    areaAvgPrice: (100 + difference) / 100,
  })
  const v = combineMonthVerdicts([mk(10), mk(-10)])
  expect(v.difference).toBe(0)
  expect(v.kind).toBe('saved')
})

test('areaMonths lists comparable months with a gap', () => {
  const y = summarizeYear([m('2024-01'), m('2024-02', noProfile), m('2024-03')])
  expect(y.areaMonths).toEqual(['2024-01', '2024-03'])
})

test('firstProfileMonth ignores an all-zero profile', () => {
  const zero = octoberApiPeriod({ profile: oct.profile.map((x) => ({ ...x, value: 0 })) })
  const y = summarizeYear([m('2024-01', zero), m('2024-02')])
  expect(y.firstProfileMonth).toBe('2024-02')
})
