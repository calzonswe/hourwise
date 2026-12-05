import { forwardRef } from 'react'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { LanguageProvider } from '../i18n'
import type { MonthRow } from '../calc/year'

const setActive = vi.fn()
const tipActive = vi.fn()
let lastOptions: { onClick?: (e: unknown, els: { index: number }[]) => void } = {}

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

function setup() {
  const onOpen = vi.fn()
  render(
    <LanguageProvider initial="en">
      <MonthlyChart rows={rows} onOpenMonth={onOpen} />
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
