import { expect, test } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LanguageProvider } from '../i18n'
import { Sidebar } from './Sidebar'
import type { Summary } from '../calc/summary'

const base: Summary = {
  aggregation: { days: [], totalConsumption: 0, weightedAverage: 1 },
  verdict: {
    kind: 'saved', consumption: 612, totalCost: 685, potentialCost: 899, difference: 214,
    percent: 23.8, avgPrice: 1.12, areaAvgPrice: 1.47,
  },
  hourly: { consumption: [], profile: [], meanPrice: [] },
  daysCovered: 30,
  expectedDays: 30,
}

const nb = (s: string) => new RegExp(s.replace(/ /g, '[\\s\\u00a0\\u202f]'))
const show = (s: Summary, lang: 'en' | 'sv' = 'en') =>
  render(
    <LanguageProvider initial={lang}>
      <Sidebar summary={s} />
    </LanguageProvider>
  )

test('saved verdict and the four numbers', () => {
  show(base)
  expect(screen.getByRole('heading', { name: nb('You saved 214 kr') })).toBeInTheDocument()
  expect(screen.getByText(nb('24% less than a monthly-average contract'))).toBeInTheDocument()
  expect(screen.getByText(nb('612 kWh'))).toBeInTheDocument()
  expect(screen.getByText(nb('1.12 kr/kWh'))).toBeInTheDocument()
  expect(screen.getByText(nb('1.47 kr/kWh'))).toBeInTheDocument()
  expect(screen.getByText(nb('685 kr'))).toBeInTheDocument()
  expect(screen.queryByText(/Based on/)).not.toBeInTheDocument()
})

test('cost-more verdict is neutral, not alarming', () => {
  show({ ...base, verdict: { ...base.verdict, kind: 'cost-more', difference: -52, percent: -6 } })
  const heading = screen.getByRole('heading', { name: nb('Hourly metering cost you 52 kr more') })
  expect(heading.closest('.verdict')).toHaveClass('verdict-caution')
})

test('unavailable verdict still shows own numbers', () => {
  show({ ...base, verdict: { ...base.verdict, kind: 'unavailable', potentialCost: null, difference: null, percent: null, areaAvgPrice: null } })
  expect(screen.getByRole('heading', { name: 'Comparison not available yet' })).toBeInTheDocument()
  expect(screen.getByText(nb('612 kWh'))).toBeInTheDocument()
  expect(screen.getByText('–')).toBeInTheDocument() // area price placeholder
})

test('coverage note when days are missing, in Swedish', () => {
  show({ ...base, daysCovered: 27 }, 'sv')
  expect(screen.getByText('Baserat på 27 av 30 dagar')).toBeInTheDocument()
})

test('renders nothing for an empty verdict', () => {
  const { container } = show({ ...base, verdict: { ...base.verdict, kind: 'empty' } })
  expect(container).toBeEmptyDOMElement()
})

test('is a labelled region without a live region', () => {
  const { container } = show(base)
  const region = screen.getByRole('region', { name: nb('You saved 214 kr') })
  expect(region).toBeInTheDocument()
  expect(container.querySelector('[aria-live]')).toBeNull()
})
