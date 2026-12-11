import { addDays, dayStart, startOfWeek, toDay, weekDays } from "../shared/dates.ts"
import type { Entry, Quest, Task, Workspace } from "../shared/domain.ts"
import { liveEntries, reviewHeadline, weekStats, type WeekStats } from "../shared/review.ts"

/** Read-only views over a Workspace. All pure; `now` drives "today" and the live timer. */

const byOrder = (a: Task, b: Task) => a.order - b.order
const byDayThenOrder = (a: Task, b: Task) => (a.day ?? "").localeCompare(b.day ?? "") || a.order - b.order

export const tasksOn = (ws: Workspace, day: string): Task[] => ws.tasks.filter((t) => t.day === day).sort(byOrder)

export const tasksBetween = (ws: Workspace, from: string, to: string): Task[] =>
  ws.tasks.filter((t) => t.day !== null && t.day >= from && t.day <= to).sort(byDayThenOrder)

export const backlog = (ws: Workspace): Task[] => ws.tasks.filter((t) => t.day === null).sort(byOrder)

/** Undone tasks scheduled before `today`. */
export const overdue = (ws: Workspace, today: string): Task[] =>
  ws.tasks.filter((t) => !t.done && t.day !== null && t.day < today).sort(byDayThenOrder)

/** Logged entries touching the days [from, to], as stored (not clipped), by start. The running timer is not one. */
export function entriesOverlapping(ws: Pick<Workspace, "entries">, from: string, to: string): Entry[] {
  const a = dayStart(from)
  const b = dayStart(addDays(to, 1))
  return ws.entries.filter((e) => e.end > a && e.start < b).sort((x, y) => x.start - y.start)
}

/** Entries overlapping the days [from, to], clipped to that range. `live` adds the running timer (see liveEntries). */
export function entriesBetween(ws: Workspace, from: string, to: string, now: number, live = false): Entry[] {
  const a = dayStart(from)
  const b = dayStart(addDays(to, 1))
  return entriesOverlapping(live ? { entries: liveEntries(ws, now) } : ws, from, to).map((e) => ({
    ...e,
    start: Math.max(e.start, a),
    end: Math.min(e.end, b),
  }))
}

/** All-time logged ms per quest id, the running timer included (the same blocks the Review screen counts). */
export function questTotals(ws: Workspace, now: number): ReadonlyMap<string, number> {
  const out = new Map<string, number>()
  for (const e of liveEntries(ws, now)) if (e.questId) out.set(e.questId, (out.get(e.questId) ?? 0) + e.end - e.start)
  return out
}

/** Quests in display order with this week's and all-time hours, both counting the running timer. */
export function questList(ws: Workspace, now: number, includeCompleted = true) {
  const today = toDay(new Date(now))
  const week = hoursSummary(ws, startOfWeek(today), addDays(startOfWeek(today), 6), now)
  const totals = questTotals(ws, now)
  return [...ws.quests]
    .filter((q) => includeCompleted || q.status === "active")
    .sort((x, y) => x.order - y.order)
    .map((q) => ({
      ...q,
      weekMs: week.perQuest.find((p) => p.questId === q.id)?.ms ?? 0,
      totalMs: totals.get(q.id) ?? 0,
      openTasks: ws.tasks.filter((t) => t.questId === q.id && !t.done).length,
    }))
}

export interface QuestHours {
  readonly questId: string
  readonly title: string
  readonly color: string
  readonly ms: number
}

export interface HoursSummary {
  readonly from: string
  readonly to: string
  /** All logged time in the range, including the running timer. */
  readonly totalMs: number
  /** Time on entries linked to a quest. */
  readonly questMs: number
  /** Time not linked to any quest. */
  readonly otherMs: number
  readonly perQuest: ReadonlyArray<QuestHours>
}

export function hoursSummary(ws: Workspace, from: string, to: string, now: number): HoursSummary {
  const per = new Map<string, number>()
  let total = 0
  let other = 0
  for (const e of entriesBetween(ws, from, to, now, true)) {
    const ms = e.end - e.start
    total += ms
    if (e.questId) per.set(e.questId, (per.get(e.questId) ?? 0) + ms)
    else other += ms
  }
  const questById = new Map(ws.quests.map((q) => [q.id, q]))
  const perQuest = [...per.entries()]
    .map(([questId, ms]) => {
      const q = questById.get(questId)
      return { questId, title: q?.title ?? "(deleted quest)", color: q?.color ?? "#888888", ms }
    })
    .sort((a, b) => b.ms - a.ms)
  return { from, to, totalMs: total, questMs: total - other, otherMs: other, perQuest }
}

export interface DayView {
  readonly day: string
  readonly tasks: ReadonlyArray<Task>
  readonly entries: ReadonlyArray<Entry>
  readonly hours: HoursSummary
  readonly reflection: string | null
}

export function dayView(ws: Workspace, day: string, now: number): DayView {
  return {
    day,
    tasks: tasksOn(ws, day),
    entries: entriesBetween(ws, day, day, now),
    hours: hoursSummary(ws, day, day, now),
    reflection: ws.reflections[day] ?? null,
  }
}

export interface DayReview extends DayView {
  readonly done: ReadonlyArray<Task>
  readonly open: ReadonlyArray<Task>
  /** Tasks completed on this day that were scheduled for another day. */
  readonly doneElsewhere: ReadonlyArray<Task>
}

