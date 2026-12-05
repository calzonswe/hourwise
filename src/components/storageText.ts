import type { ApiSource, ApiStorageStatus } from '../api/types'
import { formatDateTime, formatMonthShort, formatNumber } from '../i18n/format'
import type { Lang, MessageKey } from '../i18n'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string

const REASONS = ['tibber_unreachable', 'rate_limited', 'token_rejected', 'internal'] as const

/** The status sentences for the storage section, in display order. */
export function storageLines(s: ApiStorageStatus, t: T, lang: Lang, _now: Date): string[] {
  if (!s.available) return [t('storage.unavailable')]
  const lines: string[] = []
  if (!s.enabled) {
    if (s.months > 0) lines.push(t('storage.offKept', { count: s.months }))
  } else if (s.months > 0 && s.firstMonth && s.lastMonth) {
    lines.push(
      t('storage.saved', {
        first: formatMonthShort(s.firstMonth, lang),
        last: formatMonthShort(s.lastMonth, lang),
        count: s.months,
        size: `${formatNumber(s.bytes / 1e6, lang, 1)} MB`,
      })
    )
  }
  if (s.enabled && s.downloading) {
    lines.push(
      s.downloading.total === null
        ? t('storage.downloadingOpen', { done: s.downloading.done })
        : t('storage.downloading', { done: s.downloading.done, total: s.downloading.total })
    )
  }
  if (s.enabled && s.lastUpdate) {
    lines.push(t('storage.lastUpdate', { when: formatDateTime(new Date(s.lastUpdate), lang) }))
  }
  if (s.enabled && s.lastError) {
    const code = s.lastError.code
    const known = (REASONS as readonly string[]).includes(code) ? code : 'internal'
    lines.push(
      t('storage.failed', {
        at: formatDateTime(new Date(s.lastError.at), lang),
        reason: t(`storage.reason.${known}` as MessageKey),
        retry: formatDateTime(new Date(s.lastError.retryAt), lang),
      })
    )
  }
  if (s.writeError) lines.push(t('storage.writeError'))
  return lines
}

/** A note for answers served from saved data because a live source failed; null otherwise. */
export function savedNote(src: ApiSource | undefined, t: T, lang: Lang): string | null {
  if (!src || src.kind !== 'saved') return null
  const when = formatDateTime(new Date(src.savedAt), lang)
  if (src.reason === 'rate_limited') return t('storage.savedNoteRate', { when })
  return t('storage.savedNote', { when, service: src.reason === 'esett_unreachable' ? 'eSett' : 'Tibber' })
}
