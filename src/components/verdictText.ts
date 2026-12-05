import type { Lang, MessageKey } from '../i18n'
import { formatKr, formatKrSmall, formatMonth, formatPercent } from '../i18n/format'
import type { Verdict } from '../calc/verdict'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string

/**
 * Headline, detail line and tone for a verdict; null when there is nothing to say.
 * With `year`, the headings name the year; `firstProfileMonth` ("YYYY-MM" or null)
 * is then used to explain a year without any comparison.
 */
export function verdictText(
  v: Verdict,
  t: T,
  lang: Lang,
  year?: string,
  firstProfileMonth: string | null = null,
  range = false
): { heading: string; detail: string; tone: string } | null {
  const kr = range ? formatKrSmall : formatKr
  switch (v.kind) {
    case 'empty':
      return null
    case 'saved': {
      const amount = kr(v.difference ?? 0, lang)
      return {
        heading: year ? t('verdict.year.saved', { year, amount }) : t('verdict.saved', { amount }),
        detail: t('verdict.savedDetail', { percent: formatPercent(v.percent ?? 0, lang) }),
        tone: 'verdict-positive',
      }
    }
    case 'cost-more': {
      const amount = kr(Math.abs(v.difference ?? 0), lang)
      return {
        heading: year ? t('verdict.year.costMore', { year, amount }) : t('verdict.costMore', { amount }),
        detail: t('verdict.costMoreDetail', { percent: formatPercent(Math.abs(v.percent ?? 0), lang) }),
        tone: 'verdict-caution',
      }
    }
    default:
      if (year) {
        return {
          heading: firstProfileMonth
            ? t('verdict.year.noComparison', { year, month: formatMonth(firstProfileMonth, lang) })
            : t('verdict.year.noComparisonNone', { year }),
          detail: '',
          tone: 'verdict-neutral',
        }
      }
      return { heading: t('verdict.unavailable'), detail: range ? t('verdict.waitingArea') : t('verdict.unavailableDetail'), tone: 'verdict-neutral' }
  }
}
