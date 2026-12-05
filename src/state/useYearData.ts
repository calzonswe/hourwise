import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getPeriod, toApiError } from '../api/client'
import type { YearMonth } from '../calc/year'
import { loadPeriod, peekPeriod } from './usePeriodData'
import { stockholmMonth, stockholmYear } from './viewState'

const MAX_IN_FLIGHT = 2

interface Flags {
  rateLimited: boolean
  tokenRejected: boolean
}

interface Snapshot extends Flags {
  run: string
  months: YearMonth[]
}

/** "YYYY-01" up to "YYYY-12", or up to the current Stockholm month in the current year. */
function monthsOf(year: string, now: Date): string[] {
  const last = stockholmYear(now) === year ? Number(stockholmMonth(now).slice(5)) : 12
  return Array.from({ length: last }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
}

function initialMonths(home: string, names: string[]): YearMonth[] {
  return names.map((month) => {
    const data = peekPeriod(home, { kind: 'month', month })
    return data ? { month, status: 'ready', data } : { month, status: 'not-started' }
  })
}

/**
 * Loads the months of a year through the ordinary month request, at most two
 * at a time, January first. Shares the month view's memory.
 */
export function useYearData(
  home: string | null,
  year: string | null,
  now: () => Date,
  fetcher: typeof getPeriod = getPeriod
): { months: YearMonth[]; retry: () => void; rateLimited: boolean; tokenRejected: boolean } {
  const runRef = useRef<{ retry: () => void } | null>(null)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const nowRef = useRef(now)
  nowRef.current = now

  const runKey = home && year ? `${home}|${year}` : ''
  const [snap, setSnap] = useState<Snapshot>({ run: '', months: [], rateLimited: false, tokenRejected: false })

  // Used until the effect has caught up after home/year change, so another
  // year's months are never shown.
  const fallback = useMemo<Snapshot>(
    () => ({
      run: runKey,
      months: home && year ? initialMonths(home, monthsOf(year, nowRef.current())) : [],
      rateLimited: false,
      tokenRejected: false,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runKey]
  )

  useEffect(() => {
    if (!home || !year) {
      setSnap((p) => (p.run === '' ? p : { run: '', months: [], rateLimited: false, tokenRejected: false }))
      return
    }
    const controller = new AbortController()
    let cancelled = false
    let stopped = false
    let inFlight = 0
    const flags: Flags = { rateLimited: false, tokenRejected: false }
    const items = initialMonths(home, monthsOf(year, nowRef.current()))

    const publish = () => setSnap({ run: runKey, months: items.map((m) => ({ ...m })), ...flags })

    const set = (i: number, status: YearMonth['status'], data?: YearMonth['data']) => {
      items[i] = data ? { month: items[i].month, status, data } : { month: items[i].month, status }
    }

    const pump = () => {
      while (!stopped && inFlight < MAX_IN_FLIGHT) {
        const i = items.findIndex((m) => m.status === 'not-started')
        if (i < 0) break
        set(i, 'loading')
        inFlight++
        const month = items[i].month
        loadPeriod(home, { kind: 'month', month }, fetcherRef.current, controller.signal).then(
          (data) => {
            if (cancelled) return
            inFlight--
            set(i, 'ready', data)
            pump()
            publish()
          },
          (e: unknown) => {
            if (cancelled) return
            inFlight--
            const err = toApiError(e)
            if ((e as { name?: string } | null)?.name === 'AbortError') {
              // Defensive: aborts only happen on cleanup (handled by `cancelled`).
              // Never a failure; leave it for the user's retry rather than loop.
              console.warn(`year ${year}: request for ${month} was aborted`)
              set(i, 'not-started')
              stopped = true
            } else if (err.code === 'rate_limited') {
              console.warn(`year ${year}: rate limited at ${month}; pausing`)
              set(i, 'not-started')
              flags.rateLimited = true
              stopped = true
            } else if (err.code === 'token_rejected') {
              console.warn(`year ${year}: token rejected at ${month}; stopping`)
              set(i, 'not-started')
              flags.tokenRejected = true
              stopped = true
            } else {
              console.warn(`year ${year}: ${month} failed (${err.code})`)
              set(i, 'failed')
              pump()
            }
            publish()
          }
        )
      }
    }

    // Try again: only failed and not-started months; running requests are left alone.
    runRef.current = {
      retry: () => {
        if (cancelled) return
        items.forEach((m, i) => {
          if (m.status === 'failed') set(i, 'not-started')
        })
        flags.rateLimited = false
        flags.tokenRejected = false
        stopped = false
        pump()
        publish()
      },
    }
    // Always publish once so the first state reflects what was started.
    pump()
    publish()
    const mine = runRef.current
    return () => {
      if (runRef.current === mine) runRef.current = null
      cancelled = true
      controller.abort()
    }
  }, [home, year, runKey])

  const retry = useCallback(() => runRef.current?.retry(), [])

  const current = snap.run === runKey ? snap : fallback
  return { months: current.months, retry, rateLimited: current.rateLimited, tokenRejected: current.tokenRejected }
}
