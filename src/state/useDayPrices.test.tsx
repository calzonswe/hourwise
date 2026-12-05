import { beforeEach, expect, test, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { ApiError } from '../api/types'
import { clearDayPriceMemory, useDayPrices } from './useDayPrices'

beforeEach(() => clearDayPriceMemory())

const answer = { day: '2026-12-04', resolution: 'PT15M' as const, prices: [{ start: '2026-12-03T23:00:00Z', total: 1.1 }] }

test('loads once and remembers', async () => {
  const fetcher = vi.fn(async () => answer)
  const { result } = renderHook(() => useDayPrices('h1', '2026-12-04', fetcher))
  await waitFor(() => expect(result.current.status).toBe('ready'))
  if (result.current.status === 'ready') expect(result.current.prices).toHaveLength(1)
  const again = renderHook(() => useDayPrices('h1', '2026-12-04', fetcher))
  expect(again.result.current.status).toBe('ready')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

test('a failure is reported, not thrown, and logged', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const fetcher = vi.fn(async () => {
    throw new ApiError('tibber_unreachable')
  })
  const { result } = renderHook(() => useDayPrices('h1', '2026-12-04', fetcher))
  await waitFor(() => expect(result.current.status).toBe('error'))
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})

test('idle without a day', () => {
  const { result } = renderHook(() => useDayPrices('h1', null, vi.fn()))
  expect(result.current.status).toBe('idle')
})
