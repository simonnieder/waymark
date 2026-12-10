import type { Entry } from "../../shared/domain.ts"
import { formatDuration, toDay } from "../../shared/dates.ts"

/** Pure helpers for managing aims in the aims view: ordering, totals and the completion line. */

/** Move one id by `delta` places. null when it can't move (already at that end, or unknown). */
export function shiftId(ids: readonly string[], id: string, delta: number): string[] | null {
  const i = ids.indexOf(id)
  const j = i + delta
  if (i < 0 || j < 0 || j >= ids.length || delta === 0) return null
  const out = ids.filter((x) => x !== id)
  out.splice(j, 0, id)
  return out
}

/** Place `id` at `index` (an index into the list without it). null when nothing changes. */
export function placeId(ids: readonly string[], id: string, index: number): string[] | null {
  const i = ids.indexOf(id)
  if (i < 0) return null
  const out = ids.filter((x) => x !== id)
  const j = Math.max(0, Math.min(out.length, index))
  out.splice(j, 0, id)
  return out.every((x, k) => x === ids[k]) ? null : out
}

/**
 * Where a dragged row lands: the index (among the other rows) whose midpoint is below
 * the pointer. `mids` are the vertical midpoints of the rows in order, excluding the dragged one.
 */
export function dropIndex(mids: readonly number[], y: number): number {
  const i = mids.findIndex((m) => y < m)
  return i < 0 ? mids.length : i
}

export interface AimTotal {
  ms: number
  /** Distinct calendar days with time on this aim. */
  days: number
  first: number | null
  last: number | null
}

/** Everything ever logged on an aim. */
export function aimTotal(entries: readonly Entry[], questId: string): AimTotal {
  let ms = 0
  let first: number | null = null
  let last: number | null = null
  const days = new Set<string>()
  for (const e of entries) {
    if (e.questId !== questId) continue
    ms += e.end - e.start
    days.add(toDay(new Date(e.start)))
    if (first === null || e.start < first) first = e.start
    if (last === null || e.end > last) last = e.end
  }
  return { ms, days: days.size, first, last }
}

/** The small line shown when an aim is completed. Calm, factual, one sentence. */
export function completionLine(title: string, t: Pick<AimTotal, "ms" | "days">): string {
  if (t.ms < 60_000) return `“${title}” is complete.`
  const days = t.days === 1 ? "one day" : `${t.days} days`
  return `“${title}” is complete. ${formatDuration(t.ms)} over ${days}.`
}

/** Icons offered in the editor. The first keeps the dot-matrix glyph. */
export const AIM_ICONS = ["◆", "✦", "●", "▲", "■", "★", "♪", "✎", "⚑", "☼", "☾", "♥", "⌘", "∑", "λ", "π"] as const

/** A custom icon is a single grapheme: an emoji or a symbol. Returns the cleaned icon or null. */
export function cleanIcon(input: string): string | null {
  const s = input.trim()
  if (!s) return null
  const seg = typeof Intl !== "undefined" && "Segmenter" in Intl ? [...new Intl.Segmenter().segment(s)].map((x) => x.segment) : [...s]
  return seg.length === 1 ? seg[0]! : null
}
