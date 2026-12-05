import { useCallback, useEffect, useRef, useState } from 'react'
import { currentWeek, isValidDay, isValidWeek, yesterdayKey } from '../calc/calendar'

export type PeriodSelection =
  | { kind: 'day'; day: string }
  | { kind: 'week'; week: string }
  | { kind: 'month'; month: string }
  | { kind: 'year'; year: string }
  | { kind: 'last32' }

export interface ViewState {
  home: string | null
  period: PeriodSelection
}

const monthFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric',
  month: '2-digit',
})
const YEAR = /^\d{4}$/
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/** "YYYY-MM" of `now` in Stockholm. */
export const stockholmMonth = (now: Date): string => monthFormat.format(now)

/** "YYYY" of `now` in Stockholm. */
export const stockholmYear = (now: Date): string => stockholmMonth(now).slice(0, 4)

export const yearOfMonth = (ym: string): string => ym.slice(0, 4)

/** The month to show when switching to a month view from a year: January, or the current month for the current year. */
export function monthForYear(year: string, now: Date): string {
  const current = stockholmMonth(now)
  return yearOfMonth(current) === year ? current : `${year}-01`
}

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export const defaultPeriod = (now: Date): PeriodSelection => ({
  kind: 'month',
  month: shiftMonth(stockholmMonth(now), -1),
})

export function parseView(search: string, now: Date): ViewState {
  const q = new URLSearchParams(search)
  const home = q.get('home') || null
  if (q.get('range') === 'last32') return { home, period: { kind: 'last32' } }
  const day = q.get('day')
  if (day && isValidDay(day) && day <= yesterdayKey(now)) return { home, period: { kind: 'day', day } }
  const week = q.get('week')
  if (week && isValidWeek(week) && week <= currentWeek(now)) return { home, period: { kind: 'week', week } }
  const year = q.get('year')
  if (year && YEAR.test(year) && year <= stockholmYear(now)) {
    return { home, period: { kind: 'year', year } }
  }
  const month = q.get('month')
  if (month && MONTH.test(month) && month <= stockholmMonth(now)) {
    return { home, period: { kind: 'month', month } }
  }
  return { home, period: defaultPeriod(now) }
}

export function serializeView(v: ViewState): string {
  const q = new URLSearchParams()
  if (v.home) q.set('home', v.home)
  if (v.period.kind === 'month') q.set('month', v.period.month)
  else if (v.period.kind === 'year') q.set('year', v.period.year)
  else if (v.period.kind === 'day') q.set('day', v.period.day)
  else if (v.period.kind === 'week') q.set('week', v.period.week)
  else q.set('range', 'last32')
  return `?${q.toString()}`
}

/** View state mirrored to the URL, so reload, bookmarks and the back button work. */
export function useViewState(now: () => Date = () => new Date()): [ViewState, (v: ViewState) => void] {
  const nowRef = useRef(now)
  nowRef.current = now
  const [view, setViewState] = useState(() => parseView(window.location.search, now()))

  useEffect(() => {
    const onPop = () => setViewState(parseView(window.location.search, nowRef.current()))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const setView = useCallback((v: ViewState) => {
    setViewState(v)
    const next = serializeView(v)
    if (next !== window.location.search) window.history.pushState(null, '', next)
  }, [])

  return [view, setView]
}
