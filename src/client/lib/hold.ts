/**
 * Long-press on touch screens. A finger that moves before the hold fires is scrolling (or
 * swiping) and the gesture is dropped; a finger that stays put picks the thing up, and from
 * then on the page stops scrolling under it until it lifts.
 */

/** How far a finger may wander before the press counts as a scroll, px. */
export const HOLD_SLOP = 8

export const beyondSlop = (dx: number, dy: number, slop = HOLD_SLOP) => dx * dx + dy * dy > slop * slop

export interface Point {
  clientX: number
  clientY: number
}

export interface Hold {
  /** The press lasted long enough without moving: the drag starts. */
  onHold(): void
  /** Finger moved, after the hold. */
  onMove?(p: Point): void
  /** Finger lifted after the hold. */
  onDrop?(p: Point): void
  /** Lifted before the hold, without moving: a tap. */
  onTap?(p: Point): void
  /** Moved or cancelled before the hold (a scroll), or cancelled after it. */
  onAbort?(): void
}

let clickBlockUntil = 0
/** True once for the click that iOS may still send after a held press ends. */
export function eatHeldClick() {
  if (performance.now() > clickBlockUntil) return false
  clickBlockUntil = 0
  return true
}

/** Is some press held right now (a drag in progress)? */
let held = false
export const isHolding = () => held

// iOS decides at touchstart whether a touch may scroll before scripts answer, so a listener added
// mid-gesture can't stop the scroll. This one is always there and only acts while a press is held.
if (typeof document !== "undefined")
  document.addEventListener(
    "touchmove",
    (e) => {
      if (held && e.cancelable) e.preventDefault()
    },
    { passive: false },
  )

/** Start watching a touch press. Returns a function that drops it silently. */
export function startHold(down: Point & { pointerId: number }, h: Hold, ms: number): () => void {
  let state: "wait" | "held" | "over" = "wait"
  let last: Point = { clientX: down.clientX, clientY: down.clientY }
  const timer = window.setTimeout(() => {
    if (state !== "wait") return
    state = "held"
    held = true
    document.documentElement.classList.add("holding")
    h.onHold()
  }, ms)
  const finish = () => {
    if (state === "held") clickBlockUntil = performance.now() + 600
    if (state === "held") held = false
    state = "over"
    window.clearTimeout(timer)
    document.documentElement.classList.remove("holding")
    window.removeEventListener("pointermove", pmove, true)
    window.removeEventListener("pointerup", pup, true)
    window.removeEventListener("pointercancel", pcancel, true)
    window.removeEventListener("touchmove", tmove, true)
    window.removeEventListener("touchend", tend, true)
    window.removeEventListener("touchcancel", tcancel, true)
    document.removeEventListener("contextmenu", prevent, true)
    document.removeEventListener("selectstart", prevent, true)
  }
  const moved = (p: Point) => {
    last = { clientX: p.clientX, clientY: p.clientY }
    if (state === "wait") {
      if (!beyondSlop(p.clientX - down.clientX, p.clientY - down.clientY)) return
      finish()
      h.onAbort?.()
    } else if (state === "held") h.onMove?.(last)
  }
  const lifted = (p: Point) => {
    const was = state
    finish()
    if (was === "held") h.onDrop?.(p)
    else if (was === "wait") h.onTap?.(p)
  }
  const aborted = () => {
    if (state === "over") return
    finish()
    h.onAbort?.()
  }
  const mine = (e: PointerEvent) => e.pointerId === down.pointerId
  const pmove = (e: PointerEvent) => mine(e) && moved(e)
  const pup = (e: PointerEvent) => mine(e) && lifted(e)
  // Once held, a pointercancel (the browser claiming the touch) is not the end: touch events carry on.
  const pcancel = (e: PointerEvent) => mine(e) && state === "wait" && aborted()
  const tmove = (e: TouchEvent) => e.touches[0] && moved(e.touches[0])
  const tend = (e: TouchEvent) => {
    if (e.touches.length === 0) lifted(e.changedTouches[0] ?? last)
  }
  const tcancel = () => aborted()
  const prevent = (e: Event) => e.preventDefault()
  window.addEventListener("pointermove", pmove, true)
  window.addEventListener("pointerup", pup, true)
  window.addEventListener("pointercancel", pcancel, true)
  window.addEventListener("touchmove", tmove, true)
  window.addEventListener("touchend", tend, true)
  window.addEventListener("touchcancel", tcancel, true)
  document.addEventListener("contextmenu", prevent, true)
  document.addEventListener("selectstart", prevent, true)
  return aborted
}
