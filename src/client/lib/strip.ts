import { label } from "../../shared/dates.ts"

/**
 * The week overview's day strip: one long row of day columns that scrolls sideways. Only the
 * columns near the viewport are mounted, so the strip can span years without cost.
 */

/** Days before and after the anchor day the strip reaches. */
export const STRIP_BACK = 3 * 365
export const STRIP_AHEAD = 3 * 365
/** Gap between columns, px (matches the old grid gap). */
export const STRIP_GAP = 14
const MIN_COL = 300
/** Below this width the strip shows one column with the next one peeking in. */
const PHONE = 600

export interface StripLayout {
  colW: number
  /** Column width plus gap: the distance from one column's left edge to the next. */
  stride: number
  /** Columns of past context to the left of the day the strip scrolls to. */
  lead: number
}

/** Column width for a strip `width` px wide: up to seven columns fill it; a phone shows one and a peek. */
export function stripLayout(width: number, gap = STRIP_GAP): StripLayout {
  const w = Math.max(0, width)
  if (w < PHONE) {
    const colW = Math.max(140, Math.round(w * 0.82))
    return { colW, stride: colW + gap, lead: 0 }
  }
  const n = Math.max(1, Math.min(7, Math.floor((w + gap) / (MIN_COL + gap))))
  const colW = (w - gap * (n - 1)) / n
  return { colW, stride: colW + gap, lead: n >= 3 ? 1 : 0 }
}

/** Columns at least partly inside [scrollLeft, scrollLeft + width), as inclusive indexes. */
export function visibleSpan(scrollLeft: number, width: number, stride: number, total: number): { first: number; last: number } {
  if (stride <= 0 || total <= 0) return { first: 0, last: 0 }
  const clamp = (i: number) => Math.max(0, Math.min(total - 1, i))
  const first = clamp(Math.floor(scrollLeft / stride))
  // The trailing gap of a column is not the column; a sliver under 1px does not count either.
  const last = clamp(Math.ceil((scrollLeft + width - 1) / stride) - 1)
  return { first, last: Math.max(first, last) }
}

/**
 * The columns to mount: the visible ones plus `overscan` on each side, widened to whole
 * weeks of the strip so small scrolls do not change the set.
 */
export function mountWindow(first: number, last: number, total: number, overscan = 7): { from: number; to: number } {
  const from = Math.max(0, Math.floor((first - overscan) / 7) * 7)
  const to = Math.min(total - 1, Math.ceil((last + overscan + 1) / 7) * 7 - 1)
  return { from, to }
}

/** Where to scroll so `index` has `lead` days of context to its left. */
export const scrollFor = (index: number, stride: number, lead = 1) => Math.max(0, (index - lead) * stride)

/** "December 2026", "November – December 2026" or "December 2026 – January 2027". */
export function monthSpanLabel(first: string, last: string): string {
  if (first.slice(0, 7) === last.slice(0, 7)) return label.monthYear(first)
  if (first.slice(0, 4) === last.slice(0, 4)) return `${label.month(first)} – ${label.monthYear(last)}`
  return `${label.monthYear(first)} – ${label.monthYear(last)}`
}
