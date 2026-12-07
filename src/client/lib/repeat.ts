import { addDays, weekdayIndex } from "../../shared/dates.ts"
import type { RecurrenceRule } from "../../shared/domain.ts"
import { matches, seriesStart } from "../../shared/recurrence.ts"

/** The repeat menu's choices, mapped to and from the server's RecurrenceRule. */
export type Preset = "never" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "custom"

export const PRESETS: ReadonlyArray<[Preset, string]> = [
  ["never", "Never"],
  ["daily", "Every day"],
  ["weekdays", "Weekdays"],
  ["weekly", "Every week"],
  ["monthly", "Every month"],
  ["yearly", "Every year"],
  ["custom", "Custom"],
]

/** RecurrenceRuleInput without `start`: the server starts it on the task's day. */
export interface RuleDraft {
  freq: RecurrenceRule["freq"]
  interval: number
  weekdays?: number[]
  until?: string | null
}

const WEEKDAYS = [0, 1, 2, 3, 4]
const isWeekdays = (w: readonly number[] | undefined) => !!w && [...w].sort().join() === WEEKDAYS.join()

export function presetOf(rule: RuleDraft | RecurrenceRule | null | undefined): Preset {
  if (!rule) return "never"
  if ((rule.interval || 1) !== 1) return "custom"
  switch (rule.freq) {
    case "daily":
      return "daily"
    case "weekly":
      return isWeekdays(rule.weekdays) ? "weekdays" : "weekly"
    case "monthly":
      return "monthly"
    case "yearly":
      return "yearly"
  }
}

/**
 * The rule a preset stands for. `day` is the task's day (the series start); `prev` is the
 * current rule, so switching keeps its end date and, where it fits, its weekdays.
 */
export function ruleForPreset(preset: Preset, day: string, prev: RuleDraft | RecurrenceRule | null | undefined): RuleDraft | null {
  const until = prev?.until ?? null
  const own = [weekdayIndex(day)]
  const prevDays = prev?.freq === "weekly" && prev.weekdays?.length && !isWeekdays(prev.weekdays) ? [...prev.weekdays] : own
  switch (preset) {
    case "never":
      return null
    case "daily":
      return { freq: "daily", interval: 1, until }
    case "weekdays":
      return { freq: "weekly", interval: 1, weekdays: [...WEEKDAYS], until }
    case "weekly":
      return { freq: "weekly", interval: 1, weekdays: prevDays, until }
    case "monthly":
      return { freq: "monthly", interval: 1, until }
    case "yearly":
      return { freq: "yearly", interval: 1, until }
    case "custom": {
      if (prev && (prev.interval || 1) > 1) return { ...draftOf(prev) }
      const freq = prev?.freq ?? "daily"
      return { freq, interval: 2, ...(freq === "weekly" ? { weekdays: prev?.weekdays?.length ? [...prev.weekdays] : own } : {}), until }
    }
  }
}

export function draftOf(rule: RuleDraft | RecurrenceRule): RuleDraft {
  return {
    freq: rule.freq,
    interval: Math.max(1, Math.floor(rule.interval || 1)),
    ...(rule.freq === "weekly" && rule.weekdays?.length ? { weekdays: [...rule.weekdays].sort() } : {}),
    until: rule.until ?? null,
  }
}

/** Toggle one weekday, never leaving the set empty. */
export function toggleWeekday(days: readonly number[], d: number): number[] {
  const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d]
  return next.length ? next.sort() : [...days]
}

export const sameDraft = (a: RuleDraft | null, b: RuleDraft | null) => JSON.stringify(a && draftOf(a)) === JSON.stringify(b && draftOf(b))

/**
 * The next `n` days the rule lands on, from `from` (inclusive), leaving out `skipped` days the
 * server won't re-create. Looks at most ~11 years ahead.
 */
export function nextOccurrences(rule: RecurrenceRule, from: string, n = 3, skipped: readonly string[] = []): string[] {
  const out: string[] = []
  let d = from < rule.start ? rule.start : from
  for (let i = 0; i < 4000 && out.length < n; i++, d = addDays(d, 1)) {
    if (rule.until && d > rule.until) break
    if (matches(rule, d) && !skipped.includes(d)) out.push(d)
  }
  return out
}

/**
 * What the repeat editor previews: the rule the server will store and the days it will skip.
 * Mirrors SetRecurrence: an existing series keeps its start (see seriesStart), and a changed
 * rule re-plans the future, so only an unchanged rule keeps its skipped days.
 */
export function previewRule(o: {
  draft: RuleDraft
  /** The series as it is now, if the task already repeats. */
  series?: { rule: RecurrenceRule; skipped: readonly string[] } | null
  /** The task's day once saved (null: on a later list). */
  taskDay: string | null
  /** The day a recurring copy is moving away from in the same save (that day gets skipped). */
  movedFrom?: string | null
  today: string
}): { rule: RecurrenceRule; skipped: readonly string[] } {
  const { draft, series, taskDay, movedFrom, today } = o
  if (series && sameDraft(draft, draftOf(series.rule))) {
    const left = movedFrom && movedFrom !== taskDay ? [movedFrom] : []
    return { rule: series.rule, skipped: [...series.skipped, ...left] }
  }
  const start = seriesStart({ taskDay, current: series?.rule.start, today })
  return { rule: { ...draftOf(draft), start }, skipped: [] }
}
