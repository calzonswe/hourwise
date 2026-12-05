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
