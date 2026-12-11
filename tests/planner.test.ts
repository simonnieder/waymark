import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { addDays } from "../src/shared/dates.ts"
import type { Task } from "../src/shared/domain.ts"
import { Planner } from "../src/server/planner.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { entriesOverlapping, questList } from "../src/server/queries.ts"
import { MIN, T0, TODAY, exec, withPlanner, ws } from "./helpers.ts"

const titlesOn = (tasks: ReadonlyArray<Task>, day: string | null) =>
  tasks.filter((t) => t.day === day).sort((a, b) => a.order - b.order).map((t) => t.title)

const addTask = (title: string, extra: Record<string, unknown> = {}) =>
  Effect.map(exec({ _tag: "AddTask", title, day: TODAY, ...extra }), (r) => r.createdId!)

test("ordering: bottom by default, beforeId, top setting, MoveTask", () =>
  withPlanner(
    Effect.gen(function* () {
      const a = yield* addTask("A")
      const c = yield* addTask("C")
      yield* addTask("B", { beforeId: c })
      yield* addTask("Z", { beforeId: a })
      assert.deepEqual(titlesOn((yield* ws).tasks, TODAY), ["Z", "A", "B", "C"])

      yield* exec({ _tag: "UpdateSettings", patch: { newTaskPosition: "top" } })
      yield* addTask("Top")
      assert.deepEqual(titlesOn((yield* ws).tasks, TODAY), ["Top", "Z", "A", "B", "C"])

      yield* exec({ _tag: "MoveTask", id: c, day: TODAY, beforeId: a })
      assert.deepEqual(titlesOn((yield* ws).tasks, TODAY), ["Top", "Z", "C", "A", "B"])

      yield* exec({ _tag: "MoveTask", id: a, day: null })
      const w = yield* ws
      assert.deepEqual(titlesOn(w.tasks, null), ["A"])
      assert.deepEqual(titlesOn(w.tasks, TODAY), ["Top", "Z", "C", "B"])

      // Repeated inserts at the same spot keep a strict order (renormalizes when gaps get tiny).
      for (let i = 0; i < 60; i++) yield* addTask(`n${i}`, { beforeId: c })
      const orders = (yield* ws).tasks.filter((t) => t.day === TODAY).map((t) => t.order)
      assert.equal(new Set(orders).size, orders.length)

      const err = yield* Effect.flip(exec({ _tag: "MoveTask", id: c, day: addDays(TODAY, 1), beforeId: a }))
      assert.equal(err._tag, "Planner.InvalidCommand", "beforeId must be in the target day's list")
    }),
  ))

test("timer: start/stop logs entries with the task's quest; short runs dropped; completing stops it", () =>
  withPlanner(
    Effect.gen(function* () {
      const quest = (yield* exec({ _tag: "AddQuest", title: "Q" })).createdId!
      const a = yield* addTask("A", { questId: quest })
      const b = yield* addTask("B")

      yield* exec({ _tag: "StartTimer", taskId: a })
      yield* TestClock.adjust("25 minutes")
      yield* exec({ _tag: "StartTimer", taskId: b }) // switches: logs A
      let w = yield* ws
      assert.equal(w.timer?.taskId, b)
      assert.equal(w.entries.length, 1)
      assert.deepEqual(
        { taskId: w.entries[0].taskId, questId: w.entries[0].questId, ms: w.entries[0].end - w.entries[0].start },
        { taskId: a, questId: quest, ms: 25 * MIN },
      )

      yield* TestClock.adjust("10 seconds")
      const stopped = yield* exec({ _tag: "StopTimer" })
      w = yield* ws
      assert.equal(stopped.createdId, undefined, "under 30s is not logged")
      assert.equal(w.entries.length, 1)
      assert.equal(w.timer, null)
      assert.equal((yield* Effect.flip(exec({ _tag: "StopTimer" })))._tag, "Planner.NoTimerRunning")

      yield* TestClock.adjust("2 minutes") // past the one-minute join window: a separate block
      yield* exec({ _tag: "StartTimer", taskId: a })
      yield* TestClock.adjust("5 minutes")
      yield* exec({ _tag: "SetTaskDone", id: a, done: true })
      w = yield* ws
      assert.equal(w.timer, null)
      assert.equal(w.entries.length, 2)
      assert.ok(w.tasks.find((t) => t.id === a)!.done)
    }),
  ))

