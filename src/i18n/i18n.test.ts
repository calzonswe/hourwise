import { expect, test } from 'vitest'
import { en } from './en'
import { sv } from './sv'
import { detectLanguage, translate } from './index'

test('English and Swedish have exactly the same keys', () => {
  expect(Object.keys(sv).sort()).toEqual(Object.keys(en).sort())
})

test('no translation is empty', () => {
  for (const [key, value] of [...Object.entries(en), ...Object.entries(sv)]) {
    expect(value.trim(), key).not.toBe('')
  }
})

test('placeholders match between languages', () => {
  const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    expect(vars(sv[key]), key).toEqual(vars(en[key]))
  }
})

test('translate fills placeholders', () => {
  expect(translate('en', 'verdict.saved', { amount: '214 kr' })).toBe('You saved 214 kr')
  expect(translate('sv', 'verdict.saved', { amount: '214 kr' })).toBe('Du sparade 214 kr')
})

test('language detection: stored choice wins, then browser, then English', () => {
  expect(detectLanguage('sv', ['en-US'])).toBe('sv')
  expect(detectLanguage(null, ['sv-SE', 'en'])).toBe('sv')
  expect(detectLanguage(null, ['de-DE'])).toBe('en')
  expect(detectLanguage('xx', ['en'])).toBe('en')
})

test('reviewed Swedish wording', () => {
  expect(sv['error.rateLimited']).toBe('Tibber är överbelastat just nu. Försök igen om en minut.')
  expect(sv['setup.rejected']).toBe('Din Tibber-token nekades. Den kan ha gått ut eller återkallats.')
  expect(sv['chart.daily.monthlyPrice']).toBe('Pris med månadsmedelpris (kr/kWh)')
  expect(sv['nav.more']).toBe('Fler alternativ')
})
