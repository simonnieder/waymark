import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect, Schema } from "effect"
import { Quest as QuestSchema } from "../src/shared/domain.ts"
import type { Entry, Quest, Task, Workspace } from "../src/shared/domain.ts"
import { isoWeekKey, liveEntries, parseIsoWeek, reviewHeadline, weekStats, type ReviewSource } from "../src/shared/review.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { Planner } from "../src/server/planner.ts"
import { MIN, T0, TODAY, exec, withPlanner, ws } from "./helpers.ts"

const H = 60 * MIN
const at = (day: string, h: number, m = 0) => {
  const [y, mo, d] = day.split("-").map(Number)
  return new Date(y, mo - 1, d, h, m).getTime()
}
let n = 0
const entry = (questId: string | null, day: string, h: number, mins: number, title = "Work"): Entry => ({
  id: `e${++n}`,
  taskId: null,
  questId,
  title,
  start: at(day, h),
  end: at(day, h) + mins * MIN,
})
const quest = (id: string, title: string, color: string): Quest => ({
  id, title, description: "", color, icon: "", status: "active", order: 0, createdAt: 0, completedAt: null,
})
const task = (id: string, day: string, done: boolean, doneAt: number | null): Task => ({
  id, title: id, notes: "", questId: null, day, startMinute: null, durationMinutes: null, done, doneAt, order: 0, createdAt: 0, seriesId: null,
})

// Week of Mon 30 Nov – Sun 6 Dec 2026; the week before starts Mon 23 Nov.
const src = (extra: Partial<ReviewSource> = {}): ReviewSource => ({
  entries: [
    entry("q1", "2026-11-24", 9, 120), // last week: 2h q1
    entry(null, "2026-11-25", 9, 60), // last week: 1h other
    entry("q1", "2026-11-30", 9, 90), // Mon 1.5h q1
    entry("q2", "2026-11-30", 14, 30), // Mon 0.5h q2
    entry("q1", "2026-12-01", 22, 180, "Late"), // Tue 22:00 → Wed 01:00, split over midnight
    entry(null, "2026-12-02", 8, 10), // Wed 10m other (not an active day by itself... but Wed has 1h from Tue)
  ],
  tasks: [
    task("a", "2026-11-30", true, at("2026-12-01", 12)),
    task("b", "2026-11-20", true, at("2026-12-02", 9)), // scheduled earlier, finished this week
    task("c", "2026-12-03", false, null),
    task("d", "2026-12-04", true, at("2026-12-09", 9)), // finished next week
  ],
  quests: [quest("q1", "discrmath", "#d4e157"), quest("q2", "ase", "#29b6f6")],
  timer: null,
  settings: { weeklyTargetHours: 4 },
  ...extra,
})

test("weekStats: totals, aim share, per-day split over midnight, target day", () => {
  const s = weekStats(src(), "2026-12-02", at("2026-12-02", 12), "2026-12-02")
  assert.equal(s.weekStart, "2026-11-30")
  assert.equal(s.weekEnd, "2026-12-06")
  assert.equal(s.current, true)
  assert.equal(s.totalMs, (90 + 30 + 180 + 10) * MIN)
  assert.equal(s.aimMs, 300 * MIN)
  assert.equal(s.otherMs, 10 * MIN)
  assert.equal(Math.round(s.aimShare * 1000), Math.round((300 / 310) * 1000))
  assert.deepEqual(s.days.slice(0, 3).map((d) => d.ms / MIN), [120, 120, 70])
  assert.equal(s.days[2].byAim.q1, 60 * MIN)
  assert.equal(s.days[2].byAim[""], 10 * MIN)
  // 4h target on aims: Mon 2h, Tue +2h → reached Tuesday.
  assert.equal(s.targetMs, 4 * H)
  assert.equal(s.targetSource, "settings")
  assert.equal(s.targetHitDay, "2026-12-01")
  assert.equal(s.prevTotalMs, 3 * H)
  assert.equal(s.prevAimMs, 2 * H)
  // Longest block is the late one, clipped to Tuesday (22:00–24:00).
  assert.equal(s.longest?.title, "Late")
  assert.equal(s.longest?.ms, 2 * H)
  assert.equal(s.blockCount, 5)
})

test("weekStats: hours per aim with last week, Other last; heat by weekday and hour", () => {
  const s = weekStats(src(), "2026-12-02", at("2026-12-02", 12), "2026-12-02")
  assert.deepEqual(
    s.perAim.map((a) => [a.questId, a.ms / MIN, a.prevMs / MIN]),
    [["q1", 270, 120], ["q2", 30, 0], [null, 10, 60]],
  )
  assert.equal(s.heat[0][9], 60 * MIN)
  assert.equal(s.heat[0][10], 30 * MIN)
  assert.equal(s.heat[1][22], 60 * MIN)
  assert.equal(s.heat[1][23], 60 * MIN)
  assert.equal(s.heat[2][0], 60 * MIN)
  assert.equal(s.heat.flat().reduce((a, b) => a + b, 0), s.totalMs)
})

