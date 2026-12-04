// Deterministic synthetic data for October 2026 in Europe/Stockholm.
// 745 hours, because daylight saving time ends on 2026-10-25.
// Includes: null consumption values, a six-hour meter gap, and a final day
// where the area profile is zero (DSO data not yet published).
// This file must stay free of imports so old and new code can both use it.

const FROM = Date.parse('2026-09-30T22:00:00.000Z')
const HOUR = 3_600_000
const HOURS = 745

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits

export function octoberFixture() {
  const consumption: { from: string; to: string; unitCost: number | null; consumption: number | null }[] = []
  const price: { startsAt: string; total: number }[] = []
  const profile: { time: string; value: number }[] = []

  for (let i = 0; i < HOURS; i++) {
    const t = new Date(FROM + i * HOUR)
    const iso = t.toISOString()
    const h = t.getUTCHours()
    const total = round(0.6 + 0.5 * Math.sin(((h - 6) / 24) * 2 * Math.PI) + (i % 24) / 100, 4)
    const kwh =
      i % 97 === 5 ? null : round(0.4 + 0.3 * Math.sin(i / 3) + (h >= 15 && h <= 19 ? 0.8 : 0), 3)

    consumption.push({
      from: iso,
      to: new Date(FROM + (i + 1) * HOUR).toISOString(),
      consumption: kwh,
      unitCost: kwh === null ? null : round(kwh * total, 4),
    })
    price.push({ startsAt: iso, total })
    profile.push({
      time: iso,
      value: i >= 720 ? 0 : round(1000 + 400 * Math.sin(((h - 4) / 24) * 2 * Math.PI), 2),
    })
  }

  // Six-hour meter gap on 2026-10-12
  const withGap = consumption.filter((_, i) => i < 270 || i > 275)
  return { consumption: withGap, price, profile }
}
