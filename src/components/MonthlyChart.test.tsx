import { forwardRef } from 'react'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { LanguageProvider } from '../i18n'
import type { MonthRow } from '../calc/year'

const setActive = vi.fn()
const tipActive = vi.fn()
type Ctx = { dataIndex: number; datasetIndex: number; parsed: { y: number | null }; dataset: { label: string; yAxisID: string } }
let lastOptions: {
  onClick?: (e: unknown, els: { index: number }[]) => void
  plugins?: { tooltip?: { filter?: (c: Ctx) => boolean; callbacks?: { label?: (c: Ctx) => string } } }
  scales?: Record<string, { stacked?: boolean; beginAtZero?: boolean }>
} = {}

vi.mock('react-chartjs-2', () => ({
  Chart: forwardRef<unknown, Record<string, unknown>>(function Chart(props, ref) {
    lastOptions = props.options as typeof lastOptions
    const inst = { data: { datasets: [{}, {}] }, setActiveElements: setActive, tooltip: { setActiveElements: tipActive }, update: vi.fn() }
    if (typeof ref === 'function') ref(inst)
    else if (ref) (ref as { current: unknown }).current = inst
    return (
      <canvas
        data-testid="chart"
        role={props.role as string}
        aria-label={props['aria-label'] as string}
        aria-describedby={props['aria-describedby'] as string}
        tabIndex={props.tabIndex as number}
        onKeyDown={props.onKeyDown as never}
        onBlur={props.onBlur as never}
      />
    )
  }),
}))

import { MonthlyChart } from './MonthlyChart'

const rows: MonthRow[] = [
  { month: '2026-01', status: 'ready', kwh: 500, cost: 900, difference: 120 },
  { month: '2026-02', status: 'ready', kwh: 400, cost: 800, difference: -30 },
]

function setup(r: MonthRow[] = rows, lang: 'en' | 'sv' = 'en') {
  const onOpen = vi.fn()
  render(
    <LanguageProvider initial={lang}>
      <MonthlyChart rows={r} onOpenMonth={onOpen} />
    </LanguageProvider>
  )
  return { onOpen, canvas: screen.getByTestId('chart') }
}

test('canvas is focusable and has a summary', () => {
  const { canvas } = setup()
  expect(canvas.tabIndex).toBe(0)
  expect(screen.getByText(/Best month: Jan, saved 120 kr/)).toBeTruthy()
})

test('arrow keys move the focused month and show its tooltip; Enter opens it', () => {
  const { canvas, onOpen } = setup()
  fireEvent.keyDown(canvas, { key: 'Enter' })
  expect(onOpen).not.toHaveBeenCalled()
  fireEvent.keyDown(canvas, { key: 'ArrowRight' })
  expect(tipActive).toHaveBeenLastCalledWith([{ datasetIndex: 0, index: 0 }, { datasetIndex: 1, index: 0 }], { x: 0, y: 0 })
  fireEvent.keyDown(canvas, { key: 'ArrowRight' })
  fireEvent.keyDown(canvas, { key: 'ArrowRight' })
  expect(tipActive).toHaveBeenLastCalledWith([{ datasetIndex: 0, index: 1 }, { datasetIndex: 1, index: 1 }], { x: 0, y: 0 })
  fireEvent.keyDown(canvas, { key: 'ArrowLeft' })
  fireEvent.keyDown(canvas, { key: 'Enter' })
  expect(onOpen).toHaveBeenCalledWith('2026-01')
})

test('clicking a bar opens that month', () => {
  const { onOpen } = setup()
  lastOptions.onClick?.({}, [{ index: 1 }])
  expect(onOpen).toHaveBeenCalledWith('2026-02')
})

const label = (i: number, dsIndex: number, y: number | null) => {
  const cb = lastOptions.plugins!.tooltip!.callbacks!.label!
  return cb(ctx(i, dsIndex, y))
}
const names = ['Usage (kWh)', 'Saved (kr)', 'Paid extra (kr)']
const ctx = (i: number, dsIndex: number, y: number | null): Ctx => ({
  dataIndex: i,
  datasetIndex: dsIndex,
  parsed: { y },
  dataset: { label: names[dsIndex], yAxisID: dsIndex ? 'kr' : 'kwh' },
})
const shown = (i: number, dsIndex: number, y: number | null) => lastOptions.plugins!.tooltip!.filter!(ctx(i, dsIndex, y))

test('kr axis starts at zero at the bottom, and the bars are grouped per month', () => {
  setup()
  expect(lastOptions.scales!.kr.beginAtZero).toBe(true)
  expect(lastOptions.scales!.x.stacked).toBe(true)
  expect(lastOptions.scales!.kr.stacked).toBe(true)
  expect(lastOptions.scales!.kwh.stacked).toBe(true)
})

test('tooltip shows one kr line per month: saved, paid extra, or why there is none', () => {
  const more: MonthRow[] = [...rows, { month: '2026-03', status: 'ready', kwh: 300, cost: 5, difference: null }]
  setup(more)
  // January saved: the saved line shows, the empty paid-extra line does not.
  expect(shown(0, 1, 120)).toBe(true)
  expect(shown(0, 2, null)).toBe(false)
  // February cost extra: only the paid-extra line, with the amount as a plain number.
  expect(shown(1, 1, null)).toBe(false)
  expect(shown(1, 2, 30)).toBe(true)
  expect(label(1, 2, 30)).toBe('Paid extra (kr): 30')
  // March has no comparison: said once, on the saved line.
  expect(shown(2, 1, null)).toBe(true)
  expect(shown(2, 2, null)).toBe(false)
  // Usage always shows.
  expect(shown(1, 0, 400)).toBe(true)
})

test('tooltip labels per row status', () => {
  const more: MonthRow[] = [
    ...rows,
    { month: '2026-03', status: 'ready', kwh: 300, cost: 5, difference: null },
    { month: '2026-04', status: 'loading', kwh: null, cost: null, difference: null },
    { month: '2026-05', status: 'failed', kwh: null, cost: null, difference: null },
  ]
  setup(more)
  expect(label(0, 1, 120)).toBe('Saved (kr): 120')
  expect(label(2, 0, 300)).toBe('Usage (kWh): 300.0')
  expect(label(2, 1, null)).toBe('Saved (kr): no comparison')
  expect(label(3, 1, null)).toBe('Saved (kr): Loading your data…')
  expect(label(4, 1, null)).toBe("Saved (kr): couldn't load")
  expect(label(4, 0, null)).toBe("Usage (kWh): couldn't load")
})

test('screen-reader list has one line per month, in English and Swedish', () => {
  const { unmount } = render(<LanguageProvider initial="en"><MonthlyChart rows={rows} onOpenMonth={vi.fn()} /></LanguageProvider>)
  expect(screen.getByText('January 2026: 500 kWh, saved 120 kr')).toBeTruthy()
  expect(screen.getByText('February 2026: 400 kWh, paid 30 kr extra')).toBeTruthy()
  unmount()
  render(<LanguageProvider initial="sv"><MonthlyChart rows={rows} onOpenMonth={vi.fn()} /></LanguageProvider>)
  expect(screen.getByText(/januari 2026: 500 kWh, sparade 120 kr/)).toBeTruthy()
})

test('canvas describedby references summary and list', () => {
  const { canvas } = setup()
  const ids = canvas.getAttribute('aria-describedby')!.split(' ')
  expect(ids).toHaveLength(2)
  ids.forEach((id) => expect(document.getElementById(id)).not.toBeNull())
})
