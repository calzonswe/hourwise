import type { Lang, MessageKey } from '../i18n'
import { formatDayShort } from '../i18n/format'
import { weekDays, weekNumber } from '../calc/calendar'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string

/** "Week 49 · 30 Nov – 6 Dec 2026", or "Week 49 so far (30 Nov – 4 Dec)" while the week is running. */
export function weekHeader(week: string, maxDay: string, t: T, lang: Lang): string {
  const days = weekDays(week)
  const n = weekNumber(week)
  if (days[0] <= maxDay && maxDay < days[6]) {
    return t('period.weekSoFar', { week: n, range: `${formatDayShort(days[0], lang)} – ${formatDayShort(maxDay, lang)}` })
  }
  const range = `${formatDayShort(days[0], lang)} – ${formatDayShort(days[6], lang)} ${days[6].slice(0, 4)}`
  return t('period.weekLabel', { week: n, range })
}
