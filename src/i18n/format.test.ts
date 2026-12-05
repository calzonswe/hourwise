import { expect, test } from 'vitest'
import { formatKr, formatKwh, formatMonth, formatPercent, formatPrice, formatSoFar } from './format'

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
