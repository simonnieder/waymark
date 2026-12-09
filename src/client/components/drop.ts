import { type DragEvent, useEffect, useRef, useState } from "react"
import { toDay } from "../../shared/dates.ts"
import type { Task } from "../../shared/domain.ts"
import { data } from "../api.ts"
import { moveTask } from "../lib/actions.ts"
import { isNoopMove } from "../../shared/order.ts"
import { drag } from "../state.ts"

/**
 * Where a dragged task can land. `end`: dropping on the list itself puts the task last, even
 * in its own list (that is how a task gets to the bottom).
 */
export type DropTarget = { day: string; end?: boolean } | { later: string | null } | { before: Task }

export function accepts(t: DropTarget, id: string | null = drag.taskId) {
  if ("day" in t) return t.day >= toDay()
  if ("before" in t) return t.before.id !== id && (t.before.day === null || t.before.day >= toDay()) && !t.before.done
  return true
}

/** Drop task `id` on `t`. Dropping it back where it already is sends nothing. */
export function perform(id: string, t: DropTarget) {
  const tasks = data.get().view?.tasks ?? []
  const task = tasks.find((x) => x.id === id)
  if (!task) return
  if ("day" in t) {
    if (t.end && isNoopMove(tasks, id, t.day, null)) return
    return moveTask(id, t.day, { undoToast: true, toEnd: t.end })
  }
  if ("later" in t) {
    const same = task.day === null && task.questId === t.later
    if (same && isNoopMove(tasks, id, null, null)) return
    return moveTask(id, null, { questId: t.later, undoToast: true, toEnd: true })
  }
  const b = t.before
  if (isNoopMove(tasks, id, b.day, b.id)) return
  // A later list shows one aim's tasks: landing in it takes that aim.
  return moveTask(id, b.day, { beforeId: b.id, undoToast: true, ...(b.day === null ? { questId: b.questId } : {}) })
}

/** Every mounted drop target by key, so a touch drag can find what is under the finger. */
interface Registered {
  target: DropTarget | null
  setOver: (on: boolean) => void
}
export const targets = new Map<string, Registered>()
let nextKey = 0

/** Props for an element that accepts dropped tasks, plus whether one is hovering it. */
export function useDrop(target: DropTarget | null) {
  const [over, setOver] = useState(false)
  const [key] = useState(() => `d${++nextKey}`)
  const reg = useRef<Registered>({ target, setOver })
  reg.current.target = target
  useEffect(() => {
    targets.set(key, reg.current)
    return () => void targets.delete(key)
  }, [key])
  if (!target) return { over: false, props: {} }
  const props = {
    "data-drop": key,
    onDragOver: (e: DragEvent) => {
      if (!drag.taskId || !accepts(target)) return
      // Over a row that takes no drop (the dragged one itself), the list must not take it either:
      // that would send the task to the bottom.
      if ("end" in target && target.end && (e.target as Element).closest?.(".row")) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = "move"
      if (!over) setOver(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
    },
    onDrop: (e: DragEvent) => {
      setOver(false)
      const id = drag.taskId
      if (!id || !accepts(target)) return
      if ("end" in target && target.end && (e.target as Element).closest?.(".row")) return
      e.preventDefault()
      e.stopPropagation()
      drag.taskId = null
      void perform(id, target)
    },
  }
  return { over, props }
}
