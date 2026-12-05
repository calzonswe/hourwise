import { expect, test } from 'vitest'
import { stockholmDateKey, stockholmHour } from './time'

test('date key uses Stockholm time, not UTC', () => {
  // 23:30 UTC on 2 Oct is 01:30 on 3 Oct in Stockholm (summer time, UTC+2)
  expect(stockholmDateKey(new Date('2026-10-02T23:30:00Z'))).toBe('2026-10-03')
})

test('hour uses Stockholm time on both sides of the DST change', () => {
  expect(stockholmHour(new Date('2026-10-24T22:00:00Z'))).toBe(0) // UTC+2
  expect(stockholmHour(new Date('2026-10-25T23:00:00Z'))).toBe(0) // UTC+1
  expect(stockholmHour(new Date('2026-10-25T00:00:00Z'))).toBe(2)
  expect(stockholmHour(new Date('2026-10-25T01:00:00Z'))).toBe(2) // repeated hour
})
