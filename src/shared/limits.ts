/**
 * Numeric limits on what a command may set. The reducer enforces them; the MCP input schemas
 * and the client's inputs read the same constants, so every boundary refuses the same values.
 */

/** Weekly hours (the weekly target, an aim's weekly goal): 0 to the hours in a week. */
export const WEEK_HOURS = { min: 0, max: 168 } as const

/** A task's estimate (durationMinutes), in minutes: up to one day. */
export const ESTIMATE_MINUTES = { min: 1, max: 1440 } as const

/** A planned start time (startMinute), minutes after midnight. */
export const START_MINUTE = { min: 0, max: 1439 } as const

/** The first hour shown on the calendar (dayStartHour). */
export const DAY_START_HOUR = { min: 0, max: 23 } as const

/** Repeat weekdays, 0 = Monday … 6 = Sunday. */
export const WEEKDAY = { min: 0, max: 6 } as const

export const inRange = (v: number, r: { readonly min: number; readonly max: number }) => Number.isFinite(v) && v >= r.min && v <= r.max

export const hoursMessage = `Hours must be between ${WEEK_HOURS.min} and ${WEEK_HOURS.max}.`
