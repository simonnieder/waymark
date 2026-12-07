import { createStore } from "./lib/createStore.ts"
import type { Quest } from "../shared/domain.ts"

export interface Toast {
  id: number
  message: string
  tone?: "error" | "info"
  action?: { label: string; run: () => void }
}

export type QuestDialogState = { mode: "new" } | { mode: "edit"; quest: Quest } | null

export interface UiState {
  drawerTaskId: string | null
  commandOpen: boolean
  settingsOpen: boolean
  shortcutsOpen: boolean
  questDialog: QuestDialogState
  toasts: Toast[]
}

export const ui = createStore<UiState>({
  drawerTaskId: null,
  commandOpen: false,
  settingsOpen: false,
  shortcutsOpen: false,
  questDialog: null,
  toasts: [],
})

export const patchUi = (p: Partial<UiState>) => ui.set((s) => ({ ...s, ...p }))
export const openTask = (id: string | null) => patchUi({ drawerTaskId: id })

/** Task under the pointer; keyboard shortcuts act on it (or on the open drawer task). */
export const hover = { taskId: null as string | null }

let toastSeq = 0
export function toast(message: string, opts: Omit<Toast, "id" | "message"> = {}) {
  const id = ++toastSeq
  ui.set((s) => ({ ...s, toasts: [...s.toasts.slice(-3), { id, message, ...opts }] }))
  window.setTimeout(() => dismissToast(id), opts.action ? 6000 : 3500)
  return id
}
export const dismissToast = (id: number) => ui.set((s) => ({ ...s, toasts: s.toasts.filter((t) => t.id !== id) }))

/** Quick-add inputs register here so the N shortcut can focus the one on screen. */
const quickAdds: HTMLInputElement[] = []
export function registerQuickAdd(el: HTMLInputElement) {
  quickAdds.push(el)
  return () => {
    const i = quickAdds.indexOf(el)
    if (i >= 0) quickAdds.splice(i, 1)
  }
}
export function focusQuickAdd(): boolean {
  const el = quickAdds.find((e) => e.isConnected && e.offsetParent !== null)
  if (!el) return false
  el.focus()
  el.select()
  return true
}