test("weekStats: active days, streak, done/open tasks, trend with 4-week average", () => {
  const s = weekStats(src(), "2026-12-02", at("2026-12-02", 12), "2026-12-02")
  assert.equal(s.activeDays, 3) // Mon, Tue, Wed (1h10m)
  assert.equal(s.streak, 3)
  assert.deepEqual(s.done.map((t) => t.id), ["a", "b"])
  assert.deepEqual(s.open.map((t) => t.id), ["c"])
  assert.equal(s.trend.length, 12)
  assert.equal(s.trend[11].weekStart, "2026-11-30")
  assert.equal(s.trend[10].ms, 3 * H)
  assert.equal(s.avg4Ms, (3 * H + s.totalMs) / 4)
  assert.equal(s.trend[11].avg4Ms, s.avg4Ms)
})

test("weekStats: today without time yet doesn't break the streak; the running timer counts", () => {
  const base = src()
  const thu = weekStats(base, "2026-12-03", at("2026-12-03", 8), "2026-12-03")
  assert.equal(thu.streak, 3)
  const timer = { taskId: "c", start: at("2026-12-03", 8) }
  const live = weekStats({ ...base, timer }, "2026-12-03", at("2026-12-03", 9), "2026-12-03")
  assert.equal(live.totalMs, thu.totalMs + H)
  assert.equal(live.streak, 4)
  assert.equal(liveEntries({ ...base, timer }, at("2026-12-03", 9)).length, base.entries.length + 1)
})

test("weekStats: a saved review's target wins over current settings", () => {
  const reviews = { "2026-11-30": { text: "ok", focusAimIds: [], updatedAt: 1, target: 10 } }
  const s = weekStats(src({ reviews }), "2026-12-05", at("2026-12-07", 9), "2026-12-07")
  assert.equal(s.current, false)
  assert.equal(s.targetMs, 10 * H)
  assert.equal(s.targetSource, "review")
  assert.equal(s.targetHitDay, null)
  assert.equal(s.review?.text, "ok")
})

test("reviewHeadline compares with the week before", () => {
  assert.equal(reviewHeadline({ totalMs: 18.2 * H, prevTotalMs: 14 * H, current: true }), "You logged 18.2 h this week, 4.2 h more than last.")
  assert.equal(reviewHeadline({ totalMs: 5 * H, prevTotalMs: 7.5 * H, current: false }), "You logged 5.0 h that week, 2.5 h less than the week before.")
  assert.equal(reviewHeadline({ totalMs: 5 * H, prevTotalMs: 0, current: true }), "You logged 5.0 h this week.")
  assert.equal(reviewHeadline({ totalMs: 0, prevTotalMs: 3 * H, current: true }), "Nothing logged this week yet.")
})

test("ISO week keys round-trip", () => {
  assert.equal(isoWeekKey("2026-12-02"), "2026-W49")
  assert.equal(isoWeekKey("2026-12-06"), "2026-W49")
  assert.equal(isoWeekKey("2027-01-01"), "2026-W53")
  assert.equal(isoWeekKey("2025-12-29"), "2026-W01")
  assert.equal(parseIsoWeek("2026-W49"), "2026-11-30")
  assert.equal(parseIsoWeek("2026-W01"), "2025-12-29")
  assert.equal(parseIsoWeek("2025-W53"), null)
  assert.equal(parseIsoWeek("nope"), null)
})

test("SetWeekReview: stores under the Monday, keeps the first target, validates aims, undoes, clears", () =>
  withPlanner(
    Effect.gen(function* () {
      const q = (yield* exec({ _tag: "AddQuest", title: "discrmath" })).createdId!
      yield* exec({ _tag: "UpdateSettings", patch: { weeklyTargetHours: 12 } })
      yield* exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "Solid week", focusAimIds: [q, q] })
      let w: Workspace = yield* ws
      assert.deepEqual(w.reviews?.["2026-11-30"], { text: "Solid week", focusAimIds: [q], updatedAt: T0, target: 12, goals: {} })

      // A past week keeps the target it saved first…
      yield* exec({ _tag: "SetWeekReview", weekStart: "2026-11-24", text: "Last week", focusAimIds: [] })
      // …while this week's review follows the target as it changes mid-week.
      yield* exec({ _tag: "UpdateSettings", patch: { weeklyTargetHours: 20 } })
      yield* exec({ _tag: "SetWeekReview", weekStart: "2026-11-23", text: "Last week, edited", focusAimIds: [] })
      w = yield* ws
      assert.equal(w.reviews?.["2026-11-23"].target, 12)
      assert.equal(w.reviews?.["2026-11-30"].target, 20)
      assert.equal((yield* Planner.Service.use((p) => p.weekReview("2026-11-23"))).weeklyTargetHours, 12)
      assert.equal((yield* Planner.Service.use((p) => p.weekReview(TODAY))).weeklyTargetHours, 20)

      const tooMany = yield* Effect.flip(exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "", focusAimIds: ["a", "b", "c", "d"] }))
      assert.equal(tooMany._tag, "Planner.InvalidCommand")
      const missing = yield* Effect.flip(exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "", focusAimIds: ["nope"] }))
      assert.equal(missing._tag, "Planner.QuestNotFound")

      yield* exec({ _tag: "Undo" })
      assert.equal((yield* ws).reviews?.["2026-11-23"].text, "Last week")

      yield* exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "  ", focusAimIds: [] })
      assert.equal((yield* ws).reviews?.["2026-11-30"], undefined)
    }),
  ))

