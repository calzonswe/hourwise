import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LanguageProvider } from '../i18n'
import { TopBar } from './TopBar'
import { MonthNav } from './MonthNav'
import { YearNav } from './YearNav'
import { AboutPanel } from './AboutPanel'

const wrap = (ui: ReactNode) => render(<LanguageProvider initial="en">{ui}</LanguageProvider>)

test('month navigation with buttons and keys', async () => {
  const onChange = vi.fn()
  wrap(<MonthNav month="2026-11" maxMonth="2026-12" onChange={onChange} />)
  expect(screen.getByText('November 2026')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Previous month' }))
  expect(onChange).toHaveBeenLastCalledWith('2026-10')
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(onChange).toHaveBeenLastCalledWith('2026-12')
})

test('next is disabled on the newest month', () => {
  const onChange = vi.fn()
  wrap(<MonthNav month="2026-12" maxMonth="2026-12" onChange={onChange} />)
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled()
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(onChange).not.toHaveBeenCalled()
})

test('top bar switches period and language, hides home picker for one home', async () => {
  const onViewChange = vi.fn()
  wrap(
    <TopBar
      homes={[{ id: 'h1', address: 'A', priceArea: 'SE3', gridArea: 'X' }]}
      homeId="h1"
      view={{ home: 'h1', period: { kind: 'month', month: '2026-11' } }}
      maxMonth="2026-12"
      maxYear="2026"
      yearEmpty={false}
      onViewChange={onViewChange}
      onOpenAbout={() => {}}
      onOpenSettings={() => {}}
    />
  )
  expect(screen.queryByLabelText('Home')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Last 32 days' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h1', period: { kind: 'last32' } })
  await userEvent.click(screen.getByRole('button', { name: 'SV' }))
  expect(screen.getByRole('button', { name: 'Senaste 32 dagarna' })).toBeInTheDocument()
})

test('home picker appears with several homes', async () => {
  const onViewChange = vi.fn()
  wrap(
    <TopBar
      homes={[
        { id: 'h1', address: 'Storgatan 1', priceArea: 'SE3', gridArea: 'X' },
        { id: 'h2', address: 'Sommarstugan', priceArea: 'SE2', gridArea: 'Y' },
      ]}
      homeId="h1"
      view={{ home: 'h1', period: { kind: 'last32' } }}
      maxMonth="2026-12"
      maxYear="2026"
      yearEmpty={false}
      onViewChange={onViewChange}
      onOpenAbout={() => {}}
      onOpenSettings={() => {}}
    />
  )
  await userEvent.selectOptions(screen.getByLabelText('Home'), 'h2')
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h2', period: { kind: 'last32' } })
})

const phoneBar = (onViewChange = vi.fn()) =>
  wrap(
    <TopBar
      homes={[{ id: 'h1', address: 'A', priceArea: 'SE3', gridArea: 'X' }]}
      homeId="h1"
      view={{ home: 'h1', period: { kind: 'month', month: '2026-11' } }}
      maxMonth="2026-12"
      maxYear="2026"
      yearEmpty={false}
      onViewChange={onViewChange}
      onOpenAbout={() => {}}
      onOpenSettings={() => {}}
    />
  )

test('phone menu closes on Escape and returns focus to the more button', async () => {
  phoneBar()
  const more = screen.getByRole('button', { name: 'More options' })
  await userEvent.click(more)
  expect(more).toHaveAttribute('aria-expanded', 'true')
  expect(more.getAttribute('aria-controls')).toBeTruthy()
  expect(document.getElementById(more.getAttribute('aria-controls')!)).not.toBeNull()
  await userEvent.keyboard('{Escape}')
  expect(more).toHaveAttribute('aria-expanded', 'false')
  expect(more).toHaveFocus()
})

test('phone menu closes after choosing a period', async () => {
  phoneBar()
  const more = screen.getByRole('button', { name: 'More options' })
  await userEvent.click(more)
  await userEvent.click(screen.getByRole('button', { name: 'Last 32 days' }))
  expect(more).toHaveAttribute('aria-expanded', 'false')
})

test('phone menu stays open after switching language', async () => {
  phoneBar()
  const more = screen.getByRole('button', { name: 'More options' })
  await userEvent.click(more)
  await userEvent.click(screen.getByRole('button', { name: 'SV' }))
  expect(screen.getByRole('button', { name: 'Fler alternativ' })).toHaveAttribute('aria-expanded', 'true')
})

test('phone menu closes on mousedown outside the header', async () => {
  phoneBar()
  const more = screen.getByRole('button', { name: 'More options' })
  await userEvent.click(more)
  fireEvent.mouseDown(document.body)
  expect(more).toHaveAttribute('aria-expanded', 'false')
})

test('arrow keys with a modifier are ignored', () => {
  const onChange = vi.fn()
  wrap(<MonthNav month="2026-11" maxMonth="2026-12" onChange={onChange} />)
  fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true })
  expect(onChange).not.toHaveBeenCalled()
})

