import type { Entry, Quest, Series, Task, Workspace } from "../../shared/domain.ts"
import { addDays, clipToDay, dayStart, toDay } from "../../shared/dates.ts"

export type QuestMap = ReadonlyMap<string, Quest>

export const questMap = (ws: Workspace): QuestMap => new Map(ws.quests.map((q) => [q.id, q]))
export const seriesMap = (ws: Workspace): ReadonlyMap<string, Series> => new Map(ws.series.map((s) => [s.id, s]))

export const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order

export const activeQuests = (ws: Workspace) => ws.quests.filter((q) => q.status === "active").sort(byOrder)

export const tasksOn = (ws: Workspace, day: string | null) => ws.tasks.filter((t) => t.day === day).sort(byOrder)

/** Keep the first task first and preserve queue order within each aim. */
export function groupTasksByAim<T extends Pick<Task, "questId">>(tasks: readonly T[]): T[] {
  const groups = new Map<string | null, T[]>()
  for (const task of tasks) {
    const group = groups.get(task.questId)
    if (group) group.push(task)
    else groups.set(task.questId, [task])
  }
  return [...groups.values()].flat()
}

/** Entries plus the running timer as a synthetic, still-growing entry. */
export function allEntries(ws: Workspace, now: number): Entry[] {
  if (!ws.timer) return ws.entries as Entry[]
  const task = ws.tasks.find((t) => t.id === ws.timer!.taskId)
  return [
    ...ws.entries,
    {
      id: "__timer__",
      taskId: ws.timer.taskId,
      questId: task?.questId ?? null,
      title: task?.title ?? "Timer",
      start: ws.timer.start,
      end: Math.max(now, ws.timer.start + 60000),
    },
  ]
}

export function msBetween(entries: readonly Entry[], from: number, to: number, pred: (e: Entry) => boolean = () => true) {
  let ms = 0
  for (const e of entries) {
    if (!pred(e)) continue
    const a = Math.max(e.start, from)
    const b = Math.min(e.end, to)
    if (b > a) ms += b - a
  }
  return ms
}

export const dayBounds = (day: string): [number, number] => [dayStart(day), dayStart(addDays(day, 1))]

export function questMsOnDay(entries: readonly Entry[], day: string) {
  const [a, b] = dayBounds(day)
  return msBetween(entries, a, b, (e) => e.questId !== null)
}
export function otherMsOnDay(entries: readonly Entry[], day: string) {
  const [a, b] = dayBounds(day)
  return msBetween(entries, a, b, (e) => e.questId === null)
}

export function questMsInDays(entries: readonly Entry[], days: readonly string[]) {
  return days.reduce((s, d) => s + questMsOnDay(entries, d), 0)
}

/** ms per quest id ("" for no quest) within [from, to). */
export function msByQuest(entries: readonly Entry[], from: number, to: number): Map<string, number> {
  const m = new Map<string, number>()
  for (const e of entries) {
    const a = Math.max(e.start, from)
    const b = Math.min(e.end, to)
    if (b <= a) continue
    const k = e.questId ?? ""
    m.set(k, (m.get(k) ?? 0) + b - a)
  }
  return m
}

export function taskLoggedMs(entries: readonly Entry[], taskId: string) {
  let ms = 0
  for (const e of entries) if (e.taskId === taskId) ms += e.end - e.start
  return ms
}

/** The block that ended most recently within [from, to] (optionally for one task), if any. */
export function lastEnded(entries: readonly Entry[], from: number, to: number, taskId?: string): Entry | undefined {
  let last: Entry | undefined
  for (const e of entries) {
    if (e.end <= from || e.end > to || (taskId !== undefined && e.taskId !== taskId)) continue
    if (!last || e.end > last.end) last = e
  }
  return last
}

export function entriesOnDay(entries: readonly Entry[], day: string) {
  const out: { entry: Entry; start: number; end: number }[] = []
  for (const e of entries) {
    const c = clipToDay(e.start, e.end, day)
    if (c) out.push({ entry: e, start: c[0], end: c[1] })
  }
  return out
}

export function overdue(ws: Workspace, today = toDay()): Task[] {
  return ws.tasks
    .filter((t) => !t.done && t.day !== null && t.day < today && t.seriesId === null)
    .sort((a, b) => (a.day! < b.day! ? -1 : a.day! > b.day! ? 1 : a.order - b.order))
}

/** Subsequence fuzzy score; higher is better, null when no match. */
export function fuzzy(query: string, text: string): number | null {
  const q = query.toLowerCase().trim()
  if (!q) return 0
  const t = text.toLowerCase()
  const idx = t.indexOf(q)
  if (idx >= 0) return 100 - idx + (idx === 0 ? 50 : 0)
  let ti = 0
  let score = 0
  let streak = 0
  for (const ch of q) {
    if (ch === " ") continue
    const found = t.indexOf(ch, ti)
    if (found < 0) return null
    streak = found === ti ? streak + 1 : 0
    score += 1 + streak
    ti = found + 1
  }
  return score
}

export const ms = { hour: 3600000, minute: 60000 }
