import { useStore } from "./createStore.ts"
import { patchView } from "../state.ts"
import { openTask, ui } from "../ui.ts"

/** The task detail panel. Its open task lives in ui.drawerTaskId; the row stays selected so J/K/S/Space still work. */

export const useDetailId = () => useStore(ui, (s) => s.drawerTaskId)
export const detailId = () => ui.get().drawerTaskId

/**
 * The open panel may hold unsaved edits. It registers a guard that sees every attempt to close
 * it or switch to another task: return true to let it happen now, or false to hold it (the panel
 * asks "Discard changes?" and calls `proceed` once the user discards).
 */
export type LeaveGuard = (proceed: () => void, opts: { esc: boolean }) => boolean
let guard: LeaveGuard | null = null
export function setLeaveGuard(g: LeaveGuard) {
  guard = g
  return () => {
    if (guard === g) guard = null
  }
}
function leave(proceed: () => void, esc = false) {
  if (guard && !guard(proceed, { esc })) return
  proceed()
}

export function openDetail(id: string) {
  window.clearTimeout(soon)
  if (detailId() === id) return patchView({ selId: id, editId: null, swipeId: null })
  leave(() => {
    patchView({ selId: id, editId: null, swipeId: null })
    openTask(id)
  })
}

/** Close the panel, unless it holds unsaved edits (then it asks first). `esc`: a second Esc discards. */
export const closeDetail = (opts: { esc?: boolean } = {}) => leave(() => openTask(null), opts.esc)
/** Close without asking: the task is gone. */
export const dropDetail = () => openTask(null)

let soon = 0
/**
 * A click on a row title opens the panel a beat later, so a double-click can still
 * rename inline. Touch has no double-click, so it opens at once.
 */
export function openDetailSoon(id: string, touch: boolean) {
  window.clearTimeout(soon)
  if (touch) return openDetail(id)
  soon = window.setTimeout(() => openDetail(id), 220)
}
export const cancelOpenSoon = () => window.clearTimeout(soon)
