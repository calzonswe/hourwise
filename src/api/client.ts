import type { PeriodSelection } from '../state/viewState'
import { ApiError, type ApiErrorCode, type ApiHome, type ApiPeriod, type ApiStatus } from './types'

const KNOWN: ApiErrorCode[] = ['token_missing', 'token_rejected', 'rate_limited', 'tibber_unreachable', 'bad_request']

async function getJson<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, { headers: { Accept: 'application/json' } })
  } catch {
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

export const getStatus = () => getJson<ApiStatus>('/api/status')
export const getHomes = () => getJson<ApiHome[]>('/api/homes')

export function getPeriod(home: string, sel: PeriodSelection): Promise<ApiPeriod> {
  const q = new URLSearchParams({ home })
  if (sel.kind === 'month') q.set('month', sel.month)
  else q.set('range', 'last32')
  return getJson<ApiPeriod>(`/api/period?${q.toString()}`)
}

export const toApiError = (e: unknown): ApiError =>
  e instanceof ApiError ? e : new ApiError('unknown', e instanceof Error ? e.message : String(e))
