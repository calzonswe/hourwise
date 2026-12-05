import type { ChartData } from 'chart.js'
import type { ApiPeriod, ApiPrice } from '../api/types'
import type { Lang, MessageKey } from '../i18n'
import { formatPrice } from '../i18n/format'
import { stockholmHour } from '../calc/time'
import type { ChartColors } from './chartColors'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string
type Mixed = ChartData<'bar' | 'line', (number | null)[], string>

const hh = (iso: string) => String(stockholmHour(new Date(iso))).padStart(2, '0')
const hhmm = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))

/** The day's hourly slots: every hour with a price or with usage, in time order. */
function hourSlots(day: ApiPeriod): number[] {
  return [...new Set([...day.prices, ...day.consumption].map((x) => Date.parse(x.start)))].sort((a, b) => a - b)
}

/** The 15-minute prices, but only a complete day of them (4 per hourly slot); a partial answer would stretch across the day. */
function completeQuarters(day: ApiPeriod, prices15: ApiPrice[] | null): ApiPrice[] | null {
  return prices15 && prices15.length > 0 && prices15.length === hourSlots(day).length * 4 ? prices15 : null
}

export function dayChartData(day: ApiPeriod, prices15: ApiPrice[] | null, c: ChartColors, t: T) {
  const slots = hourSlots(day)
  const kwh = new Map(day.consumption.map((x) => [Date.parse(x.start), x.kwh]))
  const profile = new Map(day.profile.map((x) => [Date.parse(x.start), x.value]))
  const hourly = new Map(day.prices.map((x) => [Date.parse(x.start), x.total]))

  const usage = slots.map((s) => kwh.get(s) ?? null)
  const total = usage.reduce<number>((a, v) => a + (v ?? 0), 0)
  const profileSum = slots.reduce((a, s) => a + (profile.get(s) ?? 0), 0)

  const datasets: Mixed['datasets'] = [
    { type: 'bar', label: t('chart.day.usage'), data: usage, xAxisID: 'x', yAxisID: 'kwh', backgroundColor: c.usage, borderRadius: 4, order: 3 },
  ]
  if (profileSum > 0 && total > 0) {
    datasets.push({
      type: 'line', label: t('chart.day.typical'), data: slots.map((s) => (total * (profile.get(s) ?? 0)) / profileSum),
      xAxisID: 'x', yAxisID: 'kwh', borderColor: c.line3, backgroundColor: c.line3, borderDash: [4, 4],
      borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.25, order: 2,
    })
  }
  const complete = completeQuarters(day, prices15)
  const quarter = complete ? [...complete].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)) : null
  datasets.push({
    type: 'line',
    label: quarter ? t('chart.day.price15') : t('chart.day.priceHourly'),
    data: quarter ? quarter.map((p) => p.total) : slots.map((s) => hourly.get(s) ?? null),
    xAxisID: quarter ? 'x15' : 'x',
    yAxisID: 'price',
    stepped: 'middle',
    borderColor: c.line1, backgroundColor: c.line1, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, order: 1,
  })

  return {
    labels: slots.map((s) => hh(new Date(s).toISOString())),
    labels15: quarter ? quarter.map((p) => hhmm(p.start)) : null,
    data: { labels: slots.map((s) => hh(new Date(s).toISOString())), datasets } as Mixed,
  }
}

/** One sentence for screen readers: the peak hour and the price range. */
export function daySummary(day: ApiPeriod, prices15: ApiPrice[] | null, t: T, lang: Lang): string | null {
  const used = day.consumption.filter((x) => x.kwh !== null)
  if (used.length === 0) return null
  const peak = used.reduce((a, b) => ((b.kwh ?? 0) > (a.kwh ?? 0) ? b : a))
  const prices = (completeQuarters(day, prices15) ?? day.prices).map((p) => p.total)
  if (prices.length === 0) return null
  return t('chart.day.summary', {
    hour: hh(peak.start),
    min: formatPrice(Math.min(...prices), lang),
    max: formatPrice(Math.max(...prices), lang),
  })
}
