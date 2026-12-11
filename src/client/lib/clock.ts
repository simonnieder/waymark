import { dayStart, toDay } from "../../shared/dates.ts"

/** "HH:MM" as the latest moment at or before `now` showing that time: today, else yesterday. */
export function latestAt(hhmm: string, now: number): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  const at = (day: string) => {
    const d = new Date(dayStart(day))
    d.setHours(Number(m[1]), Number(m[2]), 0, 0)
    return d.getTime()
  }
  const today = toDay(new Date(now))
  const t = at(today)
  if (t <= now) return t
  const y = new Date(now)
  y.setDate(y.getDate() - 1)
  return at(toDay(y))
}
