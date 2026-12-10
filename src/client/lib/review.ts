import { addDays, startOfWeek, toDay } from "../../shared/dates.ts"
import { isoWeekKey, parseIsoWeek } from "../../shared/review.ts"
import { setDay, setOverlay, view } from "../state.ts"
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
