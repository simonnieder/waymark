import { addDays, dayStart, label, startOfWeek, weekDays } from "./dates.ts"
import type { Entry, Quest, Task, Timer, WeekReview } from "./domain.ts"
import { freeSegments } from "./entries.ts"

/**
 * The weekly review, computed from logged time. Pure and shared: the Review screen and the
 * MCP review tools call the same function, so they always report the same numbers.
 * Only the reflection and next week's aims are stored (Workspace.reviews); the rest is live.
 */

/** A day counts as active (and keeps a streak going) from this much logged time. */
export const ACTIVE_DAY_MS = 15 * 60_000
/** How many aims a review can pick to lean into next week. */
export const MAX_FOCUS_AIMS = 3
/** Weeks shown in the trend, ending at the reviewed week. */
export const TREND_WEEKS = 12

const HOUR = 3_600_000

export interface ReviewSource {
  readonly entries: ReadonlyArray<Entry>
  readonly tasks: ReadonlyArray<Task>
  readonly quests: ReadonlyArray<Quest>
  readonly timer: Timer | null
  readonly settings: { readonly weeklyTargetHours: number }
  readonly reviews?: Readonly<Record<string, WeekReview>>
}

/** One logged block, clipped to a single day. */
export interface ReviewBlock {
  readonly id: string
  readonly title: string
  readonly questId: string | null
  readonly day: string
  readonly start: number
  readonly end: number
  readonly ms: number
}

export interface ReviewDay {
  readonly day: string
  readonly ms: number
  /** Time on entries with an aim. */
  readonly aimMs: number
  /** ms per quest id; "" is time without an aim. */
  readonly byAim: Readonly<Record<string, number>>
  readonly blocks: ReadonlyArray<ReviewBlock>
}

export interface ReviewAim {
  /** null for time without an aim. */
  readonly questId: string | null
  readonly title: string
  readonly color: string
  readonly ms: number
  readonly prevMs: number
  /** The aim's weekly goal for this week, if it has one. A guide, not a score. */
  readonly goalMs: number | null
}

/** A SetWeekReview patch over the saved review: given fields replace, omitted ones keep what is saved. */
export function mergeWeekReview(
  saved: Pick<WeekReview, "text" | "focusAimIds"> | undefined,
  patch: { readonly text?: string | undefined; readonly focusAimIds?: ReadonlyArray<string> | undefined },
): { text: string; focusAimIds: string[] } {
  return { text: patch.text ?? saved?.text ?? "", focusAimIds: [...(patch.focusAimIds ?? saved?.focusAimIds ?? [])] }
}

/** Weekly goals of active aims, quest id → hours. Only aims with a goal above zero. */
export function liveGoals(quests: ReadonlyArray<Quest>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const q of quests) if (q.status === "active" && q.weeklyGoalHours && q.weeklyGoalHours > 0) out[q.id] = q.weeklyGoalHours
  return out
}

export interface TrendWeek {
  readonly weekStart: string
  readonly ms: number
  readonly aimMs: number
  /** Mean logged time over this week and the three before it. */
  readonly avg4Ms: number
}

export interface WeekStats {
  readonly weekStart: string
  readonly weekEnd: string
  /** The week holding `today`. */
  readonly current: boolean
  readonly totalMs: number
  readonly aimMs: number
  readonly otherMs: number
  readonly prevTotalMs: number
  readonly prevAimMs: number
  /** The weekly target counts time on aims. */
  readonly targetMs: number
  /** Where the target came from: a past week's saved review, or current settings (always, for this week). */
  readonly targetSource: "review" | "settings"
  /** Share of logged time that went to aims, 0…1 (0 when nothing is logged). */
  readonly aimShare: number
  /** Mean logged time over this week and the three before it. */
  readonly avg4Ms: number
  /** aimMs / targetMs (0 when there is no target); can pass 1. */
  readonly targetProgress: number
  /** Day the aim hours crossed the target, if they did. */
  readonly targetHitDay: string | null
  readonly days: ReadonlyArray<ReviewDay>
  /** Aims touched this week or last, biggest first; time without an aim last. */
  readonly perAim: ReadonlyArray<ReviewAim>
  /** Days with at least ACTIVE_DAY_MS logged. */
  readonly activeDays: number
  /** Active days in a row, ending on the week's last day (or today, for this week). */
  readonly streak: number
  readonly longest: ReviewBlock | null
  readonly blockCount: number
  readonly avgBlockMs: number
  /** Tasks completed during the week (by completion time; scheduled day when that is unknown). */
  readonly done: ReadonlyArray<Task>
  /** Undone tasks scheduled in the week. For this week, they roll over if left. */
  readonly open: ReadonlyArray<Task>
  /** ms per [weekday 0 = Monday][hour 0–23]. */
  readonly heat: ReadonlyArray<ReadonlyArray<number>>
  readonly trend: ReadonlyArray<TrendWeek>
  readonly review: WeekReview | null
}

