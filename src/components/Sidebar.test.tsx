import { expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

// --- Year mode ---

const year = (props: Partial<Parameters<typeof Sidebar>[0]> = {}, lang: 'en' | 'sv' = 'en', s: Summary = base) =>
  render(
    <LanguageProvider initial={lang}>
      <Sidebar summary={s} year="2024" {...props} />
    </LanguageProvider>
  )

const costMore = { ...base, verdict: { ...base.verdict, kind: 'cost-more' as const, difference: -52, percent: -6 } }
const unavailable = {
  ...base,
  verdict: { ...base.verdict, kind: 'unavailable' as const, potentialCost: null, difference: null, percent: null, areaAvgPrice: null },
}

test('year verdict headings in English', () => {
  const { unmount } = year()
  expect(screen.getByRole('heading', { name: nb('In 2024 you saved 214 kr') })).toBeInTheDocument()
  unmount()
  year({}, 'en', costMore)
  expect(screen.getByRole('heading', { name: nb('In 2024 hourly metering cost you 52 kr more') })).toBeInTheDocument()
})

test('year verdict headings in Swedish', () => {
  const { unmount } = year({}, 'sv')
  expect(screen.getByRole('heading', { name: nb('Under 2024 sparade du 214 kr') })).toBeInTheDocument()
  unmount()
  year({}, 'sv', costMore)
  expect(screen.getByRole('heading', { name: nb('Under 2024 kostade timmätning dig 52 kr mer') })).toBeInTheDocument()
})

test('the coverage line replaces the day coverage in year mode', () => {
  year({ coverage: 'Based on 11 of 12 months' }, 'en', { ...base, daysCovered: 27 })
  expect(screen.getByText('Based on 11 of 12 months')).toBeInTheDocument()
  expect(screen.queryByText(/of 30 days/)).not.toBeInTheDocument()
})

test('the area price label can name its months', () => {
  year({ areaPriceLabel: 'Area average price (Nov–Dec)' })
  expect(screen.getByText('Area average price (Nov–Dec)')).toBeInTheDocument()
  expect(screen.queryByText('Area average price')).not.toBeInTheDocument()
})

test('failed months are named with a working Try again button', async () => {
  const onRetry = vi.fn()
  year({ failed: { text: "March couldn't be loaded", onRetry } })
  expect(screen.getByText("March couldn't be loaded")).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(onRetry).toHaveBeenCalledTimes(1)
})

test('no comparison in the year names the first profile month', () => {
  const { unmount } = year({ year: '2022', firstProfileMonth: '2023-11' }, 'en', unavailable)
  expect(
    screen.getByRole('heading', { name: 'No comparison for 2022 – the area profile starts in November 2023' })
  ).toBeInTheDocument()
  unmount()
  year({ year: '2022', firstProfileMonth: '2023-11' }, 'sv', unavailable)
  expect(
    screen.getByRole('heading', { name: 'Ingen jämförelse för 2022 – områdesprofilen börjar i november 2023' })
  ).toBeInTheDocument()
})

test('no comparison and no profile month at all', () => {
  year({ year: '2022', firstProfileMonth: null }, 'en', unavailable)
  expect(screen.getByRole('heading', { name: 'No comparison for 2022 – no area profile is available' })).toBeInTheDocument()
})

test('year notes come in the agreed order', () => {
  const { container } = year({
    coverage: 'COVERAGE',
    failed: { text: 'FAILED', onRetry: () => {} },
    corrections: [spike],
    savedNotes: ['SAVED', 'SAVED'],
  })
  const texts = [...container.querySelectorAll('.sidebar-notes > p')].map((p) => p.textContent ?? '')
  expect(texts[0]).toBe('COVERAGE')
  expect(texts[1]).toMatch(/^FAILED/)
  expect(texts[2]).toMatch(/^Corrected:/)
  expect(texts.slice(3, 5)).toEqual(['SAVED', 'SAVED'])
  expect(texts[5]).toMatch(/^All amounts include VAT/)
})

test('year mode lists up to three corrections one by one, more as a count', () => {
  const c = (start: string) => ({ ...spike, start })
  const three = [c('2024-01-01T10:00:00Z'), c('2024-02-01T10:00:00Z'), c('2024-03-01T10:00:00Z')]
  const { unmount } = year({ corrections: three })
  expect(screen.getAllByText(/^Corrected: eSett's area profile had an obvious error on/)).toHaveLength(3)
  unmount()
  year({ corrections: [...three, c('2024-04-01T10:00:00Z')] })
  expect(screen.getByText(nb("Corrected: eSett's area profile had 4 obvious errors, the first on 1 Jan, 11:00. Each was replaced with the average of the values around it."))).toBeInTheDocument()
})
