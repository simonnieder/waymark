import { addDays, addMonths, diffDays, parseDay, startOfWeek, weekdayIndex } from "./dates.ts"
import type { RecurrenceRule } from "./domain.ts"

export function matches(rule: RecurrenceRule, day: string): boolean {
  if (day < rule.start) return false
  if (rule.until && day > rule.until) return false
  const interval = Math.max(1, Math.floor(rule.interval || 1))
  switch (rule.freq) {
    case "daily":
      return diffDays(rule.start, day) % interval === 0
    case "weekly": {
      const weeks = Math.round(diffDays(startOfWeek(rule.start), startOfWeek(day)) / 7)
      if (weeks % interval !== 0) return false
      const wds = rule.weekdays?.length ? rule.weekdays : [weekdayIndex(rule.start)]
      return wds.includes(weekdayIndex(day))
    }
    case "monthly": {
      const a = parseDay(rule.start)
      const b = parseDay(day)
      const months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth()
      return months % interval === 0 && addMonths(rule.start, months) === day
    }
    case "yearly": {
      const years = parseDay(day).getFullYear() - parseDay(rule.start).getFullYear()
      return years % interval === 0 && addMonths(rule.start, years * 12) === day
    }
  }
}

export function occurrencesBetween(rule: RecurrenceRule, from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from < rule.start ? rule.start : from; d <= to; d = addDays(d, 1)) {
    if (matches(rule, d)) out.push(d)
  }
  return out
}

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

export function describe(rule: RecurrenceRule | null | undefined): string {
  if (!rule) return "Does not repeat"
  const n = Math.max(1, rule.interval || 1)
  const unit = { daily: "day", weekly: "week", monthly: "month", yearly: "year" }[rule.freq]
  let s = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`
  if (rule.freq === "weekly" && rule.weekdays?.length) {
    const sorted = [...rule.weekdays].sort()
    if (sorted.join() === "0,1,2,3,4") s = n === 1 ? "Every weekday" : `${s} on weekdays`
    else s += ` on ${sorted.map((i) => WD[i]).join(", ")}`
  }
  if (rule.until) s += `, until ${rule.until}`
  return s
}

/**
 * Where a series starts when a task is made to repeat (SetRecurrence). An explicit start wins.
 * An existing series keeps its start, so changing the rule from any copy never moves the
 * series forward and drops the days in between; only a task that sits before that start
 * (moved there) pulls it back to its own day. A new series starts on the task's day, or
 * today for a task on a later list.
 */
export function seriesStart(o: { explicit?: string | null; taskDay: string | null; current?: string | null; today: string }): string {
  if (o.explicit) return o.explicit
  if (o.current) return o.taskDay && o.taskDay < o.current ? o.taskDay : o.current
  return o.taskDay ?? o.today
}
