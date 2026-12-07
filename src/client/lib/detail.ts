import { useStore } from "./createStore.ts"
import { patchView } from "../state.ts"
import { openTask, ui } from "../ui.ts"

/** The task detail panel. Its open task lives in ui.drawerTaskId; the row stays selected so J/K/S/Space still work. */

export const useDetailId = () => useStore(ui, (s) => s.drawerTaskId)
export const detailId = () => ui.get().drawerTaskId

export function openDetail(id: string) {
  window.clearTimeout(soon)
  patchView({ selId: id, editId: null, swipeId: null })
  openTask(id)
}

export const closeDetail = () => openTask(null)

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
