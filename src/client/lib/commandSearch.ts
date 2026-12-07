import { addDays, diffDays, startOfWeek, weekdayIndex } from "../../shared/dates.ts"
import { parseDayToken } from "../../shared/quickAdd.ts"

/**
 * Pure logic behind the ⌘K command bar: scoring a query against an item's text,
 * ranking a mixed list of tasks, aims and actions, and reading a date to jump to.
 * No React or DOM here, so it runs under node:test.
 */

export type ItemKind = "action" | "aim" | "task"

export interface Rankable {
  key: string
  kind: ItemKind
  title: string
  /** Extra words that should match but aren't shown (synonyms, the aim's name on a task). */
  words?: string
  /** Tasks: their day (null = later list) and whether they're done. Used to break ties. */
  day?: string | null
  done?: boolean
  /** Completed aims sink a little. */
  archived?: boolean
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
const isWordStart = (t: string, i: number) => i === 0 || /[\s\-_/.#@:(]/.test(t[i - 1]!)

/** How well one query token matches text. null = no match. */
function tokenScore(tok: string, text: string, loose = true): number | null {
  let best: number | null = null
  // Substring hits: a hit at a word start beats one in the middle of a word.
  for (let i = text.indexOf(tok); i >= 0; i = text.indexOf(tok, i + 1)) {
    const s = isWordStart(text, i) ? (i === 0 ? 12 : 10) : 6
    if (best === null || s > best) best = s
  }
  if (best !== null) return best + Math.min(tok.length, 8) * 0.25
  // Subsequence ("dsm" → "discrmath"): only for tokens of 2+ letters, scored by how tight it is.
  if (!loose || tok.length < 2) return null
  let ti = 0
  let gaps = 0
  let first = -1
  for (const ch of tok) {
    const found = text.indexOf(ch, ti)
    if (found < 0) return null
    if (first < 0) first = found
    else gaps += found - ti
    ti = found + 1
  }
  const span = ti - first
  if (span > tok.length * 4) return null
  return Math.max(0.5, 4 - gaps * 0.4) + (isWordStart(text, first) ? 1 : 0)
}

/**
 * Score a query against a title (and hidden words). Every whitespace-separated token
 * must match somewhere; title hits count more than hidden-word hits, and hidden words only
 * match as substrings (a loose subsequence across synonyms is mostly noise). null = no match.
 */
export function matchScore(query: string, title: string, words = ""): number | null {
  const q = norm(query).trim()
  if (!q) return 0
  const t = norm(title)
  const w = norm(words)
  let total = 0
  for (const tok of q.split(/\s+/)) {
    const a = tokenScore(tok, t)
    const b = w ? tokenScore(tok, w, false) : null
    if (a === null && b === null) return null
    total += Math.max(a ?? -Infinity, b === null ? -Infinity : b * 0.7)
  }
  if (t === q) total += 20
  else if (t.startsWith(q)) total += 8
  return total
}

/** Ranking nudges on top of the text score, so ties go to what you most likely meant. */
function bias(item: Rankable, today: string): number {
  if (item.kind === "action") return 1.5
  if (item.kind === "aim") return item.archived ? 0.5 : 2
  let b = item.done ? -2 : 1
  if (item.day === null || item.day === undefined) b -= 0.4
  else b -= Math.min(Math.abs(diffDays(today, item.day)), 60) / 30
  return b
}

/** Rank items for a query, best first. Empty query keeps the given order. */
export function rank<T extends Rankable>(query: string, items: readonly T[], today: string, limit = 40): T[] {
  if (!query.trim()) return items.slice(0, limit)
  const scored: Array<{ item: T; s: number; i: number }> = []
  items.forEach((item, i) => {
    const m = matchScore(query, item.title, item.words)
    if (m !== null) scored.push({ item, s: m + bias(item, today), i })
  })
  scored.sort((a, b) => b.s - a.s || a.i - b.i)
  return scored.slice(0, limit).map((x) => x.item)
}

// ---- Jump to a date ---------------------------------------------------------

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]

const weekdayOf = (w: string) => (w.length >= 3 ? WEEKDAYS.findIndex((d) => d.startsWith(w)) : -1)
const monthOf = (w: string) => (w.length >= 3 ? MONTHS.findIndex((m) => m.startsWith(w)) : -1)
const pad = (n: number) => String(n).padStart(2, "0")

function ymd(y: number, m: number, d: number): string | null {
  if (m < 0 || m > 11 || d < 1) return null
  const last = new Date(y, m + 1, 0).getDate()
  return d > last ? null : `${y}-${pad(m + 1)}-${pad(d)}`
}

/** A day and month without a year: the occurrence nearest to today. */
function nearest(m: number, d: number, today: string): string | null {
  const y = Number(today.slice(0, 4))
  const options = [y - 1, y, y + 1].map((yy) => ymd(yy, m, d)).filter((x): x is string => x !== null)
  if (!options.length) return null
  return options.reduce((a, b) => (Math.abs(diffDays(today, b)) < Math.abs(diffDays(today, a)) ? b : a))
}

/**
 * Read a date to jump to from what's typed in the command bar. Accepts the quick-add
 * `@day` words (today, tom, tue, 2026-12-09, nextweek) plus "yesterday", "next week",
 * "last week", "this week", "last fri", "12 dec", "dec 12", "12 dec 2027", "12.12.",
 * "in 3 days" and "+3" / "-2". An optional "go to" / "jump to" in front is ignored.
 * Returns YYYY-MM-DD, or null when it isn't a date.
 */
export function parseJump(input: string, today: string): string | null {
  let q = input.toLowerCase().trim().replace(/\s+/g, " ")
  q = q.replace(/^(go ?to|jump ?to|jump|open|show)\s+/, "").replace(/^@/, "").trim()
  if (!q) return null

  if (q === "yesterday" || q === "yday" || q === "yest") return addDays(today, -1)
  if (q === "next week" || q === "nextweek") return addDays(startOfWeek(today), 7)
  if (q === "last week" || q === "prev week" || q === "previous week" || q === "lastweek") return addDays(startOfWeek(today), -7)
  if (q === "this week") return startOfWeek(today)

  let m = q.match(/^(?:in )?\+?(\d{1,3}) ?(?:d|days?)$/) ?? q.match(/^\+(\d{1,3})$/)
  if (m) return addDays(today, Number(m[1]))
  m = q.match(/^-(\d{1,3})(?: ?d| days?)?$/) ?? q.match(/^(\d{1,3}) days? ago$/)
  if (m) return addDays(today, -Number(m[1]))

  // Weekdays: "tue" is the next one (as in quick-add), "last tue" the previous one, "next tue" the one after this week's.
  m = q.match(/^(next|last|prev|this) ([a-z]+)$/)
  if (m && weekdayOf(m[2]!) >= 0) {
    const wd = weekdayOf(m[2]!)
    if (m[1] === "last" || m[1] === "prev") return addDays(today, -(((weekdayIndex(today) - wd + 7) % 7) || 7))
    if (m[1] === "this") return addDays(startOfWeek(today), wd)
    return addDays(startOfWeek(today), 7 + wd)
  }
  if (/^[a-z]+$/.test(q) && weekdayOf(q) >= 0) {
    const d = parseDayToken(q.slice(0, 3), today)
    return typeof d === "string" ? d : null
  }
  if (q === "today" || q === "tod" || q === "tomorrow" || q === "tom" || q === "tmr" || /^\d{4}-\d{2}-\d{2}$/.test(q)) {
    const d = parseDayToken(q, today)
    return typeof d === "string" && (q.length !== 10 || ymd(+q.slice(0, 4), +q.slice(5, 7) - 1, +q.slice(8, 10))) ? d : null
  }

  // "12 dec", "12th december 2027", "dec 12", "december 12, 2027"
  m = q.match(/^(\d{1,2})(?:st|nd|rd|th)?\.? ([a-z]+)\.?,?(?: (\d{4}))?$/)
  if (m && monthOf(m[2]!) >= 0) return m[3] ? ymd(Number(m[3]), monthOf(m[2]!), Number(m[1])) : nearest(monthOf(m[2]!), Number(m[1]), today)
  m = q.match(/^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?,?(?: (\d{4}))?$/)
  if (m && monthOf(m[1]!) >= 0) return m[3] ? ymd(Number(m[3]), monthOf(m[1]!), Number(m[2])) : nearest(monthOf(m[1]!), Number(m[2]), today)
  // "12.12." / "12.12.2027" / "12/12": day first, the way Simon writes dates.
  m = q.match(/^(\d{1,2})[./](\d{1,2})\.?(?:[./](\d{4}))?$/)
  if (m) return m[3] ? ymd(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : nearest(Number(m[2]) - 1, Number(m[1]), today)
  return null
}

// ---- Recent picks -----------------------------------------------------------

/** Put a key at the front of the recent list, without duplicates, capped. */
export function pushRecent(list: readonly string[], key: string, max = 6): string[] {
  return [key, ...list.filter((k) => k !== key)].slice(0, max)
}