/**
 * Entries plus the running timer, as blocks up to now. Time logged by hand while the timer runs
 * wins (as when it stops), so the timer only adds the gaps around it and nothing counts twice.
 * The last block, the one still running, is "__timer__".
 */
export function liveEntries(src: Pick<ReviewSource, "entries" | "tasks" | "timer">, now: number): Entry[] {
  const timer = src.timer
  if (!timer || now <= timer.start) return [...src.entries]
  const task = src.tasks.find((t) => t.id === timer.taskId)
  const gaps = freeSegments(src.entries, timer.start, now)
  return [
    ...src.entries,
    ...gaps.map(([start, end], i): Entry => ({
      id: i === gaps.length - 1 ? "__timer__" : `__timer__${i}`,
      taskId: timer.taskId,
      questId: task?.questId ?? null,
      title: task?.title ?? "Timer",
      start,
      end,
    })),
  ]
}

function blocksOn(entries: ReadonlyArray<Entry>, tasks: ReadonlyMap<string, Task>, day: string): ReviewBlock[] {
  const a = dayStart(day)
  const b = dayStart(addDays(day, 1))
  const out: ReviewBlock[] = []
  for (const e of entries) {
    const s = Math.max(e.start, a)
    const en = Math.min(e.end, b)
    if (en <= s) continue
    const title = ((e.taskId && tasks.get(e.taskId)?.title) || e.title).trim()
    out.push({ id: e.id, title, questId: e.questId, day, start: s, end: en, ms: en - s })
  }
  return out.sort((x, y) => x.start - y.start)
}

function msIn(entries: ReadonlyArray<Entry>, from: number, to: number) {
  let all = 0
  let aim = 0
  for (const e of entries) {
    const ms = Math.min(e.end, to) - Math.max(e.start, from)
    if (ms <= 0) continue
    all += ms
    if (e.questId) aim += ms
  }
  return { all, aim }
}

const weekRange = (weekStart: string): [number, number] => [dayStart(weekStart), dayStart(addDays(weekStart, 7))]

