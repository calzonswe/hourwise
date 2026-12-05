import { useEffect, useRef, useState } from 'react'
import { getDayPrices } from '../api/client'
import type { ApiPrice } from '../api/types'

export type DayPricesState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; prices: ApiPrice[] }
  | { status: 'error' }

// 15-minute prices already loaded this session (a past day never changes).
const memory = new Map<string, ApiPrice[]>()
export const clearDayPriceMemory = () => memory.clear()

/** One day's 15-minute prices for the Day chart. A failure is a state, never thrown: the chart falls back to hourly prices. */
export function useDayPrices(
  home: string | null,
  day: string | null,
  fetcher: typeof getDayPrices = getDayPrices
): DayPricesState {
  const key = home && day ? `${home}|${day}` : null
  const [state, setState] = useState<DayPricesState & { key: string | null }>({ key: null, status: 'idle' })
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  useEffect(() => {
    if (!home || !day || !key) {
      setState((prev) => (prev.status === 'idle' && prev.key === null ? prev : { key: null, status: 'idle' }))
      return
    }
    const hit = memory.get(key)
    if (hit) {
      setState({ key, status: 'ready', prices: hit })
      return
    }
    let cancelled = false
    setState({ key, status: 'loading' })
    fetcherRef.current(home, day).then(
      (r) => {
        memory.set(key, r.prices)
        if (!cancelled) setState({ key, status: 'ready', prices: r.prices })
      },
      (error) => {
        console.warn('15-minute prices for', day, 'not available; showing hourly prices', error)
        if (!cancelled) setState({ key, status: 'error' })
      }
    )
    return () => {
      cancelled = true
    }
  }, [home, day, key])

  if (state.key !== key) {
    const hit = key ? memory.get(key) : undefined
    return hit ? { status: 'ready', prices: hit } : key ? { status: 'loading' } : { status: 'idle' }
  }
  const { key: _k, ...rest } = state
  return rest
}
