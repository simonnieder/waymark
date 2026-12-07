import { addDays, dayStart, startOfWeek, toDay } from "../../shared/dates.ts"
import type { Entry } from "../../shared/domain.ts"
import { dur, listJoin, plural } from "./format.ts"

/**
 * What a day's logged time adds up to, grouped by aim. Most history is imported time
 * whose title is just the aim's name, so the group carries the sessions and the span,
 * and only titles that say something beyond the aim are listed under it.
 */

export interface LogItem {
  title: string
  ms: number
  count: number
}

export interface LogGroup {
  /** Quest id, or "" for time without an aim. */
  key: string
  ms: number
  sessions: number
  /** Epoch ms of the first start and the last end, clipped to the day. */
  from: number
  to: number
  items: LogItem[]
}

const BLANK = new Set(["", "untitled", "timer"])

export function dayLog(
  entries: readonly Entry[],
  day: string,
  names: { quest: (id: string) => string | undefined; task: (id: string) => string | undefined },
): LogGroup[] {
  const a = dayStart(day)
  const b = dayStart(addDays(day, 1))
  const groups = new Map<string, LogGroup & { byTitle: Map<string, LogItem> }>()
  for (const e of entries) {
    const s = Math.max(e.start, a)
    const en = Math.min(e.end, b)
    if (en <= s) continue
    const key = e.questId ?? ""
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { key, ms: 0, sessions: 0, from: s, to: en, items: [], byTitle: new Map() }))
    g.ms += en - s
    g.sessions++
    g.from = Math.min(g.from, s)
    g.to = Math.max(g.to, en)
    const title = ((e.taskId && names.task(e.taskId)) || e.title).trim()
    const aim = key ? names.quest(key) : undefined
    if (BLANK.has(title.toLowerCase()) || (aim && title.toLowerCase() === aim.toLowerCase())) continue
    const it = g.byTitle.get(title)
    if (it) {
      it.ms += en - s
      it.count++
    } else g.byTitle.set(title, { title, ms: en - s, count: 1 })
  }
  return [...groups.values()]
    .map(({ byTitle, ...g }) => ({ ...g, items: [...byTitle.values()].sort((x, y) => y.ms - x.ms) }))
    .sort((x, y) => (x.key === "") !== (y.key === "") ? (x.key === "" ? 1 : -1) : y.ms - x.ms)
}

export type DayKind = "past" | "today" | "future"

export interface SummaryInput {
  kind: DayKind
  groups: readonly LogGroup[]
  /** Aim name per group key ("" has none). */
  aimName: (key: string) => string | undefined
  done: number
  open: number
}

/** One or two short sentences about a day. Never mentions a zero, never says "yet" about the past. */
export function daySummary({ kind, groups, aimName, done, open }: SummaryInput): string {
  const logged = groups.reduce((s, g) => s + g.ms, 0)
  const named = groups.filter((g) => g.key && aimName(g.key)).map((g) => aimName(g.key)!)
  const tasks = (n: number) => plural(n, "task")
  if (kind === "future") {
    const plan = open ? `${tasks(open)} planned.` : "Nothing planned yet."
    return done ? `${plan} ${done} already done.` : plan
  }
  if (kind === "past") {
    if (!logged && !done) return "Nothing logged or done."
    const parts: string[] = []
    if (logged) {
      const only = named.length === 1 && groups.length === 1
      parts.push(`${dur(logged)} logged${only ? `, all on ${named[0]}` : named.length ? ` on ${listJoin(named)}` : ""}.`)
    }
    if (done) parts.push(`${tasks(done)} done${logged ? "" : ", no time logged"}.`)
    return parts.join(" ")
  }
  const plan = [open ? `${open} to go` : "", done ? `${done} done` : ""].filter(Boolean).join(", ")
  const first = plan ? `${plan.charAt(0).toUpperCase()}${plan.slice(1)}.` : ""
  let time = ""
  if (logged) {
    const top = groups[0]
    const lead = top.key && aimName(top.key) && top.ms >= logged / 2 ? (top.ms === logged ? `, all on ${aimName(top.key)}` : `, mostly ${aimName(top.key)}`) : ""
    time = `${dur(logged)} logged so far${lead}.`
  } else time = plan ? "No time logged yet." : "Nothing planned or logged yet."
  return [first, time].filter(Boolean).join(" ")
}

export interface AimStats {
  /** This week (Monday–Sunday) so far. */
  week: number
  /** Logged per week, oldest first, ending with this week. */
  weeks: number[]
  total: number
  /** Day of the last entry, or null. */
  last: string | null
}

/** Per-aim history over the last `n` weeks; questId null means time without an aim. */
export function aimStats(entries: readonly Entry[], questId: string | null, today: string, n = 8): AimStats {
  const w0 = dayStart(addDays(startOfWeek(today), -7 * (n - 1)))
  const bounds = Array.from({ length: n + 1 }, (_, i) => dayStart(addDays(startOfWeek(today), 7 * (i - n + 1))))
  const weeks = new Array<number>(n).fill(0)
  let total = 0
  let last = -Infinity
  for (const e of entries) {
    if (e.questId !== questId) continue
    total += e.end - e.start
    if (e.start > last) last = e.start
    if (e.end <= w0) continue
    for (let i = 0; i < n; i++) {
      const s = Math.max(e.start, bounds[i])
      const en = Math.min(e.end, bounds[i + 1])
      if (en > s) weeks[i] += en - s
    }
  }
  return { week: weeks[n - 1], weeks, total, last: last === -Infinity ? null : toDay(new Date(last)) }
}
