import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getPeriod, toApiError } from '../api/client'
import type { ApiError, ApiPeriod } from '../api/types'
import { dayRange, monthsInRange, weekDays, weekRange } from '../calc/calendar'
import { summarizeRange, type RangeSummary } from '../calc/range'
import { loadPeriod, peekPeriod } from './usePeriodData'
import { stockholmMonth, type PeriodSelection } from './viewState'

export type RangeState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; summary: RangeSummary }
  | { status: 'error'; error: ApiError }

interface Plan {
  key: string
  months: string[]
  from: Date
  to: Date
}

/** The time range of a day or week and the months to load (a future month is never asked for). */
export function rangePlan(home: string | null, sel: PeriodSelection, now: Date): Plan | null {
  if (!home) return null
  if (sel.kind === 'day') return { key: `${home}|day|${sel.day}`, months: [sel.day.slice(0, 7)], ...dayRange(sel.day) }
  if (sel.kind === 'week') {
    const days = weekDays(sel.week)
    const current = stockholmMonth(now)
    return {
      key: `${home}|week|${sel.week}`,
      months: monthsInRange(days[0], days[6]).filter((m) => m <= current),
      ...weekRange(sel.week),
    }
  }
  return null
}

function fromMemory(home: string, plan: Plan, now: Date): RangeSummary | null {
  const data = plan.months.map((month) => peekPeriod(home, { kind: 'month', month }))
  if (data.some((d) => d === undefined)) return null
  return summarizeRange(data as ApiPeriod[], plan.from, plan.to, now)
}

/** Loads the month(s) behind a day or week through the shared month memory and works out its savings. */
export function useRangeData(
  home: string | null,
  sel: PeriodSelection,
  now: () => Date,
  fetcher: typeof getPeriod = getPeriod
): RangeState & { retry: () => void } {
  const nowRef = useRef(now)
  nowRef.current = now
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const selKey = sel.kind === 'day' ? sel.day : sel.kind === 'week' ? sel.week : ''
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plan = useMemo(() => rangePlan(home, sel, nowRef.current()), [home, sel.kind, selKey])
  const key = plan?.key ?? null
  const [state, setState] = useState<RangeState & { key: string | null }>({ key: null, status: 'idle' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!home || !plan) {
      setState((prev) => (prev.status === 'idle' && prev.key === null ? prev : { key: null, status: 'idle' }))
      return
    }
    const hit = fromMemory(home, plan, nowRef.current())
    if (hit) {
      setState({ key: plan.key, status: 'ready', summary: hit })
      return
    }
    let cancelled = false
    setState({ key: plan.key, status: 'loading' })
    Promise.all(plan.months.map((month) => loadPeriod(home, { kind: 'month', month }, fetcherRef.current))).then(
      (data) => {
        if (!cancelled) {
          setState({ key: plan.key, status: 'ready', summary: summarizeRange(data, plan.from, plan.to, nowRef.current()) })
        }
      },
      (e: unknown) => {
        if (!cancelled) setState({ key: plan.key, status: 'error', error: toApiError(e) })
      }
    )
    return () => {
      cancelled = true
    }
    // `plan` is fully described by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])

  const retry = useCallback(() => setAttempt((a) => a + 1), [])

  // Never show another range's state: until the effect catches up, use memory or "loading".
  let current: RangeState
  if (state.key === key) {
    const { key: _k, ...rest } = state
    current = rest
  } else {
    const hit = home && plan ? fromMemory(home, plan, nowRef.current()) : null
    current = hit ? { status: 'ready', summary: hit } : key ? { status: 'loading' } : { status: 'idle' }
  }
  return { ...current, retry }
}
