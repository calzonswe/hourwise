import { expect, test } from 'vitest'
import { consumptionShares, meanPricePerHour, profileShares } from './histogram'
import { octoberFixture } from './fixtures/october2026'

test('histogram series match the golden result of the old app', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = {
    consumption: consumptionShares(consumption),
    profile: profileShares(profile),
    meanPrice: meanPricePerHour(price),
  }
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot('./__golden__/histogram-oct2026.json')
})

test('meanPricePerHour averages every price, indexed by hour', () => {
  const price = [
    { startsAt: '2026-11-02T23:00:00Z', total: 1 }, // 00:00 Stockholm (UTC+1)
    { startsAt: '2026-11-03T23:00:00Z', total: 3 }, // 00:00 next day
    { startsAt: '2026-11-03T00:00:00Z', total: 5 }, // 01:00
  ]
  const result = meanPricePerHour(price)
  expect(result).toHaveLength(24)
  expect(result[0]).toBe(2)
  expect(result[1]).toBe(5)
  expect(result[2]).toBeNull()
})
