import { expect, test } from 'vitest'
import { aggregateDays, totalProfiledCost, weightedPeriodPrice } from './dataprep'
import { octoberFixture } from './fixtures/october2026'

test('aggregateDays matches the golden result of the old app', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = aggregateDays(consumption, price, profile)
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot('./__golden__/aggregate-oct2026.json')
})

test('totalProfiledCost spreads consumption by the profile', () => {
  // 10 kWh spread 25% / 75% at 1 kr and 3 kr = 2.5 + 22.5
  expect(totalProfiledCost([4, 6], [1, 3], [1, 3])).toBeCloseTo(25)
})

test('weightedPeriodPrice weights prices by profile', () => {
  expect(weightedPeriodPrice([1, 3], [1, 3])).toBeCloseTo(2.5)
})
