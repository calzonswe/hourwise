import { expect, test } from 'vitest'
import { aggregateDays } from './lib/dataprep'
import { consumptionHistogram, profileLine, meanPrice } from './app/Graph/Charts/Histogram.lib'
import { octoberFixture } from './calc/fixtures/october2026'

test('golden: aggregateDays for October 2026', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = aggregateDays(consumption, price, profile)
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot(
    './calc/__golden__/aggregate-oct2026.json'
  )
})

test('golden: histogram series for October 2026', async () => {
  const { consumption, price, profile } = octoberFixture()
  const result = {
    consumption: consumptionHistogram(consumption).data,
    profile: profileLine(profile),
    meanPrice: meanPrice(price),
  }
  await expect(JSON.stringify(result, null, 2)).toMatchFileSnapshot(
    './calc/__golden__/histogram-oct2026.json'
  )
})
