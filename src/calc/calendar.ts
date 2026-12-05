// Calendar days and ISO weeks in Swedish time. Days are "YYYY-MM-DD", weeks
// "YYYY-Www" (ISO 8601, which is also the Swedish week numbering).
import { stockholmDateKey, stockholmHour } from './time'

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const WEEK = /^(\d{4})-W(\d{2})$/

function parts(day: string): [number, number, number] {
  const m = DAY.exec(day)
  if (!m) throw new Error(`not a day: ${day}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** The calendar date at UTC midnight: for date arithmetic only, never an instant. */
function utcDate(day: string): Date {
  const [y, m, d] = parts(day)
  return new Date(Date.UTC(y, m - 1, d))
}

const keyOfUtc = (d: Date) => d.toISOString().slice(0, 10)

export const isValidDay = (day: string): boolean => DAY.test(day) && keyOfUtc(utcDate(day)) === day

export function shiftDay(day: string, delta: number): string {
  const d = utcDate(day)
  d.setUTCDate(d.getUTCDate() + delta)
  return keyOfUtc(d)
}

export const todayKey = (now: Date): string => stockholmDateKey(now)
export const yesterdayKey = (now: Date): string => shiftDay(todayKey(now), -1)

/** Monday of ISO week 1: the week that contains 4 January. */
function week1Monday(year: number): Date {
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const dow = (jan4.getUTCDay() + 6) % 7 // Monday = 0
  return new Date(Date.UTC(year, 0, 4 - dow))
}

export function isoWeekOf(day: string): string {
  const d = utcDate(day)
  const dow = (d.getUTCDay() + 6) % 7
  // A week belongs to the year that holds its Thursday.
  const thursday = new Date(d.getTime() + (3 - dow) * DAY_MS)
  const year = thursday.getUTCFullYear()
  const monday = thursday.getTime() - 3 * DAY_MS
  const week = 1 + Math.round((monday - week1Monday(year).getTime()) / (7 * DAY_MS))
  return `${year}-W${String(week).padStart(2, '0')}`
}

export function weekMonday(week: string): string {
  const m = WEEK.exec(week)
  if (!m) throw new Error(`not a week: ${week}`)
  return keyOfUtc(new Date(week1Monday(Number(m[1])).getTime() + (Number(m[2]) - 1) * 7 * DAY_MS))
}

export function isValidWeek(week: string): boolean {
  const m = WEEK.exec(week)
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 53) return false
  return isoWeekOf(weekMonday(week)) === week
}

export function weekDays(week: string): string[] {
  const monday = weekMonday(week)
  return Array.from({ length: 7 }, (_, i) => shiftDay(monday, i))
}

export const shiftWeek = (week: string, delta: number): string => isoWeekOf(shiftDay(weekMonday(week), 7 * delta))
export const currentWeek = (now: Date): string => isoWeekOf(todayKey(now))
export const weekNumber = (week: string): number => Number(week.slice(6))

/** The instant Stockholm's calendar day begins (23- and 25-hour days included). */
export function dayStart(day: string): Date {
  const [y, m, d] = parts(day)
  const utcMidnight = Date.UTC(y, m - 1, d)
  // Stockholm is UTC+1 in winter and UTC+2 in summer; midnight is never skipped.
  for (const offset of [1, 2]) {
    const t = new Date(utcMidnight - offset * HOUR_MS)
    if (stockholmDateKey(t) === day && stockholmHour(t) === 0) return t
  }
  throw new Error(`cannot find Stockholm midnight for ${day}`)
}

export const dayRange = (day: string) => ({ from: dayStart(day), to: dayStart(shiftDay(day, 1)) })

export function weekRange(week: string) {
  const monday = weekMonday(week)
  return { from: dayStart(monday), to: dayStart(shiftDay(monday, 7)) }
}

/** "YYYY-MM" months touched by the days first..last (both included), in order. */
export function monthsInRange(first: string, last: string): string[] {
  const out: string[] = []
  for (let d = first; d <= last; d = shiftDay(d, 1)) {
    const m = d.slice(0, 7)
    if (out[out.length - 1] !== m) out.push(m)
  }
  return out
}
