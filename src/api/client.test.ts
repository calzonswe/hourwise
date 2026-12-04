import { afterEach, expect, test, vi } from 'vitest'
import { getPeriod, getStatus, toApiError } from './client'
import { ApiError } from './types'

afterEach(() => vi.unstubAllGlobals())

const respond = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))

test('getStatus returns JSON', async () => {
  respond(200, { tokenConfigured: true, tokenValid: true, version: 'v' })
  expect(await getStatus()).toEqual({ tokenConfigured: true, tokenValid: true, version: 'v' })
})

test('getPeriod builds the query string', async () => {
  respond(200, {})
  await getPeriod('h 1', { kind: 'month', month: '2026-11' })
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/period?home=h+1&month=2026-11')
  await getPeriod('h1', { kind: 'last32' })
  expect(vi.mocked(fetch).mock.calls[1][0]).toBe('/api/period?home=h1&range=last32')
})

test('server error codes become ApiError codes', async () => {
  respond(401, { error: 'token_rejected' })
  await expect(getStatus()).rejects.toMatchObject({ code: 'token_rejected' })
})

test('network failure becomes server_unreachable', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  await expect(getStatus()).rejects.toMatchObject({ code: 'server_unreachable' })
})

test('toApiError keeps ApiErrors and wraps the rest', () => {
  const e = new ApiError('rate_limited')
  expect(toApiError(e)).toBe(e)
  expect(toApiError(new Error('x')).code).toBe('unknown')
})
