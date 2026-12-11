// Plain-date helpers. A "day" is always a local YYYY-MM-DD string. Weeks start on Monday.

const pad = (n: number) => String(n).padStart(2, "0")

export function toDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number)
  return new Date(y, m - 1, d)
}

/** A real local calendar day in YYYY-MM-DD form: "2026-02-30" and "2026-13-01" are not. The one such check. */
export function isDay(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && toDay(parseDay(s)) === s
}

export function addDays(day: string, n: number): string {
  const d = parseDay(day)
  d.setDate(d.getDate() + n)
  return toDay(d)
}

/** Add months, clamping to the target month's last day (Jan 31 + 1 → Feb 28/29). */
export function addMonths(day: string, n: number): string {
  const d = parseDay(day)
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(d.getDate(), last))
  return toDay(target)
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(day: string): number {
  return (parseDay(day).getDay() + 6) % 7
}

export const startOfWeek = (day: string) => addDays(day, -weekdayIndex(day))

export function weekDays(day: string): string[] {
  const start = startOfWeek(day)
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

/** Full Monday-aligned weeks covering the month of `day`. */
export function monthGrid(day: string): string[] {
  const d = parseDay(day)
  const first = toDay(new Date(d.getFullYear(), d.getMonth(), 1))
  const start = startOfWeek(first)
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
  const weeks = Math.ceil((weekdayIndex(first) + last) / 7)
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
}

export function diffDays(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86400000)
}

export const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7)

export const dayStart = (day: string) => parseDay(day).getTime()

/** Clip [start,end) to one local day. */
export function clipToDay(start: number, end: number, day: string): [number, number] | null {
  const a = Math.max(start, dayStart(day))
  const b = Math.min(end, dayStart(addDays(day, 1)))
  return b > a ? [a, b] : null
}

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", opts)
const fWeekdayShort = fmt({ weekday: "short" })
const fWeekdayLong = fmt({ weekday: "long" })
const fDayMonth = fmt({ day: "numeric", month: "short" })
const fMonth = fmt({ month: "long" })
const fMonthYear = fmt({ month: "long", year: "numeric" })
const fLong = fmt({ weekday: "long", day: "numeric", month: "long" })

export const label = {
  weekdayShort: (day: string) => fWeekdayShort.format(parseDay(day)),
  weekdayLong: (day: string) => fWeekdayLong.format(parseDay(day)),
  dayMonth: (day: string) => fDayMonth.format(parseDay(day)),
  month: (day: string) => fMonth.format(parseDay(day)),
  monthYear: (day: string) => fMonthYear.format(parseDay(day)),
  long: (day: string) => fLong.format(parseDay(day)),
  dayNum: (day: string) => String(parseDay(day).getDate()),
}

export function relativeDay(day: string, today = toDay()): string {
  const n = diffDays(today, day)
  if (n === 0) return "Today"
  if (n === 1) return "Tomorrow"
  if (n === -1) return "Yesterday"
  if (n > 1 && n < 7) return label.weekdayLong(day)
  return label.dayMonth(day)
}

export function weekRangeLabel(day: string): string {
  const days = weekDays(day)
  const a = parseDay(days[0])
  const b = parseDay(days[6])
  if (a.getMonth() === b.getMonth()) return `${a.getDate()}–${b.getDate()} ${fMonthYear.format(b)}`
  return `${fDayMonth.format(a)} – ${fDayMonth.format(b)} ${b.getFullYear()}`
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 60000))
  const h = Math.floor(total / 60)
  const m = total % 60
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`
}

export const hoursDecimal = (ms: number) => (ms / 3600000).toFixed(1).replace(/\.0$/, "")

export function timeOfDay(ts: number, clock24 = true): string {
  const d = new Date(ts)
  return minuteLabel(d.getHours() * 60 + d.getMinutes(), clock24)
}

export function minuteLabel(minute: number, clock24 = true): string {
  const h = Math.floor(minute / 60) % 24
  const m = minute % 60
  if (clock24) return `${pad(h)}:${pad(m)}`
  const h12 = h % 12 || 12
  return `${h12}${m ? `:${pad(m)}` : ""}${h < 12 ? "am" : "pm"}`
}
