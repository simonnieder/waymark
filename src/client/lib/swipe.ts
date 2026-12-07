/** Swipe-left-to-reveal for task rows on touch screens. Pure, so it can be tested. */

/** Width of the revealed delete button, px. */
export const SWIPE_W = 84

/**
 * Decide what a touch drag is once it has moved a little:
 * "swipe" when clearly horizontal, "scroll" when vertical, null while still undecided.
 */
export function swipeIntent(dx: number, dy: number, slop = 8): "swipe" | "scroll" | null {
  if (Math.abs(dx) < slop && Math.abs(dy) < slop) return null
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? "swipe" : "scroll"
}

/** Row offset while dragging: only leftwards, with rubber-banding past the button width. */
export function swipeOffset(dx: number, wasOpen: boolean): number {
  const x = Math.min(0, dx + (wasOpen ? -SWIPE_W : 0))
  if (x >= -SWIPE_W) return x
  return -SWIPE_W - (-x - SWIPE_W) * 0.3
}

/** On release: stay open past half the button width, or on a quick flick left. */
export function swipeSettles(offset: number, velocity = 0): boolean {
  if (velocity < -0.5) return true
  if (velocity > 0.5) return false
  return offset <= -SWIPE_W / 2
}

/** Toast text after a delete. */
export function deletedMessage(title: string, scope: "this" | "future" | "all" = "this"): string {
  const t = `“${title.length > 40 ? `${title.slice(0, 39)}…` : title}”`
  if (scope === "future") return `Deleted ${t} and later repeats`
  if (scope === "all") return `Deleted every ${t} repeat`
  return `Deleted ${t}`
}
