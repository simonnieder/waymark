import { addDays, startOfWeek, toDay } from "../../shared/dates.ts"
import { isoWeekKey, parseIsoWeek, type ReviewAim, type WeekStats } from "../../shared/review.ts"
import { setDay, setOverlay, view } from "../state.ts"
import { NO_AIM } from "../words.ts"
import { createStore, useStore } from "./createStore.ts"

/**
 * The Review screen's week and its URL. The week lives in the hash as `#/review/2026-W49`,
 * so a reload or a bookmark reopens it and the back button steps through the weeks visited.
 */

const HASH = /^#\/review(?:\/([0-9]{4}-W[0-9]{1,2}))?\/?$/i

/** Monday of the week in a review hash; the current week for a bare `#/review`; null for other hashes. */
export function weekFromHash(hash: string, today = toDay()): string | null {
  const m = HASH.exec(hash)
  if (!m) return null
  const week = m[1] ? parseIsoWeek(m[1]) : null
  const now = startOfWeek(today)
  return week && week <= now ? week : now
}

export const reviewHashFor = (weekStart: string) => `#/review/${isoWeekKey(weekStart)}`

const store = createStore<string>(weekFromHash(typeof location === "undefined" ? "" : location.hash) ?? startOfWeek(toDay()))
export const useReviewWeek = () => useStore(store)

/** Show `week` (any day of it). Never past the current week. */
export function setReviewWeek(day: string) {
  const now = startOfWeek(toDay())
  const week = startOfWeek(day) > now ? now : startOfWeek(day)
  store.set(week)
  writeHash(week)
}

export const pageReviewWeek = (n: number) => setReviewWeek(addDays(store.get(), 7 * n))

export function openReview(day = toDay()) {
  setOverlay("review")
  setReviewWeek(day)
}

/** Close the loop: open the week overview on the week after the reviewed one. */
export function planNextWeek() {
  setDay(addDays(store.get(), 7))
  setOverlay("week")
}

function writeHash(week: string) {
  if (typeof location === "undefined" || view.get().overlay !== "review") return
  const next = reviewHashFor(week)
  if (location.hash !== next) location.hash = next
}

let wired = false
/** Keep overlay, week and hash in step. Called once by the Review view's module. */
export function wireReviewHash() {
  if (wired || typeof window === "undefined") return
  wired = true
  if (weekFromHash(location.hash)) setOverlay("review")
  window.addEventListener("hashchange", () => {
    const week = weekFromHash(location.hash)
    if (week) {
      store.set(week)
      if (view.get().overlay !== "review") setOverlay("review")
    } else if (view.get().overlay === "review") setOverlay(null)
  })
  let prev = view.get().overlay
  view.subscribe(() => {
    const o = view.get().overlay
    if (o === prev) return
    const was = prev
    prev = o
    if (o === "review") writeHash(store.get())
    else if (was === "review" && HASH.test(location.hash)) history.pushState(null, "", location.pathname + location.search)
  })
}

// ---- Chart groups ------------------------------------------------------------------------------

/** Aims get their own color; past this many in one week, the smallest fold into Other (never a 9th hue). */
export const MAX_AIM_HUES = 7
export const OTHER_COLOR = "var(--rv-other)"

export interface AimGroup {
  /** Quest id, or "" for Other. */
  key: string
  name: string
  color: string
  /** Quest ids folded into this group (Other only). */
  folded: string[]
}

/** Chart groups for a week: the biggest aims (this week, then last) in their colors, then Other. */
export function aimGroups(stats: Pick<WeekStats, "perAim">): { groups: AimGroup[]; groupOf: (questId: string | null) => string } {
  const aims = stats.perAim.filter((a): a is ReviewAim & { questId: string } => a.questId !== null)
  const keep = aims.slice(0, MAX_AIM_HUES)
  const folded = aims.slice(MAX_AIM_HUES).map((a) => a.questId)
  const kept = new Set(keep.map((a) => a.questId))
  const groups: AimGroup[] = keep.map((a) => ({ key: a.questId, name: a.title, color: a.color, folded: [] }))
  groups.push({ key: "", name: NO_AIM, color: OTHER_COLOR, folded })
  return { groups, groupOf: (id) => (id && kept.has(id) ? id : "") }
}

/** Hours with one decimal and a thin unit: "18.2 h". */
export const h1 = (ms: number) => `${(Math.round(ms / 360_000) / 10).toFixed(1)} h`

/** A friendly upper bound for an axis: 1, 2, 4, 5, 10, 15, 20, 25, 30, 40, 50 … hours. */
export function niceHours(maxMs: number): { max: number; step: number } {
  const h = Math.max(1, maxMs / 3_600_000)
  const steps = [0.5, 1, 2, 5, 10, 20, 25, 50]
  const step = steps.find((s) => h / s <= 5) ?? 50
  return { max: Math.ceil(h / step) * step * 3_600_000, step: step * 3_600_000 }
}
