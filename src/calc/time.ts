// All calendar logic in Hourwise uses Swedish time, whatever the browser's zone.
const TZ = 'Europe/Stockholm'

const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const hourFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  hour: '2-digit',
  hourCycle: 'h23',
})

/** "YYYY-MM-DD" for the Stockholm calendar day containing `d`. */
export const stockholmDateKey = (d: Date): string => dateFormat.format(d)

/** Hour of day (0–23) in Stockholm for `d`. */
export const stockholmHour = (d: Date): number => Number(hourFormat.format(d))
