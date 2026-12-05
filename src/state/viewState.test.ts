import { expect, test } from 'vitest'
import { defaultPeriod, monthForYear, parseView, serializeView, shiftMonth, stockholmMonth, yearOfMonth } from './viewState'

const now = new Date('2026-12-04T12:00:00Z')

test('month helpers', () => {
  expect(stockholmMonth(new Date('2026-11-30T23:30:00Z'))).toBe('2026-12') // already Dec in Stockholm
  expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  expect(shiftMonth('2026-12', 1)).toBe('2027-01')
})

test('default is last month', () => {
  expect(defaultPeriod(now)).toEqual({ kind: 'month', month: '2026-11' })
})

test('parse valid URLs', () => {
  expect(parseView('?home=h1&month=2026-10', now)).toEqual({ home: 'h1', period: { kind: 'month', month: '2026-10' } })
  expect(parseView('?range=last32', now)).toEqual({ home: null, period: { kind: 'last32' } })
})

test('invalid or future months fall back to the default', () => {
  expect(parseView('?month=2027-01', now).period).toEqual({ kind: 'month', month: '2026-11' })
  expect(parseView('?month=garbage', now).period).toEqual({ kind: 'month', month: '2026-11' })
})

test('serialize round-trips', () => {
  const v = { home: 'h1', period: { kind: 'month', month: '2026-10' } } as const
  expect(serializeView(v)).toBe('?home=h1&month=2026-10')
  expect(parseView(serializeView(v), now)).toEqual(v)
  expect(serializeView({ home: null, period: { kind: 'last32' } })).toBe('?range=last32')
})

test('useViewState attaches the popstate listener once', async () => {
  const { renderHook } = await import('@testing-library/react')
  const { vi } = await import('vitest')
  const { useViewState } = await import('./viewState')
  const add = vi.spyOn(window, 'addEventListener')
  const { rerender } = renderHook(() => useViewState(() => new Date('2026-12-04T12:00:00Z')))
  rerender()
  rerender()
  expect(add.mock.calls.filter((c) => c[0] === 'popstate')).toHaveLength(1)
  add.mockRestore()
})

test('year in the URL', () => {
  const now = new Date('2026-12-05T10:00:00Z')
  expect(parseView('?year=2024', now).period).toEqual({ kind: 'year', year: '2024' })
  expect(parseView('?year=2027', now).period).toEqual({ kind: 'month', month: '2026-11' })
  expect(parseView('?year=24', now).period).toEqual({ kind: 'month', month: '2026-11' })
  expect(serializeView({ home: 'h', period: { kind: 'year', year: '2024' } })).toBe('?home=h&year=2024')
})

test('switching between month and year', () => {
  const now = new Date('2026-12-05T10:00:00Z')
  expect(monthForYear('2024', now)).toBe('2024-01')
  expect(monthForYear('2026', now)).toBe('2026-12')
  expect(yearOfMonth('2024-07')).toBe('2024')
})

test('day and week addresses', () => {
  const now = new Date('2026-12-05T10:00:00Z')
  expect(parseView('?day=2026-12-04', now).period).toEqual({ kind: 'day', day: '2026-12-04' })
  expect(parseView('?day=2026-12-05', now).period.kind).toBe('month') // today: no usage yet
  expect(parseView('?day=2026-02-30', now).period.kind).toBe('month')
  expect(parseView('?week=2026-W49', now).period).toEqual({ kind: 'week', week: '2026-W49' })
  expect(parseView('?week=2026-W50', now).period.kind).toBe('month') // future week
  expect(parseView('?week=2027-W53', now).period.kind).toBe('month') // no such week
  expect(serializeView({ home: 'h1', period: { kind: 'day', day: '2026-12-04' } })).toBe('?home=h1&day=2026-12-04')
  expect(serializeView({ home: null, period: { kind: 'week', week: '2026-W49' } })).toBe('?week=2026-W49')
})