export function weekStats(src: ReviewSource, anyDay: string, now: number, today: string): WeekStats {
  const days = weekDays(anyDay)
  const weekStart = days[0]
  const weekEnd = days[6]
  const [wa, wb] = weekRange(weekStart)
  const entries = liveEntries(src, now).filter((e) => e.end > dayStart(addDays(weekStart, -7 * (TREND_WEEKS + 3))))
  const taskById = new Map(src.tasks.map((t) => [t.id, t]))
  const questById = new Map(src.quests.map((q) => [q.id, q]))

  const heat = Array.from({ length: 7 }, () => new Array<number>(24).fill(0))
  const reviewDays: ReviewDay[] = days.map((day, wd) => {
    const blocks = blocksOn(entries, taskById, day)
    const byAim: Record<string, number> = {}
    let ms = 0
    let aimMs = 0
    for (const b of blocks) {
      ms += b.ms
      if (b.questId) aimMs += b.ms
      byAim[b.questId ?? ""] = (byAim[b.questId ?? ""] ?? 0) + b.ms
      // Spread the block over the wall-clock hours it touches (a DST day has 23 or 25).
      for (let t = b.start; t < b.end; ) {
        const at = new Date(t)
        const h = at.getHours()
        at.setMinutes(60, 0, 0)
        const en = Math.min(b.end, at.getTime() > t ? at.getTime() : t + HOUR)
        heat[wd][h] += en - t
        t = en
      }
    }
    return { day, ms, aimMs, byAim, blocks }
  })

  const totalMs = reviewDays.reduce((s, d) => s + d.ms, 0)
  const aimMs = reviewDays.reduce((s, d) => s + d.aimMs, 0)
  const prevStart = addDays(weekStart, -7)
  const prev = msIn(entries, ...weekRange(prevStart))

  // Per aim, this week and last.
  const cur = new Map<string, number>()
  for (const d of reviewDays) for (const [k, v] of Object.entries(d.byAim)) cur.set(k, (cur.get(k) ?? 0) + v)
  const before = new Map<string, number>()
  const [pa, pb] = weekRange(prevStart)
  for (const e of entries) {
    const ms = Math.min(e.end, pb) - Math.max(e.start, pa)
    if (ms > 0) before.set(e.questId ?? "", (before.get(e.questId ?? "") ?? 0) + ms)
  }
  // This week reads live target and goals; a past week keeps what its saved review captured.
  const current = startOfWeek(today) === weekStart
  const saved = src.reviews?.[weekStart] ?? null
  // Older data may still name a deleted aim: read it as if it weren't there.
  const review = saved && saved.focusAimIds.some((id) => !questById.has(id)) ? { ...saved, focusAimIds: saved.focusAimIds.filter((id) => questById.has(id)) } : saved
  const kept = current ? null : review
  const goals = kept?.goals ?? liveGoals(src.quests)
  const perAim: ReviewAim[] = [...new Set([...cur.keys(), ...before.keys(), ...Object.keys(goals)])]
    .map((k) => {
      const q = k ? questById.get(k) : undefined
      return {
        questId: k || null,
        title: k ? (q?.title ?? "(deleted aim)") : "",
        color: k ? (q?.color ?? "#888888") : "",
        ms: cur.get(k) ?? 0,
        prevMs: before.get(k) ?? 0,
        goalMs: k && goals[k] ? goals[k] * HOUR : null,
      }
    })
    .sort((x, y) => (x.questId === null) !== (y.questId === null) ? (x.questId === null ? 1 : -1) : y.ms - x.ms || y.prevMs - x.prevMs)

  const targetHours = kept?.target ?? src.settings.weeklyTargetHours
  const targetMs = Math.max(0, targetHours) * HOUR
  let run = 0
  const targetHitDay = targetMs > 0 ? (reviewDays.find((d) => (run += d.aimMs) >= targetMs)?.day ?? null) : null

  const active = (day: string) => {
    const r = reviewDays.find((d) => d.day === day)
    return (r ? r.ms : msIn(entries, dayStart(day), dayStart(addDays(day, 1))).all) >= ACTIVE_DAY_MS
  }
  // Streak: active days in a row ending on the last lived day of the week. Today still counts as open.
  let streak = 0
  let cursor = today < weekEnd ? today : weekEnd
  if (cursor >= weekStart || cursor >= addDays(weekStart, -1)) {
    if (cursor === today && !active(cursor)) cursor = addDays(cursor, -1)
    const floor = addDays(weekStart, -7 * TREND_WEEKS)
    while (cursor >= floor && active(cursor)) {
      streak++
      cursor = addDays(cursor, -1)
    }
  }

  const allBlocks = reviewDays.flatMap((d) => d.blocks)
  const longest = allBlocks.reduce<ReviewBlock | null>((b, x) => (!b || x.ms > b.ms ? x : b), null)

  const inWeek = (t: Task) => (t.doneAt !== null ? t.doneAt >= wa && t.doneAt < wb : t.day !== null && t.day >= weekStart && t.day <= weekEnd)
  const byDone = (a: Task, b: Task) => (a.doneAt ?? dayStart(a.day ?? weekStart)) - (b.doneAt ?? dayStart(b.day ?? weekStart))
  const done = src.tasks.filter((t) => t.done && inWeek(t)).sort(byDone)
  const open = src.tasks
    .filter((t) => !t.done && t.day !== null && t.day >= weekStart && t.day <= weekEnd)
    .sort((a, b) => a.day!.localeCompare(b.day!) || a.order - b.order)

  // Three extra weeks up front feed the rolling 4-week average of the first bars.
  const span = Array.from({ length: TREND_WEEKS + 3 }, (_, i) => {
    const ws = addDays(weekStart, -7 * (TREND_WEEKS + 2 - i))
    const m = msIn(entries, ...weekRange(ws))
    return { weekStart: ws, ms: m.all, aimMs: m.aim }
  })
  const trend: TrendWeek[] = span.slice(3).map((w, i) => ({ ...w, avg4Ms: (span[i].ms + span[i + 1].ms + span[i + 2].ms + w.ms) / 4 }))

  return {
    weekStart,
    weekEnd,
    current,
    totalMs,
    aimMs,
    otherMs: totalMs - aimMs,
    prevTotalMs: prev.all,
    prevAimMs: prev.aim,
    targetMs,
    targetSource: kept?.target !== undefined ? "review" : "settings",
    aimShare: totalMs > 0 ? aimMs / totalMs : 0,
    avg4Ms: trend[trend.length - 1].avg4Ms,
    targetProgress: targetMs > 0 ? aimMs / targetMs : 0,
    targetHitDay,
    days: reviewDays,
    perAim,
    activeDays: reviewDays.filter((d) => d.ms >= ACTIVE_DAY_MS).length,
    streak,
    longest,
    blockCount: allBlocks.length,
    avgBlockMs: allBlocks.length ? totalMs / allBlocks.length : 0,
    done,
    open,
    heat,
    trend,
    review,
  }
}

