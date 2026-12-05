import { expect, test } from 'vitest'
import { dailyChartData, dailySummary, describedBy, hourlyChartData, hourlySummary, monthlyChartData, monthlyRowLines, monthlyRowNote, monthlySummary } from './chartData'
import type { MonthRow } from '../calc/year'
import { translate } from '../i18n'
import type { Day } from '../calc/types'

const colors = { usage: 'u', line1: 'a', line2: 'b', line3: 'c', bad: 'r', grid: 'g', text: 't' }
const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('en', k, v)

const day: Day = {
  startTime: new Date('2026-11-02T23:00:00Z'),
  endTime: new Date('2026-11-03T22:00:00Z'),
  consumption: 20,
  totalCost: 24,
  actualKwhPrice: 1.2,
  potentialCost: 30,
  pricePeak: 2,
  priceTrough: 0.5,
}

test('daily: usage bars plus your price and monthly-contract price lines', () => {
  const d = dailyChartData([day], colors, t, 'en')
  expect(d.labels).toEqual(['3 Nov'])
  expect(d.datasets.map((s) => s.label)).toEqual([
    'Usage (kWh)',
    'Your price (kr/kWh)',
    'Monthly contract price (kr/kWh)',
  ])
  expect(d.datasets[0].data).toEqual([20])
  expect(d.datasets[1].data).toEqual([1.2])
  expect(d.datasets[2].data).toEqual([1.5])
})

test('daily: NaN prices become gaps (null)', () => {
  const empty: Day = { ...day, consumption: 0, actualKwhPrice: NaN, potentialCost: NaN }
  const d = dailyChartData([empty], colors, t, 'en')
  expect(d.datasets[1].data).toEqual([null])
  expect(d.datasets[2].data).toEqual([null])
})

test('hourly: 24 labels, bars, profile line and mean price line', () => {
  const zeros = Array.from({ length: 24 }, () => 0)
  const d = hourlyChartData({ consumption: zeros, profile: zeros, meanPrice: zeros.map(() => null) }, colors, t)
  expect(d.labels).toHaveLength(24)
  expect(d.labels?.[0]).toBe('00')
  expect(d.datasets).toHaveLength(3)
})

test('daily: NaN usage becomes a gap and lines do not span gaps', () => {
  const bad: Day = { ...day, consumption: NaN }
  const d = dailyChartData([bad], colors, t, 'en')
  expect(d.datasets[0].data).toEqual([null])
  expect(d.datasets[2].data).toEqual([null])
  for (const s of d.datasets.slice(1)) expect((s as { spanGaps?: boolean }).spanGaps).toBe(false)
})

test('hourly: NaN shares and prices become null; price line is dashed', () => {
  const nan = Array.from({ length: 24 }, () => NaN)
  const d = hourlyChartData({ consumption: nan, profile: nan, meanPrice: nan }, colors, t)
  for (const s of d.datasets) expect(s.data.every((v) => v === null)).toBe(true)
  expect((d.datasets[2] as { borderDash?: number[] }).borderDash).toEqual([2, 3])
  for (const s of d.datasets.slice(1)) expect((s as { spanGaps?: boolean }).spanGaps).toBe(false)
})

test('dailySummary: averages over finite days, omits prices when none', () => {
  expect(dailySummary([day, day], t, 'en')).toBe(
    'Days shown: 2. Your average price 1.20 kr/kWh, monthly contract average 1.50 kr/kWh.'
  )
  const empty: Day = { ...day, consumption: 0, actualKwhPrice: NaN, potentialCost: NaN }
  expect(dailySummary([empty], t, 'en')).toBe('Days shown: 1.')
})

test('hourlySummary: peak hours, skips household part when no profile', () => {
  const c = Array.from({ length: 24 }, (_, i) => (i === 18 ? 9 : 1))
  const p = Array.from({ length: 24 }, (_, i) => (i === 7 ? 9 : 1))
  const nulls = Array.from({ length: 24 }, () => null)
  expect(hourlySummary({ consumption: c, profile: p, meanPrice: nulls }, t)).toBe(
    'You use the most electricity around 18:00; the average household peaks around 07:00.'
  )
  expect(hourlySummary({ consumption: c, profile: nulls as unknown as number[], meanPrice: nulls }, t)).toBe(
    'You use the most electricity around 18:00.'
  )
})

test('describedBy: only links a description when there is text', () => {
  expect(describedBy('', 'x')).toBeUndefined()
  expect(describedBy('Some text', 'x')).toBe('x')
})

const rows: MonthRow[] = [
  { month: '2026-01', status: 'ready', kwh: 500, cost: 900, difference: 120 },
  { month: '2026-02', status: 'ready', kwh: 400, cost: 800, difference: -30 },
  { month: '2026-03', status: 'ready', kwh: 300, cost: 500, difference: null },
  { month: '2026-04', status: 'failed', kwh: null, cost: null, difference: null },
]

