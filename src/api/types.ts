// Every `start`, `from` and `to` below is an RFC 3339 timestamp WITH an offset
// (e.g. 2026-11-01T00:00:00+01:00 or 2026-10-31T23:00:00Z).
export type Resolution = 'PT15M' | 'PT1H'

export interface ApiHome {
  id: string
  address: string
  priceArea: string
  gridArea: string
}

export interface ApiStatus {
  tokenConfigured: boolean
  tokenValid: boolean | null
  version: string
}

export interface ApiConsumption {
  start: string
  kwh: number | null
  cost: number | null
}

export interface ApiPrice {
  start: string
  total: number
}

export interface ApiProfile {
  start: string
  value: number
}

export interface ApiPeriodInfo {
  from: string
  to: string
  label: string
  partial: boolean
  expectedDays: number
}

export interface ApiDayPrices {
  day: string
  resolution: Resolution
  prices: ApiPrice[]
}

export interface ApiPeriod {
  period: ApiPeriodInfo
  resolution: Resolution
  consumption: ApiConsumption[]
  prices: ApiPrice[]
  profile: ApiProfile[]
  profileAvailable: boolean
  /** eSett values the server smoothed as obvious errors (shown to the user). */
  profileCorrections: ApiCorrection[]
  gaps: string[]
  /** Where the data came from. Optional so older cached answers still type-check. */
  source?: ApiSource
}

export type ApiSource =
  | { kind: 'live' }
  | { kind: 'saved-settled' }
  | {
      kind: 'saved'
      savedAt: string
      reason: 'tibber_unreachable' | 'esett_unreachable' | 'rate_limited'
    }

/** Mirrors the server's GET /api/storage answer; empty fields are omitted by the server. */
export interface ApiStorageStatus {
  available: boolean
  enabled: boolean
  passwordRequired: boolean
  months: number
  firstMonth?: string
  lastMonth?: string
  bytes: number
  downloading: { done: number; total: number | null } | null
  lastUpdate: string | null
  lastError: { at: string; code: string; retryAt: string } | null
  writeError?: string
}

export interface ApiCorrection {
  start: string
  original: number
  replacement: number
}

export type ApiErrorCode =
  | 'token_missing'
  | 'token_rejected'
  | 'rate_limited'
  | 'tibber_unreachable'
  | 'server_unreachable'
  | 'bad_request'
  | 'wrong_password'
  | 'storage_unavailable'
  | 'storage_write_failed'
  | 'bad_origin'
  | 'unknown'

export class ApiError extends Error {
  readonly code: ApiErrorCode
  constructor(code: ApiErrorCode, message?: string) {
    super(message ?? code)
    this.name = 'ApiError'
    this.code = code
  }
}
