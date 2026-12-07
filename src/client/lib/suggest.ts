import { addDays } from "../../shared/dates.ts"
import type { Task, Workspace } from "../../shared/domain.ts"
import { byOrder, tasksOn } from "./derive.ts"

/** How far ahead "upcoming" reaches when suggesting tasks to pull in. */
const AHEAD_DAYS = 7

const inFilter = (t: Task, filter: string | null) => filter === null || (t.questId ?? "") === filter

/**
 * True when a day (today or later) had tasks and every one of them is done, within the aim filter.
 * A running task counts as open.
 */
export function allDoneOn(ws: Workspace, day: string, today: string, filter: string | null = null): boolean {
  if (day < today) return false
  const tasks = tasksOn(ws, day).filter((t) => inFilter(t, filter))
  return tasks.length > 0 && tasks.every((t) => t.done && ws.timer?.taskId !== t.id)
}

/**
 * A few tasks worth pulling into `day` once it is all done: first the later list (undated), in aim
 * order then list order, then the coming week's tasks in day order. Skips done tasks, repeating
 * ones and tasks of aims that aren't active, and keeps to the aim filter.
 */
export function laterSuggestions(ws: Workspace, day: string, today: string, filter: string | null = null, limit = 5): Task[] {
  const rank = new Map(ws.quests.filter((q) => q.status === "active").map((q) => [q.id, q.order] as const))
  const ok = (t: Task) => !t.done && t.seriesId === null && inFilter(t, filter) && (t.questId === null || rank.has(t.questId))
  const aimRank = (t: Task) => (t.questId === null ? Number.POSITIVE_INFINITY : rank.get(t.questId)!)
  const later = ws.tasks.filter((t) => t.day === null && ok(t)).sort((a, b) => aimRank(a) - aimRank(b) || byOrder(a, b))
  const from = day < today ? today : day
  const until = addDays(from, AHEAD_DAYS)
  const upcoming = ws.tasks
    .filter((t) => t.day !== null && t.day > from && t.day <= until && ok(t))
    .sort((a, b) => (a.day! < b.day! ? -1 : a.day! > b.day! ? 1 : byOrder(a, b)))
  return [...later, ...upcoming].slice(0, Math.max(0, limit))
}