test("timer: within a minute, the same task continues its block and another task starts where it ended", () =>
  withPlanner(
    Effect.gen(function* () {
      const a = yield* addTask("A")
      const b = yield* addTask("B")
      yield* exec({ _tag: "StartTimer", taskId: a })
      yield* TestClock.adjust("20 minutes")
      yield* exec({ _tag: "StopTimer" })
      const firstEnd = (yield* ws).entries[0].end

      const firstStart = (yield* ws).entries[0].start
      yield* TestClock.adjust("45 seconds") // short break: same task continues the block
      yield* exec({ _tag: "StartTimer", taskId: a })
      let w = yield* ws
      assert.equal(w.timer?.start, firstStart)
      assert.equal(w.entries.length, 0)
      yield* TestClock.adjust("10 minutes")
      yield* exec({ _tag: "StopTimer" })
      w = yield* ws
      assert.equal(w.entries.length, 1)
      assert.equal(w.entries[0].start, firstStart)
      assert.ok(w.entries[0].end > firstEnd)
      const secondEnd = w.entries[0].end

      yield* TestClock.adjust("50 seconds") // another task, still within a minute: adjacent
      yield* exec({ _tag: "StartTimer", taskId: b })
      assert.equal((yield* ws).timer?.start, secondEnd)
      yield* TestClock.adjust("5 minutes")
      yield* exec({ _tag: "StopTimer" })

      yield* TestClock.adjust("2 minutes") // a real break stays a gap
      yield* exec({ _tag: "StartTimer", taskId: a })
      w = yield* ws
      assert.equal(w.entries.length, 2)
      assert.equal(w.entries[1].start, secondEnd)
      assert.equal(w.timer?.start, w.entries[1].end + 2 * MIN)
    }),
  ))

test("LogTime / UpdateEntry reject bad ranges", () =>
  withPlanner(
    Effect.gen(function* () {
      const a = yield* addTask("A")
      const ok = yield* exec({ _tag: "LogTime", taskId: a, start: T0 - 60 * MIN, end: T0 - 30 * MIN })
      assert.ok(ok.createdId)
      assert.equal((yield* Effect.flip(exec({ _tag: "LogTime", start: T0 - MIN, end: T0 - MIN })))._tag, "Planner.InvalidTime")
      assert.equal((yield* Effect.flip(exec({ _tag: "LogTime", start: T0 - MIN, end: T0 + MIN })))._tag, "Planner.InvalidTime")
      assert.equal((yield* Effect.flip(exec({ _tag: "UpdateEntry", id: ok.createdId, end: T0 - 90 * MIN })))._tag, "Planner.InvalidTime")
      assert.equal((yield* ws).entries[0].title, "A")
    }),
  ))

test("recurrence: materialized copies and delete scopes", () =>
  withPlanner(
    Effect.gen(function* () {
      const t = yield* addTask("Plan tomorrow")
      const seriesId = (yield* exec({ _tag: "SetRecurrence", taskId: t, rule: { freq: "daily", interval: 1 } })).createdId!
      let w = yield* ws
      const copies = () => w.tasks.filter((x) => x.seriesId === seriesId).map((x) => x.day!).sort()
      assert.equal(copies()[0], TODAY, "rule.start defaults to the task's day")
      assert.equal(copies().length, 61, "today … today+60")
      assert.equal(new Set(copies()).size, copies().length, "one copy per day")

      // Reads with a range materialize further out.
      yield* Planner.Service.use((p) => p.materialize(addDays(TODAY, 60), addDays(TODAY, 70)))
      w = yield* ws
      assert.equal(copies().length, 71)

      const day = (n: number) => w.tasks.find((x) => x.seriesId === seriesId && x.day === addDays(TODAY, n))!
      // this: skip one day, never re-created
      yield* exec({ _tag: "DeleteTask", id: day(2).id, scope: "this" })
      yield* Planner.Service.use((p) => p.materialize(TODAY, addDays(TODAY, 10)))
      w = yield* ws
      assert.equal(day(2), undefined)
      assert.deepEqual(w.series[0].skipped, [addDays(TODAY, 2)])

      // future: series ends the day before, undone copies from that day go; done ones stay.
      yield* exec({ _tag: "SetTaskDone", id: day(6).id, done: true })
      yield* exec({ _tag: "DeleteTask", id: day(5).id, scope: "future" })
      w = yield* ws
      assert.equal(w.series[0].rule.until, addDays(TODAY, 4))
      assert.deepEqual(copies(), [0, 1, 3, 4, 6].map((n) => addDays(TODAY, n)))

      // all: series removed, undone copies removed, done copy kept and unlinked.
      yield* exec({ _tag: "DeleteTask", id: day(1).id, scope: "all" })
      w = yield* ws
      assert.equal(w.series.length, 0)
      assert.deepEqual(w.tasks.map((x) => [x.day, x.done, x.seriesId]), [[addDays(TODAY, 6), true, null]])
    }),
  ))