/** Hours with one decimal: 18.2. */
export const hours1 = (ms: number) => (Math.round(ms / 360_000) / 10).toFixed(1)

/** "You logged 18.2 h this week, 4.2 h more than last." */
export function reviewHeadline(s: Pick<WeekStats, "totalMs" | "prevTotalMs" | "current">): string {
  const when = s.current ? "this week" : "that week"
  const last = s.current ? "last" : "the week before"
  if (s.totalMs < 60_000) return s.current ? "Nothing logged this week yet." : "Nothing logged that week."
  const head = `You logged ${hours1(s.totalMs)} h ${when}`
  if (s.prevTotalMs < 60_000) return `${head}.`
  const diff = Math.round((s.totalMs - s.prevTotalMs) / 360_000) / 10
  if (diff === 0) return `${head}, the same as ${last}.`
  return `${head}, ${Math.abs(diff).toFixed(1)} h ${diff > 0 ? "more" : "less"} than ${last}.`
}

/** "Week of 30 Nov" style label for a week's Monday. */
export const weekOf = (weekStart: string) => `Week of ${label.dayMonth(weekStart)}`

/** ISO 8601 week key for the week holding `day`: "2026-W49". */
export function isoWeekKey(day: string): string {
  const thu = addDays(startOfWeek(day), 3)
  const year = Number(thu.slice(0, 4))
  const jan4 = startOfWeek(`${year}-01-04`)
  const n = 1 + Math.round((dayStart(startOfWeek(day)) - dayStart(jan4)) / (7 * 86_400_000))
  return `${year}-W${String(n).padStart(2, "0")}`
}

/** "2026-W49" → that week's Monday, or null if it isn't a week key. */
export function parseIsoWeek(key: string): string | null {
  const m = /^(\d{4})-W(\d{1,2})$/i.exec(key.trim())
  if (!m) return null
  const n = Number(m[2])
  if (n < 1 || n > 53) return null
  const monday = addDays(startOfWeek(`${m[1]}-01-04`), 7 * (n - 1))
  return isoWeekKey(monday) === `${m[1]}-W${String(n).padStart(2, "0")}` ? monday : null
}
