import type { Command } from "../../shared/commands.ts"
import type { Task } from "../../shared/domain.ts"

/**
 * Task order on the client, kept in step with the server's `placeOrder` (src/server/reducer.ts)
 * so an optimistic add or move lands exactly where the next snapshot will put it. Pure.
 */

/** A day's list (or the later list for null) in display order, without `except`. */
export const sortedDay = (tasks: readonly Task[], day: string | null, except?: string) =>
  tasks.filter((t) => t.day === day && t.id !== except).sort((a, b) => a.order - b.order)

/**
 * Where a task placed into `day` lands: before `beforeId`, else at the top or bottom. When the
 * neighbours are too close to split (as on the server) the list is renumbered 1..n first;
 * `renumber` then holds the new order of every task in it.
 */
export function placeInList(
  tasks: readonly Task[],
  day: string | null,
  opts: { beforeId?: string | null; top?: boolean; except?: string },
): { order: number; renumber: Map<string, number> | null } {
  const list = sortedDay(tasks, day, opts.except)
  if (!list.length) return { order: 1, renumber: null }
  if (opts.beforeId) {
    const i = list.findIndex((t) => t.id === opts.beforeId)
    if (i === 0) return { order: list[0].order - 1, renumber: null }
    if (i > 0) {
      if (list[i].order - list[i - 1].order < 1e-6) return { order: i + 0.5, renumber: new Map(list.map((t, k) => [t.id, k + 1])) }
      return { order: (list[i - 1].order + list[i].order) / 2, renumber: null }
    }
  }
  return { order: opts.top ? list[0].order - 1 : list[list.length - 1].order + 1, renumber: null }
}

/**
 * Would moving `id` into `day` before `beforeId` (null: to the end) leave everything where it is?
 * Lets a drop back onto the same spot skip the command and its undo step.
 */
export function isNoopMove(tasks: readonly Task[], id: string, day: string | null, beforeId: string | null): boolean {
  const t = tasks.find((x) => x.id === id)
  if (!t || t.day !== day) return false
  const list = sortedDay(tasks, day)
  const i = list.findIndex((x) => x.id === id)
  if (beforeId === null) return i === list.length - 1
  return beforeId === id || list[i + 1]?.id === beforeId
}

/**
 * The server publishes a snapshot before it answers the POST, so a snapshot can already hold a
 * task we are still showing optimistically. Returns the pending AddTask commands (by index) whose
 * task has appeared: a task new in `next` (absent from `prev`) with the same title. Each new task
 * matches at most one command.
 */
export function landedAdds(prev: readonly Task[] | null, next: readonly Task[], cmds: readonly (Command | null)[]): Set<number> {
  const out = new Set<number>()
  if (!prev) return out
  const known = new Set(prev.map((t) => t.id))
  const fresh = next.filter((t) => !known.has(t.id))
  cmds.forEach((c, i) => {
    if (c?._tag !== "AddTask") return
    const k = fresh.findIndex((t) => t.title === c.title.trim() && (c.day === undefined || t.day === c.day))
    if (k < 0) return
    fresh.splice(k, 1)
    out.add(i)
  })
  return out
}