test("recurrence: applyToSeries, rule change rematerializes, moved copies stay moved", () =>
  withPlanner(
    Effect.gen(function* () {
      const t = yield* addTask("Run")
      const sid = (yield* exec({ _tag: "SetRecurrence", taskId: t, rule: { freq: "weekly", interval: 1, weekdays: [0, 2, 4] } })).createdId!
      let w = yield* ws
      const copies = () => w.tasks.filter((x) => x.seriesId === sid)
      const friday = copies().find((x) => x.day === "2026-12-04")!
      yield* exec({ _tag: "UpdateTask", id: friday.id, title: "Long run", applyToSeries: true })
      w = yield* ws
      assert.equal(w.series[0].title, "Long run")
      assert.ok(copies().filter((x) => x.day! >= "2026-12-04").every((x) => x.title === "Long run"))
      assert.equal(copies().find((x) => x.id === t)!.title, "Run", "earlier copies untouched")

      yield* exec({ _tag: "MoveTask", id: friday.id, day: "2026-12-05" })
      w = yield* ws
      assert.equal(copies().filter((x) => x.day === "2026-12-04").length, 0, "moved copy not re-created")

      yield* exec({ _tag: "SetRecurrence", taskId: t, rule: { freq: "weekly", interval: 1, weekdays: [1] } })
      w = yield* ws
      const futureDays = copies().filter((x) => x.id !== t).map((x) => x.day!)
      assert.ok(futureDays.every((d) => new Date(`${d}T12:00`).getDay() === 2), `only Tuesdays: ${futureDays.slice(0, 4)}`)
    }),
  ))

test("deleting a task detaches its entries; deleting a quest moves its work", () =>
  withPlanner(
    Effect.gen(function* () {
      const q1 = (yield* exec({ _tag: "AddQuest", title: "Old" })).createdId!
      const q2 = (yield* exec({ _tag: "AddQuest", title: "New" })).createdId!
      const a = yield* addTask("Write", { questId: q1 })
      yield* exec({ _tag: "LogTime", taskId: a, start: T0 - 60 * MIN, end: T0 })
      yield* exec({ _tag: "DeleteQuest", id: q1, moveTo: q2 })
      let w = yield* ws
      assert.deepEqual([w.tasks[0].questId, w.entries[0].questId, w.quests.map((q) => q.id)], [q2, q2, [q2]])

      yield* exec({ _tag: "DeleteTask", id: a })
      w = yield* ws
      assert.equal(w.tasks.length, 0)
      assert.deepEqual([w.entries[0].taskId, w.entries[0].title], [null, "Write"])
    }),
  ))

test("undo restores the previous snapshot and bumps the revision", () =>
  withPlanner(
    Effect.gen(function* () {
      assert.equal((yield* Effect.flip(exec({ _tag: "Undo" })))._tag, "Planner.NothingToUndo")
      const a = yield* addTask("A")
      yield* exec({ _tag: "UpdateTask", id: a, title: "Renamed" })
      yield* exec({ _tag: "DeleteTask", id: a })
      const before = (yield* ws).revision
      const r = yield* exec({ _tag: "Undo" })
      assert.equal(r.revision, before + 1)
      assert.equal((yield* ws).tasks[0].title, "Renamed")
      yield* exec({ _tag: "Undo" })
      assert.equal((yield* ws).tasks[0].title, "A")
      yield* exec({ _tag: "Undo" })
      assert.equal((yield* ws).tasks.length, 0)
    }),
  ))

test("decode and validation errors are typed and leave state unchanged", () =>
  withPlanner(
    Effect.gen(function* () {
      const cases: Array<[unknown, string]> = [
        [{}, "Planner.DecodeError"],
        [{ _tag: "Nope" }, "Planner.DecodeError"],
        [{ _tag: "AddTask" }, "Planner.DecodeError"],
        [{ _tag: "AddTask", title: "x", day: "tomorrow" }, "Planner.DecodeError"],
        [{ _tag: "AddTask", title: "  " }, "Planner.InvalidCommand"],
        [{ _tag: "AddTask", title: "x", questId: "missing" }, "Planner.QuestNotFound"],
        [{ _tag: "SetTaskDone", id: "missing", done: true }, "Planner.TaskNotFound"],
        [{ _tag: "UpdateSettings", patch: { dayStartHour: 30 } }, "Planner.InvalidCommand"],
      ]
      for (const [input, tag] of cases) {
        const err = yield* Effect.flip(exec(input))
        assert.equal(err._tag, tag, JSON.stringify(input))
      }
      const w = yield* ws
      assert.equal(w.revision, 0)
      assert.equal(w.tasks.length, 0)
    }),
  ))

