import type { ChartData } from 'chart.js'
import type { Day } from '../calc/types'
import type { Summary } from '../calc/summary'
import type { Lang, MessageKey } from '../i18n'
import type { MonthRow } from '../calc/year'
import { formatDayLabel, formatKr, formatKwh, formatMonth, formatMonthName, formatPrice } from '../i18n/format'
import type { ChartColors } from './chartColors'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string
type Mixed = ChartData<'bar' | 'line', (number | null)[], string>

/** NaN and Infinity become null so Chart.js draws a gap instead of garbage. */
const finiteOrNull = (v: number | null): number | null => (v !== null && Number.isFinite(v) ? v : null)

const line = (label: string, data: (number | null)[], color: string, yAxisID: string) => ({
  type: 'line' as const,
  label,
  data,
  yAxisID,
  borderColor: color,
  backgroundColor: color,
  borderWidth: 2,
  pointRadius: 0,
  pointHoverRadius: 4,
  tension: 0.25,
  spanGaps: false,
})

export function dailyChartData(days: Day[], c: ChartColors, t: T, lang: Lang): Mixed {
  return {
    labels: days.map((d) => formatDayLabel(d.startTime, lang)),
    datasets: [
      {
        type: 'bar' as const,
        label: t('chart.daily.usage'),
        data: days.map((d) => finiteOrNull(d.consumption)),
        yAxisID: 'kwh',
        backgroundColor: c.usage,
        borderRadius: 4,
        order: 2,
      },
      { ...line(t('chart.daily.yourPrice'), days.map((d) => finiteOrNull(d.actualKwhPrice)), c.line1, 'price'), order: 1 },
      {
        ...line(
          t('chart.daily.monthlyPrice'),
          days.map((d) => (d.consumption > 0 ? finiteOrNull(d.potentialCost / d.consumption) : null)),
          c.line2,
          'price'
        ),
        borderDash: [6, 4],
        order: 1,
      },
    ],
  }
}

export function hourlyChartData(h: Summary['hourly'], c: ChartColors, t: T): Mixed {
  return {
    labels: Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')),
    datasets: [
      {
        type: 'bar' as const,
        label: t('chart.hourly.yours'),
        data: h.consumption.map(finiteOrNull),
        yAxisID: 'share',
        backgroundColor: c.usage,
        borderRadius: 3,
        order: 2,
      },
      { ...line(t('chart.hourly.average'), h.profile.map(finiteOrNull), c.line1, 'share'), order: 1 },
      { ...line(t('chart.hourly.price'), h.meanPrice.map(finiteOrNull), c.line3, 'price'), borderDash: [2, 3], order: 1 },
    ],
  }
}

const average = (values: (number | null)[]): number | null => {
  const ok = values.filter((v): v is number => v !== null)
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null
}

/** Index of the largest finite value, or null when there is none. */
const peakIndex = (values: (number | null)[]): number | null => {
  let best: number | null = null
  values.forEach((v, i) => {
    if (v !== null && Number.isFinite(v) && (best === null || v > (values[best] as number))) best = i
  })
  return best
}

const hh = (i: number) => String(i).padStart(2, '0')

/** One-sentence text alternative for the daily chart (screen readers). */
export function dailySummary(days: Day[], t: T, lang: Lang): string {
  const yours = average(days.map((d) => finiteOrNull(d.actualKwhPrice)))
  const monthly = average(days.map((d) => (d.consumption > 0 ? finiteOrNull(d.potentialCost / d.consumption) : null)))
  if (yours === null || monthly === null) return t('chart.daily.summaryNoPrice', { days: days.length })
  return t('chart.daily.summary', {
    days: days.length,
    yours: formatPrice(yours, lang),
    monthly: formatPrice(monthly, lang),
  })
}

