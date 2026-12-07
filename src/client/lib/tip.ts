/**
 * Where a tooltip goes. Pure so it can be tested: the target's box, the tip's size and the viewport in,
 * a top-left corner and the side it ended up on out.
 *
 * The tip never overlaps its target: it tries the preferred side, then the others, and only clamps along
 * the edge it sits on, so it stays inside the viewport without sliding over what the pointer is on.
 */

export type TipSide = "top" | "bottom" | "right" | "left"

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface TipPlacement {
  x: number
  y: number
  side: TipSide
}

/** Space between the target and the tip. */
export const TIP_GAP = 8
/** Space kept between the tip and the viewport edge. */
export const TIP_MARGIN = 6

const ORDER: Record<TipSide, readonly TipSide[]> = {
  top: ["top", "bottom", "right", "left"],
  bottom: ["bottom", "top", "right", "left"],
  right: ["right", "left", "top", "bottom"],
  left: ["left", "right", "top", "bottom"],
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)))

export function placeTip(target: Box, tip: { width: number; height: number }, view: { width: number; height: number }, prefer: TipSide = "top"): TipPlacement {
  const right = target.left + target.width
  const bottom = target.top + target.height
  const fits: Record<TipSide, boolean> = {
    top: target.top - TIP_GAP - tip.height >= TIP_MARGIN,
    bottom: bottom + TIP_GAP + tip.height <= view.height - TIP_MARGIN,
    right: right + TIP_GAP + tip.width <= view.width - TIP_MARGIN,
    left: target.left - TIP_GAP - tip.width >= TIP_MARGIN,
  }
  // Nothing fits (a target taller and wider than the room around it): fall back to the preferred side.
  const side = ORDER[prefer].find((s) => fits[s]) ?? prefer
  const cx = clamp(target.left + target.width / 2 - tip.width / 2, TIP_MARGIN, view.width - TIP_MARGIN - tip.width)
  // A target that runs off the top or bottom of the screen: centre on the part that is visible.
  const visTop = Math.max(target.top, 0)
  const visBottom = Math.min(bottom, view.height)
  const cy = clamp((visTop + visBottom) / 2 - tip.height / 2, TIP_MARGIN, view.height - TIP_MARGIN - tip.height)
  switch (side) {
    case "top":
      return { x: cx, y: target.top - TIP_GAP - tip.height, side }
    case "bottom":
      return { x: cx, y: bottom + TIP_GAP, side }
    case "right":
      return { x: right + TIP_GAP, y: cy, side }
    case "left":
      return { x: target.left - TIP_GAP - tip.width, y: cy, side }
  }
}
