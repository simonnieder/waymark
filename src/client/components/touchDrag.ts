import { createStore, useStore } from "../lib/createStore.ts"
import { type Point } from "../lib/hold.ts"
import { accepts, type DropTarget, perform, targets } from "./drop.ts"

/**
 * Reordering by touch. HTML5 drag events never fire for a finger on iOS, so a held row is
 * lifted into a floating copy that follows the finger; the drop targets registered by
 * `useDrop` decide where it can land, exactly as for a mouse drag. On a row the finger's half
 * picks the slot: the upper half goes before it, the lower half before the next row (or to the
 * end of the list). Lists scroll by themselves when the finger nears their edge.
 */

/** Long-press before a row lifts, ms. */
export const ROW_HOLD_MS = 300

const store = createStore<{ id: string | null }>({ id: null })
export const useTouchDragging = (id: string) => useStore(store, (s) => s.id === id)

interface Live {
  id: string
  ghost: HTMLElement
  dx: number
  dy: number
  at: Point
  over: string | null
  frame: number
  /** Height of the gap a marked slot opens, px. */
  gap: number
}
let live: Live | null = null

/**
 * What the finger is over: a registered target key, resolved to a slot between rows. The row
 * currently marked opens a gap above itself (`gap` px, outside its box); the finger in that gap
 * or in the row's upper half keeps it, so the gap doesn't flicker as rows shift.
 */
function resolve(x: number, y: number, id: string, held: string | null = null, gap = 0): { key: string; target: DropTarget } | null {
  const cur = held ? document.querySelector<HTMLElement>(`.row[data-drop="${held}"]`) : null
  if (cur) {
    const r = cur.getBoundingClientRect()
    const target = targets.get(held!)?.target
    if (target && x >= r.left && x <= r.right && y >= r.top - gap && y <= r.top + r.height / 2) return { key: held!, target }
  }
  let el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]") ?? null
  // Beside the rows (a finger off to the side, or in the list's padding): pick the slot by height alone.
  if (el && !el.matches(".row")) {
    const rows = [...el.querySelectorAll<HTMLElement>(":scope .row[data-drop]")].filter((n) => n.closest("[data-drop]:not(.row)") === el && !n.matches(".dragging"))
    const pick = rows.find((n) => {
      const r = n.getBoundingClientRect()
      return y <= r.top + r.height / 2
    })
    if (pick) el = pick
  } else if (el?.matches(".row")) {
    const r = el.getBoundingClientRect()
    if (y > r.top + r.height / 2) {
      let n = el.nextElementSibling
      while (n && !(n instanceof HTMLElement && n.matches(".row[data-drop]"))) n = n.nextElementSibling
      el = (n as HTMLElement | null) ?? el.parentElement?.closest<HTMLElement>("[data-drop]") ?? null
    }
  }
  while (el) {
    const key = el.dataset.drop!
    const target = targets.get(key)?.target
    if (target && accepts(target, id)) return { key, target }
    el = el.parentElement?.closest<HTMLElement>("[data-drop]") ?? null
  }
  return null
}

function setOver(key: string | null) {
  if (!live || live.over === key) return
  if (live.over) targets.get(live.over)?.setOver(false)
  live.over = key
  if (key) targets.get(key)?.setOver(true)
}

/** The nearest ancestors that scroll vertically and horizontally. */
function scrollers(el: Element | null) {
  let v: HTMLElement | null = null
  let h: HTMLElement | null = null
  for (let n = el instanceof HTMLElement ? el : null; n && !(v && h); n = n.parentElement) {
    const cs = getComputedStyle(n)
    if (!v && /auto|scroll/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) v = n
    if (!h && /auto|scroll/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1) h = n
  }
  return { v, h }
}

const EDGE = 56
/** Scroll speed for a finger `d` px inside an edge zone, px per frame. */
const speed = (d: number) => (d >= EDGE ? 0 : Math.ceil(((EDGE - Math.max(0, d)) / EDGE) * 14))

function tick() {
  if (!live) return
  const { clientX: x, clientY: y } = live.at
  const under = document.elementFromPoint(x, y)
  const { v, h } = scrollers(under)
  if (v) {
    const r = v.getBoundingClientRect()
    v.scrollTop += speed(r.bottom - y) - speed(y - r.top)
  }
  if (h) {
    const r = h.getBoundingClientRect()
    h.scrollLeft += speed(r.right - x) - speed(x - r.left)
  }
  const hit = resolve(x, y, live.id, live.over, live.gap)
  setOver(hit?.key ?? null)
  live.frame = requestAnimationFrame(tick)
}

/** Lift `row` (the held press is at `at`). */
export function beginTouchDrag(row: HTMLElement, id: string, at: Point) {
  endTouchDrag(null)
  const r = row.getBoundingClientRect()
  const copy = row.cloneNode(true) as HTMLElement
  copy.classList.remove("sel", "swipe", "swiping", "drop-before", "rise", "flash", "dragging")
  copy.removeAttribute("data-drop")
  copy.removeAttribute("data-id")
  copy.removeAttribute("style")
  copy.style.cssText = row.style.cssText
  // Compact week rows are styled by their list; keep that look on the copy.
  const ghost = document.createElement("div")
  ghost.className = `touch-ghost${row.closest(".cmp") ? " cmp" : ""}`
  ghost.setAttribute("aria-hidden", "true")
  ghost.appendChild(copy)
  Object.assign(ghost.style, { width: `${r.width}px`, height: `${r.height}px`, left: `${r.left}px`, top: `${r.top}px` })
  document.body.appendChild(ghost)
  requestAnimationFrame(() => ghost.classList.add("up"))
  live = { id, ghost, dx: at.clientX - r.left, dy: at.clientY - r.top, at, over: null, frame: 0, gap: r.height }
  store.set({ id })
  const html = document.documentElement
  html.style.setProperty("--tgap", `${r.height}px`)
  html.classList.add("dragging-on", "tdrag")
  live.frame = requestAnimationFrame(tick)
}

export function moveTouchDrag(at: Point) {
  if (!live) return
  live.at = at
  // Kept on screen: a finger near the edge would otherwise push the row half out of view.
  const w = live.ghost.offsetWidth
  live.ghost.style.left = `${Math.max(0, Math.min(window.innerWidth - w, at.clientX - live.dx))}px`
  live.ghost.style.top = `${at.clientY - live.dy}px`
}

/** Finish: drop where the finger is (`at`), or just put it back (null). */
export function endTouchDrag(at: Point | null) {
  if (!live) return
  const l = live
  const hit = at ? resolve(at.clientX, at.clientY, l.id, l.over, l.gap) : null
  setOver(null)
  cancelAnimationFrame(l.frame)
  l.ghost.remove()
  live = null
  store.set({ id: null })
  document.documentElement.classList.remove("dragging-on", "tdrag")
  if (hit) void perform(l.id, hit.target)
}