test("SetTimerStart: moves the running timer's start over free time only; undoable", () =>
  withPlanner(
    Effect.gen(function* () {
      const a = yield* addTask("A")
      assert.equal((yield* Effect.flip(exec({ _tag: "SetTimerStart", start: T0 - MIN })))._tag, "Planner.NoTimerRunning")

      // Logged 9:00–9:30; the timer starts at 10:00.
      yield* exec({ _tag: "LogTime", title: "Earlier", start: T0 - 60 * MIN, end: T0 - 30 * MIN })
      yield* exec({ _tag: "StartTimer", taskId: a })
      yield* TestClock.adjust("5 minutes")

      const future = yield* Effect.flip(exec({ _tag: "SetTimerStart", start: T0 + 6 * MIN }))
      assert.equal(future._tag, "Planner.InvalidTime")

      const over = yield* Effect.flip(exec({ _tag: "SetTimerStart", start: T0 - 45 * MIN }))
      assert.equal(over._tag, "Planner.InvalidTime")
      assert.match(over.message, /Earlier/)
      assert.match(over.message, /Free time begins at 09:30/)
      assert.equal((yield* ws).timer?.start, T0, "a rejected start changes nothing")

      // Touching the block before is fine.
      yield* exec({ _tag: "SetTimerStart", start: T0 - 30 * MIN })
      assert.equal((yield* ws).timer?.start, T0 - 30 * MIN)
      yield* exec({ _tag: "Undo" })
      assert.equal((yield* ws).timer?.start, T0, "undo restores the old start")

      yield* exec({ _tag: "SetTimerStart", start: T0 - 20 * MIN })
      const stopped = yield* exec({ _tag: "StopTimer" })
      const e = (yield* ws).entries.find((x) => x.id === stopped.createdId)!
      assert.deepEqual([e.start, e.end, e.taskId], [T0 - 20 * MIN, T0 + 5 * MIN, a])
    }),
  ))

test("SetTimerStart: across midnight, later starts, and the short-run discard", () =>
  withPlanner(
    Effect.gen(function* () {
      const a = yield* addTask("A")
      yield* exec({ _tag: "StartTimer", taskId: a })
      // Back to 23:00 the day before: midnight is no boundary.
      const yesterday23 = new Date(2026, 11, 1, 23, 0).getTime()
      yield* exec({ _tag: "SetTimerStart", start: yesterday23 })
      yield* TestClock.adjust("1 minute")
      const r = yield* exec({ _tag: "StopTimer" })
      const e = (yield* ws).entries.find((x) => x.id === r.createdId)!
      assert.deepEqual([e.start, e.end], [yesterday23, T0 + MIN])

      // A timer that continued a block (same task, ended under a minute ago) can be moved later:
      // the part of the block before the new start is given back.
      yield* TestClock.adjust("30 seconds")
      yield* exec({ _tag: "StartTimer", taskId: a })
      let w = yield* ws
      assert.equal(w.timer?.start, yesterday23, "continues the block")
      assert.equal(w.entries.length, 0)
      yield* exec({ _tag: "SetTimerStart", start: T0 })
      yield* TestClock.adjust("1 minute")
      yield* exec({ _tag: "StopTimer" })
      w = yield* ws
      assert.deepEqual(w.entries.map((x) => [x.start, x.end]), [[T0, T0 + 2 * MIN + 30_000]])

      // Moved to under 30s ago, stopping logs nothing (the discard rule is unchanged).
      yield* exec({ _tag: "StartTimer", taskId: a })
      yield* TestClock.adjust("5 minutes")
      const nowMs = T0 + 7 * MIN + 30_000
      yield* exec({ _tag: "SetTimerStart", start: nowMs - 10_000 })
      const short = yield* exec({ _tag: "StopTimer" })
      assert.equal(short.createdId, undefined)
    }),
  ))

