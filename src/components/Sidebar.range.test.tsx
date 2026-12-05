import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LanguageProvider } from '../i18n'
import { Sidebar } from './Sidebar'
import type { Verdict } from '../calc/verdict'

const verdict = (over: Partial<Verdict>): Verdict => ({
  kind: 'saved', consumption: 30, totalCost: 6.5, potentialCost: 9.74, difference: 3.24, percent: 33.3,
  avgPrice: 0.22, areaAvgPrice: 0.32, ...over,
})
const show = (v: Verdict, range: boolean) =>
  render(
    <LanguageProvider initial="en">
      <Sidebar summary={{ verdict: v, daysCovered: 1, expectedDays: 1 }} range={range} />
    </LanguageProvider>
  )

test('day/week amounts under 10 kr keep one decimal', () => {
  show(verdict({}), true)
  expect(screen.getByRole('heading', { name: 'You saved 3.2 kr' })).toBeInTheDocument()
  expect(screen.getByText('6.5 kr')).toBeInTheDocument()
})

test('the month view keeps whole kronor', () => {
  show(verdict({}), false)
  expect(screen.getByRole('heading', { name: 'You saved 3 kr' })).toBeInTheDocument()
})

test('no comparison yet explains the eSett delay', () => {
  show(verdict({ kind: 'unavailable', potentialCost: null, difference: null, percent: null, areaAvgPrice: null }), true)
  expect(screen.getByText(/usually within 2 days/)).toBeInTheDocument()
})
