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

const spike = { start: '2026-11-29T23:00:00Z', original: 800.92192, replacement: 5.575 }

test('says plainly when an eSett value was smoothed', () => {
  render(
    <LanguageProvider initial="en">
      <Sidebar summary={base} corrections={[spike]} />
    </LanguageProvider>
  )
  expect(
    screen.getByText(
      nb("Corrected: eSett's area profile had an obvious error on 30 Nov, 00:00 \\(800.9 instead of about 5.6\\). It was replaced with the average of the values around it.")
    )
  ).toBeInTheDocument()
})

test('several corrections are counted, in Swedish too', () => {
  render(
    <LanguageProvider initial="sv">
      <Sidebar summary={base} corrections={[spike, { ...spike, start: '2026-11-30T10:00:00Z' }]} />
    </LanguageProvider>
  )
  expect(
    screen.getByText(
      nb('Korrigerat: eSetts områdesprofil hade 2 uppenbara fel, det första 30 nov. 00:00. Varje värde ersattes med snittet av värdena runt omkring.')
    )
  ).toBeInTheDocument()
})

test('no correction note when nothing was changed', () => {
  render(
    <LanguageProvider initial="en">
      <Sidebar summary={base} corrections={[]} />
    </LanguageProvider>
  )
  expect(screen.queryByText(/Corrected:/)).not.toBeInTheDocument()
})

// Checked against the November 2026 invoice: Tibber's cost is spot price plus
// Tibber's per-kWh surcharges, incl. VAT, without the monthly fee.
test('the cost is labelled for what it contains', () => {
  show(base)
  expect(screen.getByText('Energy cost')).toBeInTheDocument()
  expect(screen.queryByText(/spot cost/i)).not.toBeInTheDocument()
  expect(
    screen.getByText("All amounts include VAT. Energy cost is the spot price plus Tibber's per-kWh surcharges; the monthly fee is not included.")
  ).toBeInTheDocument()
})

test('Swedish cost label', () => {
  show(base, 'sv')
  expect(screen.getByText('Energikostnad')).toBeInTheDocument()
  expect(
    screen.getByText('Alla belopp inkluderar moms. Energikostnaden är spotpriset plus Tibbers påslag per kWh; månadsavgiften ingår inte.')
  ).toBeInTheDocument()
})

const savedLine = "Saved data from 2 Dec, 14:05 – Tibber couldn't be reached."

test('shows a saved-data note first in the notes block', () => {
  const { container } = render(
    <LanguageProvider initial="en">
      <Sidebar summary={base} savedNotes={[savedLine]} />
    </LanguageProvider>
  )
  expect(screen.getByText(savedLine)).toBeInTheDocument()
  const notes = container.querySelectorAll('.sidebar-notes > p')
  expect(notes[0]).toHaveTextContent(savedLine)
  expect(notes).toHaveLength(2) // the saved note and the VAT note
})

test('no saved-data note when the prop is absent or empty', () => {
  const { container, unmount } = render(
    <LanguageProvider initial="en">
      <Sidebar summary={base} />
    </LanguageProvider>
  )
  expect(screen.queryByText(/Saved data from/)).not.toBeInTheDocument()
  expect(container.querySelectorAll('.sidebar-notes > p')).toHaveLength(1) // only the VAT note
  unmount()
  render(
    <LanguageProvider initial="en">
      <Sidebar summary={base} savedNotes={[]} />
    </LanguageProvider>
  )
  expect(screen.queryByText(/Saved data from/)).not.toBeInTheDocument()
})
