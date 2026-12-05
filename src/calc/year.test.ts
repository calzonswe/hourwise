import { expect, test } from 'vitest'
import { octoberApiPeriod } from '../test/apiFixture'
import { summarize } from './summary'
import { summarizeYear, type YearMonth } from './year'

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
  expect(y.areaRange).toBeNull()
})

test('partial comparison names the comparable months', () => {
  const y = summarizeYear([m('2023-10', noProfile), m('2023-11'), m('2023-12')])
  expect(y.comparableMonths).toEqual(['2023-11', '2023-12'])
  expect(y.areaRange).toEqual(['2023-11', '2023-12'])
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
