import { expect, test } from 'vitest'
import { summarize } from './summary'
import { octoberApiPeriod } from '../test/apiFixture'
import golden from './__golden__/aggregate-oct2026.json'

test('summarize reproduces the golden aggregation from the API shape', () => {
  const s = summarize(octoberApiPeriod())
  expect(JSON.parse(JSON.stringify(s.aggregation))).toEqual(golden)
  const dayConsumption = s.aggregation.days.reduce((a, d) => a + d.consumption, 0)
  expect(s.verdict.kind).toBe('saved')
  expect(s.verdict.consumption).toBeCloseTo(dayConsumption, 6)
  expect(s.verdict.potentialCost).toBeCloseTo(s.verdict.consumption * s.aggregation.weightedAverage, 6)
  expect(s.hourly.consumption).toHaveLength(24)
  expect(s.hourly.profile).toHaveLength(24)
  expect(s.hourly.meanPrice).toHaveLength(24)
  expect(s.daysCovered).toBe(s.aggregation.days.length)
  expect(s.expectedDays).toBe(31)
})

test('summarize marks the verdict unavailable without profile data', () => {
  const s = summarize(octoberApiPeriod({ profile: [], profileAvailable: false }))
  expect(s.verdict.kind).toBe('unavailable')
  expect(s.verdict.consumption).toBeGreaterThan(0)
  expect(s.verdict.totalCost).toBeGreaterThan(0)
  expect(s.daysCovered).toBe(30)
})

test('an empty profile with profileAvailable=true is unavailable, not empty', () => {
  const s = summarize(octoberApiPeriod({ profile: [] }))
  expect(s.verdict.kind).toBe('unavailable')
  expect(s.verdict.consumption).toBeGreaterThan(0)
  expect(s.verdict.totalCost).toBeGreaterThan(0)
})

test('a day with a partial gap is not counted as covered', () => {
  const s = summarize(octoberApiPeriod({ profileAvailable: false }))
  expect(s.daysCovered).toBe(30)
})
