import { Chart as ChartJS } from 'chart.js'
import { expect, it } from 'vitest'
import './chartSetup'

it('registers the bar and line controllers used by the charts', () => {
  expect(() => ChartJS.registry.getController('bar')).not.toThrow()
  expect(() => ChartJS.registry.getController('line')).not.toThrow()
})
