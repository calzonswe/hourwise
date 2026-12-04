import { useCallback, useEffect, useState } from 'react'
import { getPeriod, toApiError } from '../api/client'
import type { ApiError, ApiPeriod } from '../api/types'
import type { PeriodSelection } from './viewState'

export type PeriodState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: ApiPeriod }
  | { status: 'error'; error: ApiError }

// Periods already loaded this session, so stepping back and forth is instant.
const memory = new Map<string, ApiPeriod>()
export const clearPeriodMemory = () => memory.clear()

const keyOf = (home: string, sel: PeriodSelection) =>
  `${home}|${sel.kind === 'month' ? sel.month : 'last32'}`

export function usePeriodData(
  home: string | null,
  sel: PeriodSelection,
  fetcher: typeof getPeriod = getPeriod
): PeriodState & { retry: () => void } {
  const key = home ? keyOf(home, sel) : null
  const [state, setState] = useState<PeriodState>(() => {
    const hit = key ? memory.get(key) : undefined
    return hit ? { status: 'ready', data: hit } : { status: key ? 'loading' : 'idle' }
  })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!home || !key) {
      // Keep the same state object when already idle, so an unstable `fetcher` cannot cause a render loop.
      setState((prev) => (prev.status === 'idle' ? prev : { status: 'idle' }))
      return
    }
    const hit = memory.get(key)
    if (hit) {
      setState({ status: 'ready', data: hit })
      return
    }
    let cancelled = false
    setState({ status: 'loading' })
    fetcher(home, sel).then(
      (data) => {
        memory.set(key, data)
        if (!cancelled) setState({ status: 'ready', data })
      },
      (e: unknown) => {
        if (!cancelled) setState({ status: 'error', error: toApiError(e) })
      }
    )
    return () => {
      cancelled = true
    }
    // `sel` is fully described by `key`.
  }, [key, attempt, fetcher])

  const retry = useCallback(() => setAttempt((a) => a + 1), [])
  return { ...state, retry }
}
