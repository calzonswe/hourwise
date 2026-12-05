import { expect, test } from 'vitest'
import { dayRange, weekRange } from './calendar'
import { slicePeriod, summarizeRange } from './range'
import { summarize } from './summary'
import { octoberApiPeriod } from '../test/apiFixture'
import { makeMonth } from '../test/rangeFixture'

const LATER = new Date('2026-12-20T12:00:00Z')
const pad = (n: number) => String(n).padStart(2, '0')
const days = (prefix: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${prefix}-${pad(from + i)}`)

test('slicing a day keeps exactly its hours, also on clock-change days', () => {
  const oct = octoberApiPeriod()
  const normal = dayRange('2026-10-24')
  const autumn = dayRange('2026-10-25')
  expect(slicePeriod([oct], normal.from, normal.to, LATER).consumption).toHaveLength(24)
  const s = slicePeriod([oct], autumn.from, autumn.to, LATER)
  expect(s.consumption).toHaveLength(25)
  expect(s.prices).toHaveLength(25)
  expect(s.period).toEqual({
    from: autumn.from.toISOString(), to: autumn.to.toISOString(), label: '2026-10-25', partial: false, expectedDays: 1,
  })
  const gapDay = dayRange('2026-10-12')
  expect(slicePeriod([oct], gapDay.from, gapDay.to, LATER).gaps).toEqual(['2026-10-12'])
  expect(s.gaps).toEqual([])
})

test('slicing a week joins two months in time order and carries notes', () => {
  const nov = makeMonth('2026-11', ['2026-11-29', '2026-11-30'], { price: 1, paidPerKwh: 1.2 })
  nov.profileCorrections = [
    { start: '2026-11-30T05:00:00.000Z', original: 800, replacement: 5 },
    { start: '2026-11-29T05:00:00.000Z', original: 900, replacement: 6 },
  ]
  const dec = makeMonth('2026-12', days('2026-12', 1, 6), {
    price: 2, paidPerKwh: 1.8, source: { kind: 'saved', savedAt: '2026-12-07T10:00:00Z', reason: 'tibber_unreachable' },
  })
  const { from, to } = weekRange('2026-W49')
  const s = slicePeriod([dec, nov], from, to, LATER)
  expect(s.consumption).toHaveLength(168)
  expect(s.consumption[0].start).toBe(from.toISOString())
  expect(s.profileCorrections.map((c) => c.start)).toEqual(['2026-11-30T05:00:00.000Z'])
  expect(s.source?.kind).toBe('saved')
  expect(s.period.expectedDays).toBe(7)
  expect(s.period.partial).toBe(false)
})

test('the current week is partial and expects only the days before today', () => {
  const dec = makeMonth('2026-12', days('2026-12', 1, 3), { price: 2, paidPerKwh: 1.8 })
  const { from, to } = weekRange('2026-W49')
  const s = slicePeriod([dec], from, to, new Date('2026-12-04T12:00:00Z'))
  expect(s.period.partial).toBe(true)
  expect(s.period.expectedDays).toBe(4) // 30 Nov – 3 Dec
})

test('a week spanning two months uses each month’s contract price', () => {
  const nov = makeMonth('2026-11', ['2026-11-30'], { price: 1, paidPerKwh: 1.2 })
  const dec = makeMonth('2026-12', days('2026-12', 1, 6), { price: 2, paidPerKwh: 1.8 })
  const { from, to } = weekRange('2026-W49')
  const r = summarizeRange([nov, dec], from, to, LATER)
  // Contract: 24 kWh × 1 + 144 kWh × 2 = 312 kr. Paid: 24 × 1.2 + 144 × 1.8 = 288 kr.
  expect(r.verdict.kind).toBe('saved')
  expect(r.verdict.potentialCost).toBeCloseTo(312, 9)
  expect(r.verdict.totalCost).toBeCloseTo(288, 9)
  expect(r.verdict.difference).toBeCloseTo(24, 9)
  expect(r.verdict.consumption).toBeCloseTo(168, 9)
  expect(r.verdict.areaAvgPrice).toBeCloseTo(312 / 168, 9)
  expect(r.verdict.percent).toBeCloseTo((24 / 312) * 100, 9)
  expect(r.contractMonths).toEqual(['2026-11', '2026-12'])
  expect(r.daysCovered).toBe(7)
  expect(r.expectedDays).toBe(7)
})

test('a month without a contract price yet: only the other month’s days count', () => {
  const nov = makeMonth('2026-11', ['2026-11-30'], { price: 1, paidPerKwh: 1.2 })
  const dec = makeMonth('2026-12', days('2026-12', 1, 6), { price: 2, paidPerKwh: 1.8, profile: 0 })
  const { from, to } = weekRange('2026-W49')
  const r = summarizeRange([nov, dec], from, to, LATER)
  expect(r.verdict.kind).toBe('cost-more')
  expect(r.verdict.difference).toBeCloseTo(24 - 28.8, 9)
  expect(r.verdict.consumption).toBeCloseTo(24, 9) // priced days only
  expect(r.verdict.totalCost).toBeCloseTo(28.8, 9)
  expect(r.verdict.potentialCost).toBeCloseTo(24, 9)
  expect(r.verdict.areaAvgPrice).toBeCloseTo(1, 9)
  expect(r.contractMonths).toEqual(['2026-11'])
  expect(r.daysCovered).toBe(1)
})

test('no contract price at all: own numbers, no comparison', () => {
  const dec = makeMonth('2026-12', ['2026-12-01'], { price: 2, paidPerKwh: 1.8, profile: 0 })
  const { from, to } = dayRange('2026-12-01')
  const r = summarizeRange([dec], from, to, LATER)
  expect(r.verdict.kind).toBe('unavailable')
  expect(r.verdict.difference).toBeNull()
  expect(r.verdict.consumption).toBeCloseTo(24, 9)
  expect(r.contractMonths).toEqual([])
})

test('a day uses the month’s price even when its own profile is not published yet', () => {
  const dec = makeMonth('2026-12', days('2026-12', 1, 4), { price: 2, paidPerKwh: 1.8 })
  for (const p of dec.profile) if (p.start >= dayRange('2026-12-04').from.toISOString()) p.value = 0
  const { from, to } = dayRange('2026-12-04')
  const r = summarizeRange([dec], from, to, LATER)
  expect(r.verdict.kind).toBe('saved')
  expect(r.verdict.difference).toBeCloseTo(24 * 2 - 24 * 1.8, 9)
})

test('no usage: empty', () => {
  const dec = makeMonth('2026-12', ['2026-12-01'], { price: 2, paidPerKwh: 1.8 })
  const { from, to } = dayRange('2026-12-02')
  expect(summarizeRange([dec], from, to, LATER).verdict.kind).toBe('empty')
})

test('cross-check: October’s days and weeks add up to the October verdict', () => {
  const oct = octoberApiPeriod()
  const month = summarize(oct).verdict
  let dayDiff = 0
  let dayKwh = 0
  for (const day of days('2026-10', 1, 31)) {
    const { from, to } = dayRange(day)
    const v = summarizeRange([oct], from, to, LATER).verdict
    dayDiff += v.difference ?? 0
    dayKwh += v.consumption
  }
  expect(dayDiff).toBeCloseTo(month.difference!, 2)
  expect(dayKwh).toBeCloseTo(month.consumption, 6)

  // Weeks 40–44 limited to October's days (the fixture has only October).
  let weekDiff = 0
  for (const w of ['2026-W40', '2026-W41', '2026-W42', '2026-W43', '2026-W44']) {
    const r = weekRange(w)
    const from = new Date(Math.max(r.from.getTime(), Date.parse(oct.period.from)))
    const to = new Date(Math.min(r.to.getTime(), Date.parse(oct.period.to)))
    weekDiff += summarizeRange([oct], from, to, LATER).verdict.difference ?? 0
  }
  expect(weekDiff).toBeCloseTo(month.difference!, 2)
})
