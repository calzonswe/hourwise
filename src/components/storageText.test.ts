import { expect, test } from 'vitest'
import { translate } from '../i18n'
import { savedNote, storageLines } from './storageText'
import type { ApiStorageStatus } from '../api/types'

const t = (lang: 'en' | 'sv') => (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(lang, k, v)
const nb = (s: string) => s.replace(/[  ]/g, ' ')
const base: ApiStorageStatus = {
  available: true, enabled: true, passwordRequired: false, months: 65, firstMonth: '2021-08', lastMonth: '2026-12',
  bytes: 6_100_000, downloading: null, lastUpdate: '2026-12-05T05:12:00Z', lastError: null,
}

test('saved and last update', () => {
  expect(storageLines(base, t('en'), 'en', new Date()).map(nb)).toEqual([
    'Saved: Aug 2021 – Dec 2026 (65 months, 6.1 MB)',
    'Last update: 5 Dec, 06:12',
  ])
})

test('downloading with and without a known total, and a failure', () => {
  const s = { ...base, downloading: { done: 23, total: null }, lastError: { at: '2026-12-05T05:12:00Z', code: 'tibber_unreachable', retryAt: '2026-12-05T06:12:00Z' } }
  const lines = storageLines(s, t('en'), 'en', new Date()).map(nb)
  expect(lines).toContain('Downloading history: 23 months so far…')
  expect(lines).toContain("Last attempt failed at 5 Dec, 06:12: Tibber couldn't be reached. Trying again at 5 Dec, 07:12.")
  const known = storageLines({ ...base, downloading: { done: 23, total: 65 } }, t('sv'), 'sv', new Date()).map(nb)
  expect(known).toContain('Hämtar historik: 23 av 65 månader…')
})

test('off with files kept, write error, unavailable', () => {
  expect(storageLines({ ...base, enabled: false }, t('en'), 'en', new Date()).map(nb)).toContain('Storage is off. 65 saved months are kept.')
  expect(storageLines({ ...base, writeError: 'write_failed' }, t('en'), 'en', new Date()).join(' ')).toContain('Saving is not possible')
  expect(storageLines({ ...base, available: false }, t('en'), 'en', new Date())).toEqual([
    'Storage is not available: the data folder could not be opened. See the server log.',
  ])
})

test('saved-data note only for fallbacks', () => {
  expect(savedNote({ kind: 'live' }, t('en'), 'en')).toBeNull()
  expect(savedNote({ kind: 'saved-settled' }, t('en'), 'en')).toBeNull()
  expect(nb(savedNote({ kind: 'saved', savedAt: '2026-12-02T13:05:00Z', reason: 'tibber_unreachable' }, t('en'), 'en')!)).toBe(
    "Saved data from 2 Dec, 14:05 – Tibber couldn't be reached."
  )
  expect(nb(savedNote({ kind: 'saved', savedAt: '2026-12-02T13:05:00Z', reason: 'esett_unreachable' }, t('sv'), 'sv')!)).toBe(
    'Sparad data från 2 dec. 14:05 – eSett gick inte att nå.'
  )
})

test('full enabled case keeps the spec order', () => {
  const s: ApiStorageStatus = {
    ...base,
    downloading: { done: 23, total: 65 },
    lastError: { at: '2026-12-05T05:12:00Z', code: 'rate_limited', retryAt: '2026-12-05T06:12:00Z' },
    writeError: 'write_failed',
  }
  expect(storageLines(s, t('en'), 'en', new Date()).map(nb)).toEqual([
    'Saved: Aug 2021 – Dec 2026 (65 months, 6.1 MB)',
    'Downloading history: 23 of 65 months…',
    'Last update: 5 Dec, 06:12',
    'Last attempt failed at 5 Dec, 06:12: Tibber asked us to slow down. Trying again at 5 Dec, 07:12.',
    'Saving is not possible: the server cannot write its data folder. The app still works, without saving.',
  ])
})

test('off with a write error puts the kept-months line last', () => {
  expect(storageLines({ ...base, enabled: false, writeError: 'write_failed' }, t('en'), 'en', new Date()).map(nb)).toEqual([
    'Saving is not possible: the server cannot write its data folder. The app still works, without saving.',
    'Storage is off. 65 saved months are kept.',
  ])
})
