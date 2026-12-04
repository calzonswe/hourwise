import { expect, test } from 'vitest'
import { consumptionShares, meanPrice, profileShares } from './histogram'
import { octoberFixture } from './fixtures/october2026'

test('histogram series match the golden result of the old app', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = {
    consumption: consumptionShares(consumption),
    profile: profileShares(profile),
    meanPrice: meanPrice(price),
  }
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot('./__golden__/histogram-oct2026.json')
})
