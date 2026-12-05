import { beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { ApiError } from '../api/types'
import { makeMonth } from '../test/rangeFixture'
import { clearPeriodMemory } from './usePeriodData'
import { rangePlan, useRangeData } from './useRangeData'

beforeEach(() => clearPeriodMemory())

const now = () => new Date('2026-12-05T10:00:00Z')
const nov = makeMonth('2026-11', ['2026-11-30'], { price: 1, paidPerKwh: 1.2 })
const dec = makeMonth('2026-12', ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], { price: 2, paidPerKwh: 1.8 })
const byMonth = (sel: { kind: string; month?: string }) => (sel.month === '2026-11' ? nov : dec)

test('plans the months a day or week needs, never a future month', () => {
  expect(rangePlan('h1', { kind: 'day', day: '2026-12-04' }, now())?.months).toEqual(['2026-12'])
  expect(rangePlan('h1', { kind: 'week', week: '2026-W49' }, now())?.months).toEqual(['2026-11', '2026-12'])
  const yearEnd = rangePlan('h1', { kind: 'week', week: '2026-W53' }, new Date('2026-12-29T10:00:00Z'))
  expect(yearEnd?.months).toEqual(['2026-12'])
  expect(rangePlan(null, { kind: 'day', day: '2026-12-04' }, now())).toBeNull()
  expect(rangePlan('h1', { kind: 'month', month: '2026-12' }, now())).toBeNull()
})

test('a week loads both months and sums with each month’s price', async () => {
  const fetcher = vi.fn(async (_h: string, sel: { kind: string; month?: string }) => byMonth(sel))
  const { result } = renderHook(() => useRangeData('h1', { kind: 'week', week: '2026-W49' }, now, fetcher))
  expect(result.current.status).toBe('loading')
  await waitFor(() => expect(result.current.status).toBe('ready'))
  expect(fetcher).toHaveBeenCalledTimes(2)
  if (result.current.status === 'ready') expect(result.current.summary.contractMonths).toEqual(['2026-11', '2026-12'])
})

test('stepping days within a loaded month needs no new request', async () => {
  const fetcher = vi.fn(async (_h: string, sel: { kind: string; month?: string }) => byMonth(sel))
  const { result, rerender } = renderHook(({ day }) => useRangeData('h1', { kind: 'day', day }, now, fetcher), {
    initialProps: { day: '2026-12-03' },
  })
  await waitFor(() => expect(result.current.status).toBe('ready'))
  rerender({ day: '2026-12-02' })
  expect(result.current.status).toBe('ready')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('error, then retry', async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new ApiError('tibber_unreachable')).mockResolvedValue(dec)
  const { result } = renderHook(() => useRangeData('h1', { kind: 'day', day: '2026-12-04' }, now, fetcher))
  await waitFor(() => expect(result.current.status).toBe('error'))
  if (result.current.status === 'error') expect(result.current.error.code).toBe('tibber_unreachable')
  act(() => result.current.retry())
  await waitFor(() => expect(result.current.status).toBe('ready'))
})

test('idle for month, year and last32', () => {
  const { result } = renderHook(() => useRangeData('h1', { kind: 'month', month: '2026-11' }, now, vi.fn()))
  expect(result.current.status).toBe('idle')
})
