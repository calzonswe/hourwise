import type { Lang, MessageKey } from '../i18n'
import { formatKr, formatPercent } from '../i18n/format'
import type { Verdict } from '../calc/verdict'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string

/** Headline, detail line and tone for a verdict; null when there is nothing to say. */
export function verdictText(v: Verdict, t: T, lang: Lang): { heading: string; detail: string; tone: string } | null {
  switch (v.kind) {
    case 'empty':
      return null
    case 'saved':
      return {
        heading: t('verdict.saved', { amount: formatKr(v.difference ?? 0, lang) }),
        detail: t('verdict.savedDetail', { percent: formatPercent(v.percent ?? 0, lang) }),
        tone: 'verdict-positive',
      }
    case 'cost-more':
      return {
        heading: t('verdict.costMore', { amount: formatKr(Math.abs(v.difference ?? 0), lang) }),
        detail: t('verdict.costMoreDetail', { percent: formatPercent(Math.abs(v.percent ?? 0), lang) }),
        tone: 'verdict-caution',
      }
    default:
      return { heading: t('verdict.unavailable'), detail: t('verdict.unavailableDetail'), tone: 'verdict-neutral' }
  }
}
