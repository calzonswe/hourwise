import { beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { clearPeriodMemory, loadPeriod, usePeriodData } from './usePeriodData'
import { ApiError } from '../api/types'
import { octoberApiPeriod } from '../test/apiFixture'

beforeEach(() => clearPeriodMemory())

const sel = { kind: 'month', month: '2026-10' } as const

test('idle without a home', () => {
  const { result } = renderHook(() => usePeriodData(null, sel, vi.fn()))
  expect(result.current.status).toBe('idle')
})

test('loads, then serves the same period from memory', async () => {
  const fetcher = vi.fn(async () => octoberApiPeriod())
  const { result, rerender } = renderHook(() => usePeriodData('h1', sel, fetcher))
  expect(result.current.status).toBe('loading')
  await waitFor(() => expect(result.current.status).toBe('ready'))
  rerender()
  renderHook(() => usePeriodData('h1', sel, fetcher))
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('error, then retry succeeds', async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new ApiError('tibber_unreachable'))
    .mockResolvedValueOnce(octoberApiPeriod())
  const { result } = renderHook(() => usePeriodData('h1', sel, fetcher))
  await waitFor(() => expect(result.current.status).toBe('error'))
  if (result.current.status === 'error') expect(result.current.error.code).toBe('tibber_unreachable')
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.status).toBe('ready'))
})

const selB = { kind: 'month', month: '2026-11' } as const

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

test('switching period never shows the previous period data', async () => {
  const pending = deferred<ReturnType<typeof octoberApiPeriod>>()
  const fetcher = vi.fn((_h: string, s: { kind: string }) =>
    s.kind === 'month' && 'month' in s && s.month === '2026-10' ? Promise.resolve(octoberApiPeriod()) : pending.promise
  ) as never
  const seen: string[] = []
  const { result, rerender } = renderHook(
    ({ s }) => {
      const r = usePeriodData('h1', s, fetcher)
      seen.push(r.status)
      return r
    },
    { initialProps: { s: sel as typeof sel | typeof selB } }
  )
  await waitFor(() => expect(result.current.status).toBe('ready'))
  seen.length = 0
  rerender({ s: selB })
  expect(seen[0]).toBe('loading')
  expect(seen).not.toContain('ready')
})

test('an unstable fetcher does not refetch while loading', async () => {
  const pending = deferred<ReturnType<typeof octoberApiPeriod>>()
  const calls = vi.fn()
  const { rerender } = renderHook(() =>
    usePeriodData('h1', sel, ((...a: unknown[]) => (calls(...a), pending.promise)) as never)
  )
  rerender()
  rerender()
  expect(calls).toHaveBeenCalledTimes(1)
})

test('partial periods expire after one hour, complete ones do not', async () => {
  let now = 1_000_000
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
  const partialFetch = vi.fn(async () =>
    octoberApiPeriod({ period: { ...octoberApiPeriod().period, partial: true } })
  )
  const doneFetch = vi.fn(async () => octoberApiPeriod({ gaps: [] }))

  const a = renderHook(() => usePeriodData('p', sel, partialFetch))
  await waitFor(() => expect(a.result.current.status).toBe('ready'))
  const b = renderHook(() => usePeriodData('d', sel, doneFetch))
  await waitFor(() => expect(b.result.current.status).toBe('ready'))

  now += 59 * 60_000
  renderHook(() => usePeriodData('p', sel, partialFetch))
  expect(partialFetch).toHaveBeenCalledTimes(1)

  now += 2 * 60_000
  const a2 = renderHook(() => usePeriodData('p', sel, partialFetch))
  expect(a2.result.current.status).toBe('loading')
  await waitFor(() => expect(a2.result.current.status).toBe('ready'))
  expect(partialFetch).toHaveBeenCalledTimes(2)
  renderHook(() => usePeriodData('d', sel, doneFetch))
  expect(doneFetch).toHaveBeenCalledTimes(1)
  spy.mockRestore()
})

test('a slow response for the old period never overwrites the new one', async () => {
  const slow = deferred<ReturnType<typeof octoberApiPeriod>>()
  const fast = deferred<ReturnType<typeof octoberApiPeriod>>()
  const fetcher = vi.fn((_h: string, s: { kind: string }) =>
    'month' in s && s.month === '2026-10' ? slow.promise : fast.promise
  ) as never
  const { result, rerender } = renderHook(({ s }) => usePeriodData('h1', s, fetcher), {
    initialProps: { s: sel as typeof sel | typeof selB },
  })
  rerender({ s: selB })
  const novData = octoberApiPeriod({ gaps: [] })
  await act(async () => fast.resolve(novData))
  await waitFor(() => expect(result.current.status).toBe('ready'))
  await act(async () => slow.resolve(octoberApiPeriod({ gaps: ['x'] })))
  if (result.current.status === 'ready') expect(result.current.data.gaps).toEqual([])
  else throw new Error('expected ready')
})

test.each([
  ['gaps', { gaps: ['2026-10-03T00:00:00Z'] }],
  ['no profile', { profileAvailable: false, gaps: [] }],
])('non-partial periods with %s also expire after one hour', async (_name, override) => {
  let now = 5_000_000
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
  const fetcher = vi.fn(async () => octoberApiPeriod(override as never))
  const a = renderHook(() => usePeriodData(`x-${_name}`, sel, fetcher))
  await waitFor(() => expect(a.result.current.status).toBe('ready'))
  now += 61 * 60_000
  const a2 = renderHook(() => usePeriodData(`x-${_name}`, sel, fetcher))
  expect(a2.result.current.status).toBe('loading')
  await waitFor(() => expect(a2.result.current.status).toBe('ready'))
  expect(fetcher).toHaveBeenCalledTimes(2)
  spy.mockRestore()
})

// The server never caches a saved fallback so the next request tries Tibber
// again; the browser must not keep it either.
const savedSource = { kind: 'saved', savedAt: '2026-12-01T10:00:00Z', reason: 'tibber_unreachable' } as const

test('a saved fallback is fetched again next time (month view)', async () => {
  const fetcher = vi.fn(async () => octoberApiPeriod({ gaps: [], source: savedSource }))
  const a = renderHook(() => usePeriodData('s1', sel, fetcher))
  await waitFor(() => expect(a.result.current.status).toBe('ready'))
  const b = renderHook(() => usePeriodData('s1', sel, fetcher))
  await waitFor(() => expect(b.result.current.status).toBe('ready'))
  expect(fetcher).toHaveBeenCalledTimes(2)
})

test('a saved fallback is fetched again next time (loadPeriod)', async () => {
  const fetcher = vi.fn(async () => octoberApiPeriod({ gaps: [], source: savedSource }))
  await loadPeriod('s2', sel, fetcher)
  await loadPeriod('s2', sel, fetcher)
  expect(fetcher).toHaveBeenCalledTimes(2)
})

test.each([
  ['live', { kind: 'live' }],
  ['saved-settled', { kind: 'saved-settled' }],
])('a %s answer is still kept in memory', async (name, source) => {
  const fetcher = vi.fn(async () => octoberApiPeriod({ gaps: [], source: source as never }))
  await loadPeriod(`k-${name}`, sel, fetcher)
  await loadPeriod(`k-${name}`, sel, fetcher)
  const h = renderHook(() => usePeriodData(`k-${name}`, sel, fetcher))
  expect(h.result.current.status).toBe('ready')
  expect(fetcher).toHaveBeenCalledTimes(1)
})