test("DeleteQuest: saved weekly reviews drop the aim or lean into its heir; dangling ids are tolerated", () =>
  withPlanner(
    Effect.gen(function* () {
      const q = (title: string) => Effect.map(exec({ _tag: "AddQuest", title }), (r) => r.createdId!)
      const [a, b, c] = [yield* q("A"), yield* q("B"), yield* q("C")]
      const past = addDays(TODAY, -7)
      yield* exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "", focusAimIds: [a, b] })
      yield* exec({ _tag: "SetWeekReview", weekStart: past, text: "ok", focusAimIds: [a, c] })

      yield* exec({ _tag: "DeleteQuest", id: a, moveTo: c })
      let w = yield* ws
      assert.deepEqual(w.reviews?.["2026-11-30"]?.focusAimIds, [c, b], "replaced in place")
      assert.deepEqual(w.reviews?.["2026-11-23"]?.focusAimIds, [c], "deduped")

      yield* exec({ _tag: "DeleteQuest", id: b })
      w = yield* ws
      assert.deepEqual(w.reviews?.["2026-11-30"]?.focusAimIds, [c])
    }),
  ))

test("SetWeekReview: a saved id whose aim is gone is dropped; a new unknown id is still an error", () => {
  // As older data can hold: the saved review names an aim that no longer exists.
  const base = emptyWorkspace()
  const quest = { id: "qa", title: "A", description: "", color: "#000000", icon: "◆", status: "active" as const, order: 1, createdAt: 0, completedAt: null }
  const legacy = { ...base, quests: [quest], reviews: { "2026-11-30": { text: "t", focusAimIds: ["ghost", "qa"], updatedAt: 0 } } }
  return withPlanner(
    Effect.gen(function* () {
      const r = yield* Planner.Service.use((p) => p.weekReview(TODAY))
      assert.deepEqual(r.stats.review?.focusAimIds, ["qa"], "reading drops the dangling id")
      yield* exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "again", focusAimIds: ["ghost", "qa"] })
      assert.deepEqual((yield* ws).reviews?.["2026-11-30"]?.focusAimIds, ["qa"], "saving drops it")
      const err = yield* Effect.flip(exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "", focusAimIds: ["nope"] }))
      assert.equal(err._tag, "Planner.QuestNotFound")
    }),
    legacy,
  )
})

test("queries: quest totals, week hours and the Review screen agree, running timer included", () =>
  withPlanner(
    Effect.gen(function* () {
      const quest = (yield* exec({ _tag: "AddQuest", title: "Q" })).createdId!
      const a = yield* addTask("A", { questId: quest })
      yield* exec({ _tag: "LogTime", taskId: a, start: T0 - 60 * MIN, end: T0 - 30 * MIN })
      yield* exec({ _tag: "StartTimer", taskId: a })
      yield* TestClock.adjust("20 minutes")
      const w = yield* ws
      const now = T0 + 20 * MIN
      const [q] = questList(w, now)
      assert.deepEqual([q.totalMs, q.weekMs], [50 * MIN, 50 * MIN])
      const review = yield* Planner.Service.use((p) => p.weekReview(TODAY))
      assert.equal(review.stats.perAim.find((x) => x.questId === quest)?.ms, 50 * MIN)
      assert.equal(review.hours.questMs, 50 * MIN)
      assert.deepEqual(entriesOverlapping(w, TODAY, TODAY).map((e) => e.end - e.start), [30 * MIN], "entries are the logged records")
    }),
  ))

test("SetWeekReview: omitted fields keep the saved ones, merged atomically; full replace and clearing still work", () =>
  withPlanner(
    Effect.gen(function* () {
      const a = (yield* exec({ _tag: "AddQuest", title: "A" })).createdId!
      const b = (yield* exec({ _tag: "AddQuest", title: "B" })).createdId!
      const saved = () => Effect.map(ws, (w) => w.reviews?.["2026-11-30"])
      // Two partial saves at once (the UI's text box and an agent's aims) both land.
      yield* Effect.all([exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "Good" }), exec({ _tag: "SetWeekReview", weekStart: TODAY, focusAimIds: [a] })], {
        concurrency: 2,
      })
      assert.deepEqual([(yield* saved())?.text, (yield* saved())?.focusAimIds], ["Good", [a]])

      yield* exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "" })
      assert.deepEqual([(yield* saved())?.text, (yield* saved())?.focusAimIds], ["", [a]], "empty text alone keeps the aims")

      yield* exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "Full", focusAimIds: [b] })
      assert.deepEqual([(yield* saved())?.text, (yield* saved())?.focusAimIds], ["Full", [b]], "full replace")

      yield* exec({ _tag: "SetWeekReview", weekStart: TODAY, text: "", focusAimIds: [] })
      assert.equal(yield* saved(), undefined, "empty text and no aims clears it")
    }),
  ))
