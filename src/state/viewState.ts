import { useCallback, useEffect, useRef, useState } from 'react'

export type PeriodSelection = { kind: 'month'; month: string } | { kind: 'last32' }

export interface ViewState {
  home: string | null
  period: PeriodSelection
}

const monthFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm',
  year: 'numeric',
  month: '2-digit',
})
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/** "YYYY-MM" of `now` in Stockholm. */
export const stockholmMonth = (now: Date): string => monthFormat.format(now)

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
