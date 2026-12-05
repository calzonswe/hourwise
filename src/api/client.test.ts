import { afterEach, expect, test, vi } from 'vitest'
import { deleteSavedData, getDayPrices, getPeriod, getStatus, getStorage, setStorageEnabled, toApiError } from './client'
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

test('setStorageEnabled sends JSON and the password header only when given', async () => {
  respond(200, { available: true })
  await setStorageEnabled(true, 'pw')
  const [url, init] = vi.mocked(fetch).mock.calls[0]
  expect(url).toBe('/api/storage')
  expect(init?.method).toBe('PUT')
  expect(init?.body).toBe('{"enabled":true}')
  const h = init?.headers as Record<string, string>
  expect(h['Content-Type']).toBe('application/json')
  expect(h['X-Settings-Password']).toBe('pw')
  await setStorageEnabled(false)
  const h2 = vi.mocked(fetch).mock.calls[1][1]?.headers as Record<string, string>
  expect(h2['X-Settings-Password']).toBeUndefined()
})

test('deleteSavedData uses DELETE /api/storage/data', async () => {
  respond(200, { available: true })
  await deleteSavedData('pw')
  const [url, init] = vi.mocked(fetch).mock.calls[0]
  expect(url).toBe('/api/storage/data')
  expect(init?.method).toBe('DELETE')
  expect((init?.headers as Record<string, string>)['X-Settings-Password']).toBe('pw')
})

test('a 403 wrong_password becomes an ApiError with that code', async () => {
  respond(403, { error: 'wrong_password' })
  await expect(setStorageEnabled(true, 'x')).rejects.toMatchObject({ code: 'wrong_password' })
  respond(503, { error: 'storage_unavailable' })
  await expect(getStorage()).rejects.toMatchObject({ code: 'storage_unavailable' })
})

test('getPeriod passes the abort signal and keeps the AbortError', async () => {
  respond(200, {})
  const ctrl = new AbortController()
  await getPeriod('h', { kind: 'month', month: '2026-11' }, ctrl.signal)
  expect(vi.mocked(fetch).mock.calls[0][1]?.signal).toBe(ctrl.signal)
  const abort = new DOMException('aborted', 'AbortError')
  vi.stubGlobal('fetch', vi.fn(async () => { throw abort }))
  await expect(getPeriod('h', { kind: 'last32' }, ctrl.signal)).rejects.toBe(abort)
})

test('the password is sent percent-encoded, so non-ASCII characters survive', async () => {
  respond(200, { available: true })
  await setStorageEnabled(true, 'åäö€ pass')
  const h = vi.mocked(fetch).mock.calls[0][1]?.headers as Record<string, string>
  expect(h['X-Settings-Password']).toBe('%C3%A5%C3%A4%C3%B6%E2%82%AC%20pass')
  // A real Headers object accepts it (raw "€" would throw).
  expect(() => new Headers(h)).not.toThrow()
  await deleteSavedData('åäö€ pass')
  const h2 = vi.mocked(fetch).mock.calls[1][1]?.headers as Record<string, string>
  expect(h2['X-Settings-Password']).toBe('%C3%A5%C3%A4%C3%B6%E2%82%AC%20pass')
})

test('a 403 bad_origin keeps its own code', async () => {
  respond(403, { error: 'bad_origin' })
  await expect(deleteSavedData()).rejects.toMatchObject({ code: 'bad_origin' })
})

test('getDayPrices builds the query string', async () => {
  respond(200, { day: '2026-12-04', resolution: 'PT15M', prices: [] })
  await getDayPrices('h1', '2026-12-04')
  expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/prices?home=h1&day=2026-12-04')
})
