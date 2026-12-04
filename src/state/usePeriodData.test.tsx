import { beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { clearPeriodMemory, usePeriodData } from './usePeriodData'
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