/** One-sentence text alternative for the hourly chart (screen readers). */
export function hourlySummary(h: Summary['hourly'], t: T): string {
  const mine = peakIndex(h.consumption.map(finiteOrNull))
  const avg = peakIndex(h.profile.map(finiteOrNull))
  if (mine === null) return ''
  if (avg === null) return t('chart.hourly.summaryNoProfile', { hour: hh(mine) })
  return t('chart.hourly.summary', { hour: hh(mine), avgHour: hh(avg) })
}

/** Value for aria-describedby: the id when there is summary text, otherwise nothing. */
export const describedBy = (summary: string, id: string): string | undefined => (summary ? id : undefined)

/**
 * Month-by-month chart: usage bars (kWh) and, beside each, one kr bar that grows up from zero:
 * green for what hourly metering saved (a tie counts as saved), red for what it cost extra.
 * The two kr series share one stack, so each month has exactly one kr bar.
 */
export function monthlyChartData(rows: MonthRow[], c: ChartColors, t: T, lang: Lang): Mixed {
  const diffs = rows.map((r) => finiteOrNull(r.difference))
  return {
    labels: rows.map((r) => formatMonthName(r.month, lang)),
    datasets: [
      {
        type: 'bar' as const,
        label: t('chart.monthly.usage'),
        data: rows.map((r) => finiteOrNull(r.kwh)),
        yAxisID: 'kwh',
        backgroundColor: c.usage,
        borderRadius: 4,
        stack: 'kwh',
      },
      {
        type: 'bar' as const,
        label: t('chart.monthly.saved'),
        data: diffs.map((v) => (v !== null && v >= 0 ? v : null)),
        yAxisID: 'kr',
        backgroundColor: c.line3,
        borderRadius: 4,
        stack: 'kr',
      },
      {
        type: 'bar' as const,
        label: t('chart.monthly.paid'),
        data: diffs.map((v) => (v !== null && v < 0 ? -v : null)),
        yAxisID: 'kr',
        backgroundColor: c.bad,
        borderRadius: 4,
        stack: 'kr',
      },
    ],
  }
}

/** Extra tooltip line for months without a figure, or null when the row has one. */
export function monthlyRowNote(r: MonthRow, t: T): string | null {
  if (r.status === 'loading' || r.status === 'not-started') return t('state.loading')
  if (r.status === 'failed') return t('chart.monthly.failed')
  return finiteOrNull(r.difference) === null ? t('chart.monthly.noComparison') : null
}

/** One-sentence text alternative for the monthly chart, or null when no month has a comparison. */
export function monthlySummary(rows: MonthRow[], t: T, lang: Lang): string | null {
  const compared = rows.filter((r) => finiteOrNull(r.difference) !== null)
  if (compared.length === 0) return null
  const best = compared.reduce((a, b) => ((b.difference as number) > (a.difference as number) ? b : a))
  const diff = best.difference as number
  return t(diff >= 0 ? 'chart.monthly.summary' : 'chart.monthly.summaryPaid', {
    month: formatMonthName(best.month, lang),
    amount: formatKr(Math.abs(diff), lang),
    n: compared.filter((r) => (r.difference as number) >= 0).length,
    m: compared.length,
  })
}

/** One plain-language line per month for screen readers. */
export function monthlyRowLines(rows: MonthRow[], t: T, lang: Lang): string[] {
  return rows.map((r) => {
    const month = formatMonth(r.month, lang)
    const note = monthlyRowNote(r, t)
    const kwh = finiteOrNull(r.kwh)
    const diff = finiteOrNull(r.difference)
    if (r.status !== 'ready' || kwh === null) return t('chart.monthly.rowNote', { month, note: note ?? t('chart.monthly.noComparison') })
    if (diff === null) return t('chart.monthly.rowNone', { month, kwh: formatKwh(kwh, lang) })
    return t(diff >= 0 ? 'chart.monthly.rowSaved' : 'chart.monthly.rowPaid', {
      month,
      kwh: formatKwh(kwh, lang),
      amount: formatKr(Math.abs(diff), lang),
    })
  })
}
