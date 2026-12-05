import type { PeriodSelection } from '../state/viewState'
import { ApiError, type ApiErrorCode, type ApiDayPrices, type ApiHome, type ApiPeriod, type ApiStatus, type ApiStorageStatus } from './types'

const KNOWN: ApiErrorCode[] = [
  'token_missing',
  'token_rejected',
  'rate_limited',
  'tibber_unreachable',
  'bad_request',
  'wrong_password',
  'storage_unavailable',
  'storage_write_failed',
  'bad_origin',
]

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, init)
  } catch (e) {
    // A cancelled request is not a server problem: let the caller see the AbortError.
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError('server_unreachable')
  }
  if (!res.ok) {
    let code: ApiErrorCode = 'unknown'
    try {
      const body = (await res.json()) as { error?: string }
      if (body.error && (KNOWN as string[]).includes(body.error)) code = body.error as ApiErrorCode
    } catch {
      // not JSON (e.g. a reverse-proxy error page)
      code = res.status >= 500 ? 'server_unreachable' : 'unknown'
    }
    throw new ApiError(code, `HTTP ${res.status} for ${path}`)
  }
  return (await res.json()) as T
}

const getJson = <T>(path: string, signal?: AbortSignal) =>
  request<T>(path, { headers: { Accept: 'application/json' }, signal })

function sendJson<T>(method: string, path: string, body?: unknown, password?: string): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  // Header values must be plain ASCII; percent-encoding lets å, ä, ö, € etc.
  // through unchanged. The server decodes it.
  if (password) headers['X-Settings-Password'] = encodeURIComponent(password)
  return request<T>(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export const getStatus = () => getJson<ApiStatus>('/api/status')
export const getHomes = () => getJson<ApiHome[]>('/api/homes')

export function getPeriod(home: string, sel: PeriodSelection, signal?: AbortSignal): Promise<ApiPeriod> {
  if (sel.kind !== 'month' && sel.kind !== 'last32') throw new Error(`${sel.kind} is built from months`)
  const q = new URLSearchParams({ home })
  if (sel.kind === 'month') q.set('month', sel.month)
  else q.set('range', 'last32')
  return getJson<ApiPeriod>(`/api/period?${q.toString()}`, signal)
}

export const getDayPrices = (home: string, day: string, signal?: AbortSignal) =>
  getJson<ApiDayPrices>(`/api/prices?${new URLSearchParams({ home, day }).toString()}`, signal)

export const getStorage = () => getJson<ApiStorageStatus>('/api/storage')
export const setStorageEnabled = (enabled: boolean, password?: string) =>
  sendJson<ApiStorageStatus>('PUT', '/api/storage', { enabled }, password)
export const deleteSavedData = (password?: string) =>
  sendJson<ApiStorageStatus>('DELETE', '/api/storage/data', undefined, password)

export const toApiError = (e: unknown): ApiError =>
  e instanceof ApiError ? e : new ApiError('unknown', e instanceof Error ? e.message : String(e))