test("A workspace saved before reviews existed still loads", () => {
  const w = emptyWorkspace()
  assert.equal("reviews" in w, false)
  const s = weekStats(w, TODAY, T0, TODAY)
  assert.equal(s.review, null)
  assert.equal(s.totalMs, 0)
})

test("weekStats: aim goals are live this week, kept from the saved review for a past week", () => {
  const goalQuests = [{ ...quest("q1", "discrmath", "#d4e157"), weeklyGoalHours: 6 }, quest("q2", "ase", "#29b6f6"), { ...quest("q3", "read", "#aaaaaa"), weeklyGoalHours: 2 }]
  const now = weekStats(src({ quests: goalQuests }), "2026-12-02", at("2026-12-02", 12), "2026-12-02")
  const goal = (s: typeof now, id: string) => s.perAim.find((a) => a.questId === id)?.goalMs
  assert.equal(goal(now, "q1"), 6 * H)
  assert.equal(goal(now, "q2"), null)
  // An aim with a goal shows up even with no time logged, so "0 of 2 h" can be read.
  assert.equal(now.perAim.find((a) => a.questId === "q3")?.ms, 0)
  assert.equal(goal(now, "q3"), 2 * H)

  const reviews = { "2026-11-30": { text: "", focusAimIds: ["q1"], updatedAt: 1, target: 4, goals: { q1: 3 } } }
  const past = weekStats(src({ quests: goalQuests, reviews }), "2026-12-02", at("2026-12-08", 9), "2026-12-08")
  assert.equal(goal(past, "q1"), 3 * H)
  assert.equal(past.perAim.some((a) => a.questId === "q3"), false)
  // This week ignores a stale snapshot and reads settings and goals live.
  const live = weekStats(src({ quests: goalQuests, reviews, settings: { weeklyTargetHours: 9 } }), "2026-12-02", at("2026-12-02", 12), "2026-12-02")
  assert.equal(live.targetMs, 9 * H)
  assert.equal(live.targetSource, "settings")
  assert.equal(goal(live, "q1"), 6 * H)
})

test("UpdateQuest sets and clears a weekly goal, validates it, snapshots into reviews, undoes", () =>
  withPlanner(
    Effect.gen(function* () {
      const q = (yield* exec({ _tag: "AddQuest", title: "discrmath" })).createdId!
      yield* exec({ _tag: "SetWeekReview", weekStart: "2026-11-23", text: "Past", focusAimIds: [] })
      yield* exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "Now", focusAimIds: [] })
      yield* exec({ _tag: "UpdateQuest", id: q, weeklyGoalHours: 6 })
      let w: Workspace = yield* ws
      assert.equal(w.quests[0].weeklyGoalHours, 6)
      assert.deepEqual(w.reviews?.["2026-11-30"].goals, { [q]: 6 })
      assert.deepEqual(w.reviews?.["2026-11-23"].goals, {})

      const bad = yield* Effect.flip(exec({ _tag: "UpdateQuest", id: q, weeklyGoalHours: -1 }))
      assert.equal(bad._tag, "Planner.InvalidCommand")

      const o = yield* Planner.Service.use((p) => p.overview)
      assert.deepEqual(o.aimGoals, [{ questId: q, title: "discrmath", goalHours: 6, weekHours: 0 }])

      yield* exec({ _tag: "UpdateQuest", id: q, weeklyGoalHours: null })
      w = yield* ws
      assert.equal("weeklyGoalHours" in w.quests[0], false)
      assert.deepEqual(w.reviews?.["2026-11-30"].goals, {})

      yield* exec({ _tag: "Undo" })
      assert.equal((yield* ws).quests[0].weeklyGoalHours, 6)
    }),
  ))

test("A quest saved before goals existed decodes", () => {
  const old = Schema.decodeUnknownSync(QuestSchema)(quest("q1", "discrmath", "#d4e157"))
  assert.equal("weeklyGoalHours" in old, false)
  assert.equal(Schema.decodeUnknownSync(QuestSchema)({ ...old, weeklyGoalHours: null }).weeklyGoalHours, null)
  const s = weekStats(src({ quests: [old] }), "2026-12-02", at("2026-12-02", 12), "2026-12-02")
  assert.equal(s.perAim[0].goalMs, null)
})
