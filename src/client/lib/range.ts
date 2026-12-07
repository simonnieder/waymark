import { addDays, diffDays } from "../../shared/dates.ts"

export interface DayRange {
  from: string
  to: string
}

/** The server materializes at most 400 days per read; stay under that. */
export const MAX_LOADED_DAYS = 360

/**
 * The window to load so [from, to] is covered: the current one grown to reach it, with some
 * slack. If that would get too long (the week strip scrolled far away), start over from the
 * requested days instead of growing forever.
 */
export function widenRange(cur: DayRange, from: string, to: string): DayRange {
  if (from >= cur.from && to <= cur.to) return cur
  const grown = { from: from < cur.from ? addDays(from, -14) : cur.from, to: to > cur.to ? addDays(to, 30) : cur.to }
  if (diffDays(grown.from, grown.to) <= MAX_LOADED_DAYS) return grown
  return { from: addDays(from, -14), to: addDays(to, 30) }
}
