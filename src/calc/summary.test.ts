import { expect, test } from 'vitest'
import { summarize } from './summary'
import { octoberApiPeriod } from '../test/apiFixture'
import golden from './__golden__/aggregate-oct2026.json'

test('summarize reproduces the golden aggregation from the API shape', () => {
  const s = summarize(octoberApiPeriod())
  expect(JSON.parse(JSON.stringify(s.aggregation))).toEqual(golden)
  expect(['saved', 'cost-more']).toContain(s.verdict.kind)
  expect(s.hourly.consumption).toHaveLength(24)
  expect(s.hourly.profile).toHaveLength(24)
  expect(s.hourly.meanPrice).toHaveLength(24)
  expect(s.daysCovered).toBe(s.aggregation.days.length)
  expect(s.expectedDays).toBe(31)
})

test('summarize marks the verdict unavailable without profile data', () => {
  const s = summarize(octoberApiPeriod({ profile: [], profileAvailable: false }))
  expect(s.verdict.kind).toBe('unavailable')
})
