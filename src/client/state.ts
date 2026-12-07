import { toDay } from "../shared/dates.ts"
import { createStore, useStore } from "./lib/createStore.ts"

/** View state for the week-ribbon UI. Data lives in api.ts; this is only what the screen shows. */

export type Overlay = "week" | "aims" | "focus" | "review" | null

export interface MoveMenu {
  taskId: string
  /** Anchor rect in viewport coordinates. */
  x: number
  y: number
}

/** The calendar's log/edit popover. Times are epoch ms; x/y anchor it in viewport coordinates. */
export type CalPop =
  | { mode: "new"; start: number; end: number; x: number; y: number; left: number }
  | { mode: "edit"; id: string; x: number; y: number; left: number }

export interface ViewState {
  day: string
  selId: string | null
  overlay: Overlay
  keys: boolean
  move: MoveMenu | null
  /** Recurring task waiting for "this one / later ones / all" before it is deleted. */
  del: MoveMenu | null
  /** Row swiped open on a touch screen (its delete button showing). */
  swipeId: string | null
  /** Aim keys whose later list is expanded ("" = no aim). */
  openAims: string[]
  showDone: boolean
  /** Task whose title is being edited inline. */
  editId: string | null
  /** Where the inline editor puts the caret: select all (e), start (i) or end (a). */
  editCaret: "all" | "start" | "end"
  /** Recently added task to highlight briefly. */
  flashId: string | null
  cal: CalPop | null
  /** Aim filter for the day view: null = all, "" = tasks without an aim, else a quest id. */
  aimFilter: string | null
  /** Day calendar zoom: an index into CAL_ZOOMS. */
  calZoom: number
}

/** Pixels per hour for each calendar zoom step. */
export const CAL_ZOOMS = [32, 48, 72, 108, 160, 240]
const ZOOM_KEY = "waymark-cal-zoom"
function savedZoom(): number {
  try {
    const v = Number(localStorage.getItem(ZOOM_KEY))
    return Number.isInteger(v) && v >= 0 && v < CAL_ZOOMS.length && localStorage.getItem(ZOOM_KEY) !== null ? v : 1
  } catch {
    return 1
  }
}

const FILTER_KEY = "waymark-aim-filter"
function savedFilter(): string | null {
  try {
    const v = sessionStorage.getItem(FILTER_KEY)
    return v === null ? null : (JSON.parse(v) as string | null)
  } catch {
    return null
  }
}

export const view = createStore<ViewState>({
  day: toDay(),
  selId: null,
  overlay: null,
  keys: false,
  move: null,
  del: null,
  swipeId: null,
  openAims: [],
  showDone: false,
  editId: null,
  editCaret: "all",
  flashId: null,
  cal: null,
  aimFilter: savedFilter(),
  calZoom: savedZoom(),
})

/** Zoom the day calendar in (+1) or out (-1). */
export function zoomCalendar(dir: number) {
  view.set((s) => {
    const calZoom = Math.max(0, Math.min(CAL_ZOOMS.length - 1, s.calZoom + dir))
    try {
      localStorage.setItem(ZOOM_KEY, String(calZoom))
    } catch {}
    return calZoom === s.calZoom ? s : { ...s, calZoom, cal: null }
  })
}

export function setAimFilter(aimFilter: string | null) {
  patchView({ aimFilter, selId: null })
  try {
    sessionStorage.setItem(FILTER_KEY, JSON.stringify(aimFilter))
  } catch {}
}

export const patchView = (p: Partial<ViewState>) => view.set((s) => ({ ...s, ...p }))
export const useView = <T,>(f: (s: ViewState) => T) => useStore(view, f)

export const setDay = (day: string) => view.set((s) => (s.day === day ? s : { ...s, day, selId: null, showDone: false, cal: null }))
export const setOverlay = (overlay: Overlay) => patchView({ overlay, move: null, del: null, cal: null })
export const toggleOverlay = (o: Exclude<Overlay, null>) => view.set((s) => ({ ...s, overlay: s.overlay === o ? null : o, move: null, del: null }))

export function openMoveMenu(taskId: string, anchor: Element | null) {
  const r = anchor?.getBoundingClientRect()
  patchView({
    selId: taskId,
    move: r ? { taskId, x: r.right, y: r.bottom } : { taskId, x: window.innerWidth / 2 + 100, y: window.innerHeight / 3 },
  })
}

export function askDeleteScope(taskId: string, anchor: Element | null) {
  const r = anchor?.getBoundingClientRect()
  patchView({
    selId: taskId,
    del: r ? { taskId, x: r.right, y: r.bottom } : { taskId, x: window.innerWidth / 2 + 110, y: window.innerHeight / 3 },
  })
}

export function toggleAim(key: string) {
  view.set((s) => ({
    ...s,
    openAims: s.openAims.includes(key) ? s.openAims.filter((k) => k !== key) : [...s.openAims, key],
  }))
}

/** Module-level drag state (HTML5 DnD doesn't expose data during dragover). */
export const drag = { taskId: null as string | null }
