import { addDays, diffDays, label, startOfWeek, weekDays } from "../../shared/dates.ts"

/** The week the ribbon (and the week overview) show: Monday–Sunday around the selected day. */
export const ribbonDays = (selected: string): string[] => weekDays(selected)

/** "This week", "Next week", "Last week", or "Week of 14 Dec". */
export function weekLabel(day: string, today: string): string {
  const diff = diffDays(startOfWeek(today), startOfWeek(day)) / 7
  if (diff === 0) return "This week"
  if (diff === 1) return "Next week"
  if (diff === -1) return "Last week"
  return `Week of ${label.dayMonth(startOfWeek(day))}`
}

/** Same weekday, `n` weeks away. */
export const pageWeek = (day: string, n: number) => addDays(day, 7 * n)
