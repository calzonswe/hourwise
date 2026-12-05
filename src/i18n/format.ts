import type { Lang } from './index'

const locale = (lang: Lang) => (lang === 'sv' ? 'sv-SE' : 'en-GB')

export const formatNumber = (v: number, lang: Lang, digits: number): string =>
  new Intl.NumberFormat(locale(lang), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(v)

export const formatKr = (v: number, lang: Lang) => `${formatNumber(v, lang, 0)} kr`
export const formatKwh = (v: number, lang: Lang) => `${formatNumber(v, lang, 0)} kWh`
export const formatPrice = (v: number, lang: Lang) => `${formatNumber(v, lang, 2)} kr/kWh`

/** v is already a percentage (8.4 means 8.4 %). */
export const formatPercent = (v: number, lang: Lang) =>
  new Intl.NumberFormat(locale(lang), { style: 'percent', maximumFractionDigits: 0 }).format(v / 100)

const monthDate = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1))
}

export const formatMonth = (ym: string, lang: Lang) =>
  new Intl.DateTimeFormat(locale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    monthDate(ym)
  )

/** "Aug 2021" (en) / "aug. 2021" (sv). */
export const formatMonthShort = (ym: string, lang: Lang) =>
  new Intl.DateTimeFormat(locale(lang), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    monthDate(ym)
  )

/** "Aug" (en) / "aug." (sv): the short month name only, for chart axes. */
export const formatMonthName = (ym: string, lang: Lang) =>
  new Intl.DateTimeFormat(locale(lang), { month: 'short', timeZone: 'UTC' }).format(monthDate(ym))

/** "1–4 Dec" for the first `days` days of month `ym`. */
export function formatSoFar(ym: string, days: number, lang: Lang): string {
  const month = new Intl.DateTimeFormat(locale(lang), { month: 'short', timeZone: 'UTC' }).format(
    monthDate(ym)
  )
  return days <= 1 ? `1 ${month}` : `1–${days} ${month}`
}

/** Short day label for chart axes, in Stockholm time. */
export const formatDayLabel = (d: Date, lang: Lang) =>
  new Intl.DateTimeFormat(locale(lang), {
    day: 'numeric',
    month: 'short',
    timeZone: 'Europe/Stockholm',
  }).format(d)

/** "30 Nov, 00:00" in Stockholm time. */
export const formatDateTime = (d: Date, lang: Lang) =>
  new Intl.DateTimeFormat(locale(lang), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Stockholm',
  }).format(d)

/** "March" (en) / "mars" (sv): the full month name only. */
export const formatMonthLong = (ym: string, lang: Lang) =>
  new Intl.DateTimeFormat(locale(lang), { month: 'long', timeZone: 'UTC' }).format(monthDate(ym))

/**
 * Sorted "YYYY-MM" months as short names: contiguous runs as a range, gaps
 * as a list ("Jan–Mar, May"). The year is added only when the months span years.
 */
export function formatMonthRuns(months: string[], lang: Lang): string {
  if (months.length === 0) return ''
  const sameYear = months.every((m) => m.slice(0, 4) === months[0].slice(0, 4))
  const name = (m: string) => (sameYear ? formatMonthName(m, lang) : formatMonthShort(m, lang))
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7))
  const runs: [string, string][] = []
  for (const m of months) {
    const last = runs[runs.length - 1]
    if (last && index(m) === index(last[1]) + 1) last[1] = m
    else runs.push([m, m])
  }
  return runs.map(([a, b]) => (a === b ? name(a) : `${name(a)}–${name(b)}`)).join(', ')
}

/** Full month names joined with ", " in the current language ("March, May"). */
export const formatMonthList = (months: string[], lang: Lang) =>
  new Intl.ListFormat(locale(lang), { style: 'short', type: 'unit' }).format(months.map((m) => formatMonthLong(m, lang)))

/** Kronor with one decimal under 10 kr (Day and Week, where amounts are small), else whole kronor. */
export function formatKrSmall(v: number, lang: Lang): string {
  return Math.abs(Math.round(v * 10) / 10) < 10 ? `${formatNumber(v, lang, 1)} kr` : formatKr(v, lang)
}

const noonUtc = (day: string) => {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12))
}

/** "Friday 4 December 2026" / "fredag 4 december 2026", the same order in both languages. */
export function formatDayLong(day: string, lang: Lang): string {
  const parts = new Intl.DateTimeFormat(locale(lang), {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).formatToParts(noonUtc(day))
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}`
}

/** "30 Nov" / "30 nov.". */
export const formatDayShort = (day: string, lang: Lang) => formatDayLabel(noonUtc(day), lang)
