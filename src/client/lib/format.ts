import { formatDuration, label } from "../../shared/dates.ts"

const pad = (n: number) => String(n).padStart(2, "0")

/** Stopwatch reading, always h:mm:ss. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}

/**
 * The one way the UI writes a duration: "1h 10m", "45m", "3h". The gap is a
 * no-break space so "1h 10m" never splits across lines.
 */
export const dur = (ms: number): string => formatDuration(ms).replace(" ", "\u00a0")

/** "a", "a and b", "a, b and c", "a, b and 3 more". */
export function listJoin(items: readonly string[], max = 3): string {
  if (items.length <= 1) return items[0] ?? ""
  if (items.length > max) return `${items.slice(0, max - 1).join(", ")} and ${items.length - (max - 1)} more`
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** How far a day is from today, for the eyebrow above the date: "Today", "Yesterday", "3 days ago", "In 2 weeks". */
export function dayDistance(day: string, today: string): string {
  const n = Math.round((Date.UTC(...ymd(day)) - Date.UTC(...ymd(today))) / 86400000)
  if (n === 0) return "Today"
  if (n === 1) return "Tomorrow"
  if (n === -1) return "Yesterday"
  const a = Math.abs(n)
  const span = a < 14 ? plural(a, "day") : a < 60 ? plural(Math.round(a / 7), "week") : a < 730 ? plural(Math.round(a / 30.44), "month") : plural(Math.round(a / 365.25), "year")
  return n < 0 ? `${span} ago` : `In ${span}`
}

const ymd = (day: string): [number, number, number] => {
  const [y, m, d] = day.split("-").map(Number)
  return [y, m - 1, d]
}

/** "Thu 3 Dec": a short date for meta lines. */
export const shortDate = (day: string) => `${label.weekdayShort(day)} ${label.dayMonth(day)}`