export function dayReview(ws: Workspace, day: string, now: number): DayReview {
  const view = dayView(ws, day, now)
  const a = dayStart(day)
  const b = dayStart(addDays(day, 1))
  return {
    ...view,
    done: view.tasks.filter((t) => t.done),
    open: view.tasks.filter((t) => !t.done),
    doneElsewhere: ws.tasks.filter((t) => t.done && t.day !== day && t.doneAt !== null && t.doneAt >= a && t.doneAt < b),
  }
}

export interface WeekReview {
  readonly weekStart: string
  readonly weekEnd: string
  readonly days: ReadonlyArray<{ day: string; planned: number; done: number; ms: number; questMs: number }>
  readonly hours: HoursSummary
  /** The week's target: the one saved with its review, else current settings. */
  readonly weeklyTargetHours: number
  /** questMs / target, 0…n (can exceed 1). */
  readonly targetProgress: number
  /** Tasks completed during the week (same list the Review screen shows). */
  readonly completed: ReadonlyArray<Task>
  readonly open: ReadonlyArray<Task>
  readonly reflections: Readonly<Record<string, string>>
  /** One-line summary, the Review screen's headline. */
  readonly headline: string
  /** The full computation behind the Review screen (shared/review.ts). */
  readonly stats: WeekStats
}

export function weekReview(ws: Workspace, anyDay: string, now: number): WeekReview {
  const stats = weekStats(ws, anyDay, now, toDay(new Date(now)))
  const { weekStart, weekEnd } = stats
  const days = stats.days.map((d) => d.day)
  const tasks = tasksBetween(ws, weekStart, weekEnd)
  const hours = hoursSummary(ws, weekStart, weekEnd, now)
  return {
    weekStart,
    weekEnd,
    days: stats.days.map((d) => {
      const own = tasks.filter((t) => t.day === d.day)
      return { day: d.day, planned: own.length, done: own.filter((t) => t.done).length, ms: d.ms, questMs: d.aimMs }
    }),
    hours,
    weeklyTargetHours: stats.targetMs / 3_600_000,
    targetProgress: stats.targetProgress,
    completed: stats.done,
    open: stats.open,
    reflections: Object.fromEntries(days.filter((d) => ws.reflections[d]).map((d) => [d, ws.reflections[d]])),
    headline: reviewHeadline(stats),
    stats,
  }
}

export interface Overview {
  readonly today: string
  readonly tasks: ReadonlyArray<Task>
  readonly overdue: ReadonlyArray<Task>
  readonly backlogCount: number
  readonly timer: { task: Task | null; start: number; elapsedMs: number } | null
  readonly hoursToday: HoursSummary
  readonly hoursWeek: HoursSummary
  readonly weeklyTargetHours: number
  readonly activeQuests: ReadonlyArray<Quest>
  /** Aims with a weekly goal: hours this week against it. Goals are guides, not scores. */
  readonly aimGoals: ReadonlyArray<{ questId: string; title: string; goalHours: number; weekHours: number }>
}

export function overview(ws: Workspace, now: number): Overview {
  const today = toDay(new Date(now))
  const week = startOfWeek(today)
  return {
    today,
    tasks: tasksOn(ws, today),
    overdue: overdue(ws, today),
    backlogCount: backlog(ws).length,
    timer: ws.timer
      ? {
          task: ws.tasks.find((t) => t.id === ws.timer!.taskId) ?? null,
          start: ws.timer.start,
          elapsedMs: Math.max(0, now - ws.timer.start),
        }
      : null,
    hoursToday: hoursSummary(ws, today, today, now),
    hoursWeek: hoursSummary(ws, week, addDays(week, 6), now),
    weeklyTargetHours: ws.settings.weeklyTargetHours,
    activeQuests: ws.quests.filter((q) => q.status === "active").sort((a, b) => a.order - b.order),
    aimGoals: weekStats(ws, today, now, today).perAim.flatMap((a) =>
      a.questId && a.goalMs ? [{ questId: a.questId, title: a.title, goalHours: a.goalMs / 3_600_000, weekHours: Math.round(a.ms / 36_000) / 100 }] : [],
    ),
  }
}

export interface TaskFilter {
  readonly day?: string
  readonly from?: string
  readonly to?: string
  readonly questId?: string | null
  readonly done?: boolean
  readonly unscheduled?: boolean
  readonly search?: string
}

export function filterTasks(ws: Workspace, f: TaskFilter): Task[] {
  const q = f.search?.trim().toLowerCase()
  return ws.tasks
    .filter((t) => {
      if (f.unscheduled !== undefined && (t.day === null) !== f.unscheduled) return false
      if (f.day && t.day !== f.day) return false
      if (f.from && (t.day === null || t.day < f.from)) return false
      if (f.to && (t.day === null || t.day > f.to)) return false
      if (f.questId !== undefined && t.questId !== f.questId) return false
      if (f.done !== undefined && t.done !== f.done) return false
      if (q && !`${t.title}\n${t.notes}`.toLowerCase().includes(q)) return false
      return true
    })
    .sort((a, b) => (a.day === null ? 1 : 0) - (b.day === null ? 1 : 0) || byDayThenOrder(a, b))
}