test('top bar header carries the inert attribute when inert', () => {
  const props = {
    homes: [{ id: 'h1', address: 'A', priceArea: 'SE3', gridArea: 'X' }],
    homeId: 'h1',
    view: { home: 'h1', period: { kind: 'month' as const, month: '2026-11' } },
    maxMonth: '2026-12',
    maxYear: '2026',
    yearEmpty: false,
    onViewChange: () => {},
    onOpenAbout: () => {},
    onOpenSettings: () => {},
  }
  const { container, rerender } = wrap(<TopBar {...props} />)
  expect(container.querySelector('header')).not.toHaveAttribute('inert')
  rerender(
    <LanguageProvider initial="en">
      <TopBar {...props} inert />
    </LanguageProvider>
  )
  expect(container.querySelector('header')).toHaveAttribute('inert')
})

test('month keys work while About is closed and are ignored while it is open', () => {
  const onChange = vi.fn()
  const ui = (open: boolean) => (
    <LanguageProvider initial="en">
      <MonthNav month="2026-11" maxMonth="2026-12" onChange={onChange} />
      <AboutPanel open={open} version="v" onClose={() => {}} />
    </LanguageProvider>
  )
  const { rerender } = render(ui(false))
  fireEvent.keyDown(window, { key: 'ArrowLeft' })
  expect(onChange).toHaveBeenCalledWith('2026-10')
  onChange.mockClear()
  rerender(ui(true))
  fireEvent.keyDown(window, { key: 'ArrowLeft' })
  expect(onChange).not.toHaveBeenCalled()
})

test('About panel links to the source repository', () => {
  render(
    <LanguageProvider initial="en">
      <AboutPanel open version="v" onClose={() => {}} />
    </LanguageProvider>
  )
  const link = screen.getByRole('link', { name: /github\.com\/calzonswe\/off-peak/ })
  expect(link).toHaveAttribute('href', 'https://github.com/calzonswe/off-peak')
})

test('settings button opens the settings panel', async () => {
  const onOpenSettings = vi.fn()
  wrap(
    <TopBar
      homes={[{ id: 'h1', address: 'A', priceArea: 'SE3', gridArea: 'X' }]}
      homeId="h1"
      view={{ home: 'h1', period: { kind: 'month', month: '2026-11' } }}
      maxMonth="2026-12"
      maxYear="2026"
      yearEmpty={false}
      onViewChange={() => {}}
      onOpenAbout={() => {}}
      onOpenSettings={onOpenSettings}
    />
  )
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(onOpenSettings).toHaveBeenCalledTimes(1)
})

const yearBar = (period: { kind: 'month'; month: string } | { kind: 'year'; year: string } | { kind: 'last32' }, extra: { yearEmpty?: boolean } = {}) => {
  const onViewChange = vi.fn()
  wrap(
    <TopBar
      homes={[{ id: 'h1', address: 'A', priceArea: 'SE3', gridArea: 'X' }]}
      homeId="h1"
      view={{ home: 'h1', period }}
      maxMonth="2026-12"
      maxYear="2026"
      yearEmpty={extra.yearEmpty ?? false}
      onViewChange={onViewChange}
      onOpenAbout={() => {}}
      onOpenSettings={() => {}}
    />
  )
  return onViewChange
}

test('Year button switches from a month to its year', async () => {
  const onViewChange = yearBar({ kind: 'month', month: '2026-11' })
  await userEvent.click(screen.getByRole('button', { name: 'Year' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h1', period: { kind: 'year', year: '2026' } })
})

test('Year button from last 32 days gives the current year', async () => {
  const onViewChange = yearBar({ kind: 'last32' })
  await userEvent.click(screen.getByRole('button', { name: 'Year' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h1', period: { kind: 'year', year: '2026' } })
})

test('Month button from a past year gives January of that year', async () => {
  const onViewChange = yearBar({ kind: 'year', year: '2024' })
  await userEvent.click(screen.getByRole('button', { name: 'Month' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h1', period: { kind: 'month', month: '2024-01' } })
})

test('year mode shows year arrows that step years', async () => {
  const onViewChange = yearBar({ kind: 'year', year: '2025' })
  expect(screen.getByText('2025')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Previous year' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h1', period: { kind: 'year', year: '2024' } })
  await userEvent.click(screen.getByRole('button', { name: 'Next year' }))
  expect(onViewChange).toHaveBeenLastCalledWith({ home: 'h1', period: { kind: 'year', year: '2026' } })
})

test('year arrows: next disabled at max, previous disabled when the year is empty', () => {
  yearBar({ kind: 'year', year: '2026' }, { yearEmpty: true })
  expect(screen.getByRole('button', { name: 'Next year' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Previous year' })).toBeDisabled()
})

test('year keys: ArrowLeft steps back, ArrowRight is ignored at max', () => {
  const onChange = vi.fn()
  wrap(<YearNav year="2026" maxYear="2026" prevDisabled={false} onChange={onChange} />)
  fireEvent.keyDown(window, { key: 'ArrowLeft' })
  expect(onChange).toHaveBeenLastCalledWith('2025')
  onChange.mockClear()
  fireEvent.keyDown(window, { key: 'ArrowRight' })
  expect(onChange).not.toHaveBeenCalled()
})

test('year ArrowLeft is ignored when previous is disabled', () => {
  const onChange = vi.fn()
  wrap(<YearNav year="2026" maxYear="2026" prevDisabled onChange={onChange} />)
  fireEvent.keyDown(window, { key: 'ArrowLeft' })
  expect(onChange).not.toHaveBeenCalled()
})
