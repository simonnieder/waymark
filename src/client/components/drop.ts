import { type DragEvent, useState } from "react"
import { toDay } from "../../shared/dates.ts"
import type { Task } from "../../shared/domain.ts"
import { moveTask } from "../lib/actions.ts"
import { drag } from "../state.ts"

/** Where a dragged task can land. */
export type DropTarget = { day: string } | { later: string | null } | { before: Task }

function accepts(t: DropTarget) {
  if ("day" in t) return t.day >= toDay()
  if ("before" in t) return t.before.id !== drag.taskId && (t.before.day === null || t.before.day >= toDay()) && !t.before.done
  return true
}

function perform(id: string, t: DropTarget) {
  if ("day" in t) return moveTask(id, t.day, { undoToast: true })
  if ("later" in t) return moveTask(id, null, { questId: t.later, undoToast: true })
  return moveTask(id, t.before.day, { beforeId: t.before.id, undoToast: true })
}

/** Props for an element that accepts dropped tasks, plus whether one is hovering it. */
export function useDrop(target: DropTarget | null) {
  const [over, setOver] = useState(false)
  if (!target) return { over: false, props: {} }
  const props = {
    onDragOver: (e: DragEvent) => {
      if (!drag.taskId || !accepts(target)) return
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
      e.preventDefault()
      e.stopPropagation()
      drag.taskId = null
      void perform(id, target)
    },
  }
  return { over, props }
}
