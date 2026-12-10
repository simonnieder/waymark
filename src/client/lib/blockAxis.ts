import { addDays, dayStart } from "../../shared/dates.ts"
import type { ReviewBlock } from "../../shared/review.ts"

/** The time axis of the Review's block chart. */

/** Wall-clock hour of `ts` on `day`, 0–24. The next midnight is 24, so a block ending there reaches the edge. */
export function clockHour(ts: number, day: string): number {
  if (ts >= dayStart(addDays(day, 1))) return 24
  const d = new Date(ts)
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600
}

/**
 * The hours the axis covers: from an hour before the week's earliest block to an hour after its
 * latest, on whole hours, at least six hours wide. An empty week shows from the calendar's start hour.
 */
export function hourSpan(blocks: ReadonlyArray<Pick<ReviewBlock, "day" | "start" | "end">>, fallbackStart: number): [number, number] {
  if (!blocks.length) {
    const lo = Math.max(0, Math.min(14, fallbackStart))
    return [lo, lo + 10]
  }
  let lo = 24
  let hi = 0
  for (const b of blocks) {
    lo = Math.min(lo, clockHour(b.start, b.day))
    hi = Math.max(hi, clockHour(b.end, b.day))
  }
  lo = Math.max(0, Math.floor(lo) - 1)
  hi = Math.min(24, Math.ceil(hi) + 1)
  while (hi - lo < 6) {
    if (lo > 0) lo--
    if (hi - lo < 6 && hi < 24) hi++
  }
  return [lo, hi]
}

