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

/** Page the week strip: back lands on the Sunday just before, forward on the Monday just after. */
export const pageWeek = (day: string, n: number) => {
  const mon = startOfWeek(day)
  return n < 0 ? addDays(mon, 7 * (n + 1) - 1) : addDays(mon, 7 * n)
}
