import type { ChartData } from 'chart.js'
import type { Day } from '../calc/types'
import type { Summary } from '../calc/summary'
import type { Lang, MessageKey } from '../i18n'
import { formatDayLabel } from '../i18n/format'
import type { ChartColors } from './chartColors'

type T = (key: MessageKey) => string
type Mixed = ChartData<'bar' | 'line', (number | null)[], string>

/** NaN and Infinity become null so Chart.js draws a gap instead of garbage. */
const finiteOrNull = (v: number): number | null => (Number.isFinite(v) ? v : null)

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
  spanGaps: true,
})

export function dailyChartData(days: Day[], c: ChartColors, t: T, lang: Lang): Mixed {
  return {
    labels: days.map((d) => formatDayLabel(d.startTime, lang)),
    datasets: [
      {
        type: 'bar' as const,
        label: t('chart.daily.usage'),
        data: days.map((d) => d.consumption),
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
        data: h.consumption,
        yAxisID: 'share',
        backgroundColor: c.usage,
        borderRadius: 3,
        order: 2,
      },
      { ...line(t('chart.hourly.average'), h.profile, c.line1, 'share'), order: 1 },
      { ...line(t('chart.hourly.price'), h.meanPrice, c.line3, 'price'), order: 1 },
    ],
  }
}