test('monthly: usage bars, then green saved and red paid-extra bars sharing one slot, all growing up from zero', () => {
  const d = monthlyChartData(rows, colors, t, 'en')
  expect(d.labels).toEqual(['Jan', 'Feb', 'Mar', 'Apr'])
  expect(d.datasets.map((s) => s.label)).toEqual(['Usage (kWh)', 'Saved (kr)', 'Paid extra (kr)'])
  expect(d.datasets[0].data).toEqual([500, 400, 300, null])
  // Saved holds the months that saved; paid extra holds the amount (positive) for months that cost more.
  expect(d.datasets[1].data).toEqual([120, null, null, null])
  expect(d.datasets[2].data).toEqual([null, 30, null, null])
  const ds = d.datasets as unknown as { yAxisID: string; stack: string; backgroundColor: string }[]
  expect(ds.map((s) => s.yAxisID)).toEqual(['kwh', 'kr', 'kr'])
  expect(ds.map((s) => s.backgroundColor)).toEqual(['u', 'c', 'r'])
  // Saved and paid extra share one stack so each month shows one kr bar, beside the usage bar.
  expect(ds[1].stack).toBe(ds[2].stack)
  expect(ds[0].stack).not.toBe(ds[1].stack)
})

test('monthly: Swedish legend for paid extra', () => {
  const tsv = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('sv', k, v)
  expect(monthlyChartData(rows, colors, tsv, 'sv').datasets[2].label).toBe('Betalt extra (kr)')
})

test('monthly: Swedish month labels', () => {
  expect(monthlyChartData(rows, colors, t, 'sv').labels?.[0]).toBe('jan.')
})

test('monthly summary: best month and count, English and Swedish', () => {
  expect(monthlySummary(rows, t, 'en')).toBe('Best month: Jan, saved 120 kr. 1 of 2 months saved money.')
  const tsv = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('sv', k, v)
  expect(monthlySummary(rows, tsv, 'sv')).toBe('Bästa månad: jan., sparade 120 kr. 1 av 2 månader sparade pengar.')
})

test('monthly summary: null when no row has a difference', () => {
  expect(monthlySummary(rows.slice(2), t, 'en')).toBeNull()
  expect(monthlySummary([], t, 'en')).toBeNull()
})

test('monthly tooltip text per status', () => {
  expect(monthlyRowNote(rows[0], t)).toBeNull()
  expect(monthlyRowNote(rows[2], t)).toBe('no comparison')
  expect(monthlyRowNote(rows[3], t)).toBe("couldn't load")
  expect(monthlyRowNote({ ...rows[3], status: 'loading' }, t)).toBe('Loading your data…')
  expect(monthlyRowNote({ ...rows[3], status: 'not-started' }, t)).toBe('Loading your data…')
})

test('monthly: a tie (difference 0) counts as saved', () => {
  const tie: MonthRow[] = [{ month: '2026-05', status: 'ready', kwh: 10, cost: 1, difference: 0 }]
  const d = monthlyChartData(tie, colors, t, 'en')
  expect(d.datasets[1].data).toEqual([0])
  expect(d.datasets[2].data).toEqual([null])
  expect(monthlySummary(tie, t, 'en')).toBe('Best month: May, saved 0 kr. 1 of 1 months saved money.')
})

test('monthly row lines for screen readers, English and Swedish', () => {
  const all = [...rows, { month: '2026-05', status: 'loading', kwh: null, cost: null, difference: null } as MonthRow]
  expect(monthlyRowLines(all, t, 'en')).toEqual([
    'January 2026: 500 kWh, saved 120 kr',
    'February 2026: 400 kWh, paid 30 kr extra',
    'March 2026: 300 kWh, no comparison',
    "April 2026: couldn't load",
    'May 2026: Loading your data…',
  ])
  const tsv = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('sv', k, v)
  const sv = monthlyRowLines(rows, tsv, 'sv')
  expect(sv[0]).toMatch(/^januari 2026: 500 kWh, sparade 120 kr$/)
  expect(sv[1]).toMatch(/betalade 30 kr extra$/)
  expect(sv[2]).toMatch(/ingen jämförelse$/)
  expect(sv[3]).toMatch(/gick inte att hämta$/)
})

test('monthly summary: when every month cost extra, says paid extra with a positive amount', () => {
  const bad: MonthRow[] = [
    { month: '2026-02', status: 'ready', kwh: 10, cost: 1, difference: -80 },
    { month: '2026-03', status: 'ready', kwh: 10, cost: 1, difference: -30 },
  ]
  expect(monthlySummary(bad, t, 'en')).toBe('Best month: Mar, paid 30 kr extra. 0 of 2 months saved money.')
  const tsv = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('sv', k, v)
  expect(monthlySummary(bad, tsv, 'sv')).toBe('Bästa månad: mars, betalade 30 kr extra. 0 av 2 månader sparade pengar.')
})
