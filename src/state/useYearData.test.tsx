import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { clearPeriodMemory, loadPeriod } from './usePeriodData'
import { useYearData } from './useYearData'
import { ApiError, type ApiPeriod } from '../api/types'
import { octoberApiPeriod } from '../test/apiFixture'
import type { getPeriod } from '../api/client'

beforeEach(() => {
  clearPeriodMemory()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

interface Call {
  home: string
  month: string
  signal?: AbortSignal
  resolve: (p: ApiPeriod) => void
  reject: (e: unknown) => void
}

function controllable() {
  const calls: Call[] = []
  const fetcher = vi.fn((home: string, sel: { kind: string; month?: string }, signal?: AbortSignal) =>
    new Promise<ApiPeriod>((resolve, reject) => {
      calls.push({ home, month: sel.month ?? '', signal, resolve, reject })
    })
  ) as unknown as typeof getPeriod & ReturnType<typeof vi.fn>
  const call = (month: string) => calls.filter((c) => c.month === month).at(-1)!
  return { fetcher, calls, call }
}

const dec = () => new Date('2026-12-05T12:00:00Z')
const statuses = (r: { current: { months: { status: string }[] } }) => r.current.months.map((m) => m.status)

test('starts two months, then the next when one finishes', async () => {
  const { fetcher, call } = controllable()
  const { result } = renderHook(() => useYearData('h1', '2026', dec, fetcher))
  expect(statuses(result).slice(0, 3)).toEqual(['loading', 'loading', 'not-started'])
  expect(fetcher).toHaveBeenCalledTimes(2)
  await act(async () => call('2026-01').resolve(octoberApiPeriod()))
  expect(statuses(result).slice(0, 4)).toEqual(['ready', 'loading', 'loading', 'not-started'])
  expect(fetcher).toHaveBeenCalledTimes(3)
})

test('12 months for a past year, up to the current month for the current year', () => {
  const { fetcher } = controllable()
  expect(renderHook(() => useYearData('h1', '2026', dec, fetcher)).result.current.months).toHaveLength(12)
  const march = () => new Date('2026-03-10T12:00:00Z')
  expect(renderHook(() => useYearData('h1', '2026', march, fetcher)).result.current.months).toHaveLength(3)
  expect(renderHook(() => useYearData('h1', '2025', march, fetcher)).result.current.months).toHaveLength(12)
})

test('a month in memory is ready without a fetch', async () => {
  const fetcher = vi.fn(async () => octoberApiPeriod())
  await loadPeriod('h1', { kind: 'month', month: '2026-01' }, fetcher)
  expect(fetcher).toHaveBeenCalledTimes(1)
  const c = controllable()
  const { result } = renderHook(() => useYearData('h1', '2026', dec, c.fetcher))
  expect(result.current.months[0].status).toBe('ready')
  expect(result.current.months[0].data).toBeDefined()
  expect(c.calls.map((x) => x.month)).toEqual(['2026-02', '2026-03'])
})

test('a failed month does not stop the queue', async () => {
  const { fetcher, call } = controllable()
  const { result } = renderHook(() => useYearData('h1', '2026', dec, fetcher))
  await act(async () => call('2026-01').reject(new ApiError('tibber_unreachable')))
  expect(statuses(result).slice(0, 3)).toEqual(['failed', 'loading', 'loading'])
  expect(result.current.rateLimited).toBe(false)
})

test('rate limit stops new starts; retry restarts the rest', async () => {
  const { fetcher, call, calls } = controllable()
  const { result } = renderHook(() => useYearData('h1', '2026', dec, fetcher))
  await act(async () => call('2026-01').reject(new ApiError('rate_limited')))
  expect(result.current.rateLimited).toBe(true)
  expect(calls).toHaveLength(2)
  expect(result.current.months[0].status).toBe('not-started')
  await act(async () => call('2026-02').resolve(octoberApiPeriod()))
  expect(calls).toHaveLength(2)
  expect(result.current.months[1].status).toBe('ready')
  act(() => result.current.retry())
  expect(result.current.rateLimited).toBe(false)
  expect(calls).toHaveLength(4)
  expect(statuses(result).slice(0, 3)).toEqual(['loading', 'ready', 'loading'])
})

test('token rejected stops and is flagged', async () => {
  const { fetcher, call, calls } = controllable()
  const { result } = renderHook(() => useYearData('h1', '2026', dec, fetcher))
  await act(async () => call('2026-01').reject(new ApiError('token_rejected')))
  expect(result.current.tokenRejected).toBe(true)
  await act(async () => call('2026-02').resolve(octoberApiPeriod()))
  expect(calls).toHaveLength(2)
  expect(result.current.months[2].status).toBe('not-started')
})

test('changing year aborts the old run and ignores its late result', async () => {
  const { fetcher, calls } = controllable()
  const { result, rerender } = renderHook(({ y }) => useYearData('h1', y, dec, fetcher), {
    initialProps: { y: '2026' },
  })
  const first = calls[0]
  rerender({ y: '2025' })
  expect(first.signal?.aborted).toBe(true)
  expect(result.current.months[0].month).toBe('2025-01')
  await act(async () => first.resolve(octoberApiPeriod()))
  expect(result.current.months[0].month).toBe('2025-01')
  expect(result.current.months[0].status).toBe('loading')
})

test('an abort error never marks a month failed', async () => {
  const { fetcher, call } = controllable()
  const { result, unmount } = renderHook(() => useYearData('h1', '2026', dec, fetcher))
  const err = new DOMException('aborted', 'AbortError')
  await act(async () => call('2026-01').reject(err))
  expect(statuses(result)).not.toContain('failed')
  unmount()
})

test('months array identity is stable between unrelated renders', () => {
  const { fetcher } = controllable()
  const { result, rerender } = renderHook(() => useYearData('h1', '2026', dec, fetcher))
  const a = result.current.months
  rerender()
  expect(result.current.months).toBe(a)
})

test('retry reloads only failed months and leaves running requests alone', async () => {
  const { fetcher, call, calls } = controllable()
  const { result } = renderHook(() => useYearData('h1', '2026', dec, fetcher))
  await act(async () => call('2026-01').reject(new ApiError('tibber_unreachable')))
  expect(calls.map((c) => c.month)).toEqual(['2026-01', '2026-02', '2026-03'])
  act(() => result.current.retry())
  expect(calls).toHaveLength(3)
  expect(calls[1].signal?.aborted).toBe(false)
  expect(calls[2].signal?.aborted).toBe(false)
  expect(result.current.months[0].status).toBe('not-started')
  await act(async () => call('2026-02').resolve(octoberApiPeriod()))
  expect(calls.map((c) => c.month)).toEqual(['2026-01', '2026-02', '2026-03', '2026-01'])
  expect(statuses(result).slice(0, 3)).toEqual(['loading', 'ready', 'loading'])
})
