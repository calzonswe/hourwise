import { expect, test } from 'vitest'
import {
  currentWeek, dayRange, dayStart, isoWeekOf, isValidDay, isValidWeek, monthsInRange, shiftDay,
  shiftWeek, todayKey, weekDays, weekMonday, weekNumber, weekRange, yesterdayKey,
} from './calendar'

const HOUR = 3_600_000

test('ISO week numbers, also across year ends', () => {
  expect(isoWeekOf('2026-12-04')).toBe('2026-W49')
  expect(isoWeekOf('2026-12-28')).toBe('2026-W53')
  expect(isoWeekOf('2027-01-03')).toBe('2026-W53')
  expect(isoWeekOf('2027-01-04')).toBe('2027-W01')
  expect(isoWeekOf('2024-12-30')).toBe('2025-W01') // week 1 starting in December
  expect(isoWeekOf('2021-01-03')).toBe('2020-W53')
})

test('Monday and days of a week', () => {
  expect(weekMonday('2026-W49')).toBe('2026-11-30')
  expect(weekMonday('2026-W53')).toBe('2026-12-28')
  expect(weekMonday('2025-W01')).toBe('2024-12-30')
  expect(weekDays('2026-W49')).toEqual([
    '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06',
  ])
  expect(weekNumber('2026-W09')).toBe(9)
})

test('validation', () => {
  expect(isValidDay('2028-02-29')).toBe(true)
  expect(isValidDay('2026-02-29')).toBe(false)
  expect(isValidDay('2026-13-01')).toBe(false)
  expect(isValidDay('2026-1-01')).toBe(false)
  expect(isValidWeek('2026-W53')).toBe(true)
  expect(isValidWeek('2027-W53')).toBe(false) // 2027 has 52 weeks
  expect(isValidWeek('2026-W00')).toBe(false)
  expect(isValidWeek('2026-W5')).toBe(false)
})

test('stepping days and weeks', () => {
  expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01')
  expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
  expect(shiftWeek('2026-W53', 1)).toBe('2027-W01')
  expect(shiftWeek('2027-W01', -1)).toBe('2026-W53')
})

test('Stockholm day boundaries, including clock changes', () => {
  expect(dayStart('2026-12-04').toISOString()).toBe('2026-12-03T23:00:00.000Z')
  expect(dayStart('2026-07-01').toISOString()).toBe('2026-06-30T22:00:00.000Z')
  const spring = dayRange('2026-03-29')
  expect(spring.to.getTime() - spring.from.getTime()).toBe(23 * HOUR)
  const autumn = dayRange('2026-10-25')
  expect(autumn.to.getTime() - autumn.from.getTime()).toBe(25 * HOUR)
  const w = weekRange('2026-W49')
  expect(w.from.toISOString()).toBe('2026-11-29T23:00:00.000Z')
  expect(w.to.toISOString()).toBe('2026-12-06T23:00:00.000Z')
})

test('today, yesterday and current week follow Stockholm midnight', () => {
  const justAfter = new Date('2026-12-04T23:30:00Z') // 00:30 on 5 Dec in Stockholm
  const justBefore = new Date('2026-12-04T22:30:00Z') // 23:30 on 4 Dec
  expect(todayKey(justAfter)).toBe('2026-12-05')
  expect(yesterdayKey(justAfter)).toBe('2026-12-04')
  expect(yesterdayKey(justBefore)).toBe('2026-12-03')
  expect(currentWeek(new Date('2026-12-06T22:59:00Z'))).toBe('2026-W49') // Sunday 23:59
  expect(currentWeek(new Date('2026-12-06T23:00:00Z'))).toBe('2026-W50') // Monday 00:00
})

test('months touched by a range of days', () => {
  expect(monthsInRange('2026-11-30', '2026-12-06')).toEqual(['2026-11', '2026-12'])
  expect(monthsInRange('2026-12-28', '2027-01-03')).toEqual(['2026-12', '2027-01'])
  expect(monthsInRange('2026-12-01', '2026-12-07')).toEqual(['2026-12'])
})
