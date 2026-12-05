import { expect, test } from 'vitest'
import { formatDayLong, formatDayShort, formatKr, formatKrSmall, formatKwh, formatMonth, formatMonthList, formatMonthRuns, formatPercent, formatPrice, formatSoFar } from './format'

// Intl uses no-break (U+00A0) and narrow no-break (U+202F) spaces; compare with plain spaces.
const nbsp = (s: string) => s.replace(/[  ]/g, ' ')

test('kronor, kWh and prices', () => {
  expect(nbsp(formatKr(214.4, 'en'))).toBe('214 kr')
  expect(nbsp(formatKr(1214.4, 'sv'))).toBe('1 214 kr')
  expect(nbsp(formatKwh(612.3, 'en'))).toBe('612 kWh')
  expect(nbsp(formatPrice(1.1234, 'en'))).toBe('1.12 kr/kWh')
  expect(nbsp(formatPrice(1.1234, 'sv'))).toBe('1,12 kr/kWh')
})

test('percent takes a value already in percent', () => {
  expect(nbsp(formatPercent(8.4, 'en'))).toBe('8%')
  expect(nbsp(formatPercent(8.4, 'sv'))).toBe('8 %')
})

test('month names', () => {
  expect(formatMonth('2026-11', 'en')).toBe('November 2026')
  expect(formatMonth('2026-11', 'sv')).toBe('november 2026')
})

test('so-far range', () => {
  expect(nbsp(formatSoFar('2026-12', 4, 'en'))).toBe('1–4 Dec')
  expect(nbsp(formatSoFar('2026-12', 1, 'en'))).toBe('1 Dec')
})

test('month runs: contiguous months as a range, gaps as a list', () => {
  expect(formatMonthRuns(['2024-11', '2024-12'], 'en')).toBe('Nov–Dec')
  expect(formatMonthRuns(['2024-01', '2024-03'], 'en')).toBe('Jan, Mar')
  expect(formatMonthRuns(['2024-01', '2024-02', '2024-03', '2024-05'], 'en')).toBe('Jan–Mar, May')
  expect(formatMonthRuns(['2024-06'], 'en')).toBe('Jun')
  expect(formatMonthRuns(['2024-11', '2024-12'], 'sv')).toBe('nov.–dec.')
})

test('month runs keep the year when the months span years', () => {
  expect(nbsp(formatMonthRuns(['2023-12', '2024-01'], 'en'))).toBe('Dec 2023–Jan 2024')
})

test('month list in words, in the current language', () => {
  expect(formatMonthList(['2024-03'], 'en')).toBe('March')
  expect(formatMonthList(['2024-03', '2024-05'], 'en')).toBe('March, May')
  expect(formatMonthList(['2024-03', '2024-05', '2024-07'], 'en')).toBe('March, May, July')
  expect(formatMonthList(['2024-03', '2024-05'], 'sv')).toBe('mars, maj')
})

test('small kronor amounts get one decimal', () => {
  expect(nbsp(formatKrSmall(3.24, 'en'))).toBe('3.2 kr')
  expect(nbsp(formatKrSmall(3.24, 'sv'))).toBe('3,2 kr')
  expect(nbsp(formatKrSmall(9.96, 'en'))).toBe('10 kr')
  expect(nbsp(formatKrSmall(12.4, 'en'))).toBe('12 kr')
})

test('long and short day names', () => {
  expect(formatDayLong('2026-12-04', 'en')).toBe('Friday 4 December 2026')
  expect(formatDayLong('2026-12-04', 'sv')).toBe('fredag 4 december 2026')
  expect(formatDayShort('2026-11-30', 'en')).toBe('30 Nov')
  expect(formatDayShort('2026-11-30', 'sv')).toBe('30 nov.')
})
