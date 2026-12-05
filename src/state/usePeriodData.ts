import { useCallback, useEffect, useRef, useState } from 'react'
import { getPeriod, toApiError } from '../api/client'
import type { ApiError, ApiPeriod } from '../api/types'
import type { PeriodSelection } from './viewState'

export type PeriodState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: ApiPeriod }
  | { status: 'error'; error: ApiError }

// Periods already loaded this session, so stepping back and forth is instant.
// Periods that may still change (partial, with gaps or without a profile)
// expire after an hour, matching the server's cache.
const LIVE_TTL_MS = 60 * 60 * 1000
const memory = new Map<string, { data: ApiPeriod; fetchedAt: number }>()
export const clearPeriodMemory = () => memory.clear()

// A saved fallback (Tibber or eSett unreachable) is never kept: the server
// does not cache it either, so the next request tries the live source again
// and the "Saved data from …" note never outlives the outage.
function remember(key: string, data: ApiPeriod) {
  if (data.source?.kind === 'saved') return
  memory.set(key, { data, fetchedAt: Date.now() })
}

function recall(key: string): ApiPeriod | undefined {
  const e = memory.get(key)
  if (!e) return undefined
  const d = e.data
  const maybeChanging = d.period.partial || d.gaps.length > 0 || !d.profileAvailable
  if (maybeChanging && Date.now() - e.fetchedAt > LIVE_TTL_MS) {
    memory.delete(key)
    return undefined
  }
  return e.data
}

function keyOf(home: string, sel: PeriodSelection): string {
  if (sel.kind === 'month') return `${home}|${sel.month}`
  if (sel.kind === 'last32') return `${home}|last32`
  throw new Error(`${sel.kind} is not loaded as one period`)
}

/** What the shared memory holds for a period right now (expiry rules applied). */
export function peekPeriod(home: string, sel: PeriodSelection): ApiPeriod | undefined {
  return recall(keyOf(home, sel))
}

/** Memory hit resolves at once; otherwise fetch and store in the shared memory. */
export async function loadPeriod(
  home: string,
  sel: PeriodSelection,
  fetcher: typeof getPeriod,
  signal?: AbortSignal
): Promise<ApiPeriod> {
  const key = keyOf(home, sel)
  const hit = recall(key)
  if (hit) return hit
  const data = await fetcher(home, sel, signal)
  remember(key, data)
  return data
}

export function usePeriodData(
  home: string | null,
  sel: PeriodSelection,
  fetcher: typeof getPeriod = getPeriod
): PeriodState & { retry: () => void } {
  // Year, week and day are built from months elsewhere; this hook stays idle for them.
  const key = home && (sel.kind === 'month' || sel.kind === 'last32') ? keyOf(home, sel) : null
  const [state, setState] = useState<PeriodState & { key: string | null }>({ key, status: 'idle' })
  const [attempt, setAttempt] = useState(0)
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  useEffect(() => {
    if (!home || !key) {
      setState((prev) => (prev.status === 'idle' && prev.key === null ? prev : { key: null, status: 'idle' }))
      return
    }
    const hit = recall(key)
    if (hit) {
      setState({ key, status: 'ready', data: hit })
      return
    }
    let cancelled = false
    setState({ key, status: 'loading' })
    fetcherRef.current(home, sel).then(
      (data) => {
        remember(key, data)
        if (!cancelled) setState({ key, status: 'ready', data })
      },
      (e: unknown) => {
        if (!cancelled) setState({ key, status: 'error', error: toApiError(e) })
      }
    )
    return () => {
      cancelled = true
    }
    // `sel` is fully described by `key`.
  }, [key, attempt])

  const retry = useCallback(() => setAttempt((a) => a + 1), [])

  // Never show another period's state: on the first render after `key` changes,
  // fall back to memory or "loading" until the effect has caught up.
  let current: PeriodState
  if (state.key === key) {
    const { key: _k, ...rest } = state
    current = rest
  } else {
    const hit = key ? recall(key) : undefined
    current = hit ? { status: 'ready', data: hit } : key ? { status: 'loading' } : { status: 'idle' }
  }
  return { ...current, retry }
}
