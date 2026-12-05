import { expect, test } from 'vitest'
import { translate } from '../i18n'
import { weekHeader } from './periodLabels'

const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('en', k, v)

test('a finished week names its dates and year', () => {
  expect(weekHeader('2026-W48', '2026-12-04', t, 'en')).toBe('Week 48 · 23 Nov – 29 Nov 2026')
})

test('the current week reads "so far" up to yesterday', () => {
  expect(weekHeader('2026-W49', '2026-12-04', t, 'en')).toBe('Week 49 so far (30 Nov – 4 Dec)')
})

test('a week without a finished day yet is named plainly', () => {
  expect(weekHeader('2026-W50', '2026-12-06', t, 'en')).toBe('Week 50 · 7 Dec – 13 Dec 2026')
})
