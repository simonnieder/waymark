import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect, PubSub } from "effect"
import { TestClock } from "effect/testing"
import { addDays } from "../src/shared/dates.ts"
import type { Task, Workspace } from "../src/shared/domain.ts"
import { Planner } from "../src/server/planner.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { TODAY, exec, withPlanner, ws } from "./helpers.ts"

const task = (id: string, day: string | null, order: number, extra: Partial<Task> = {}): Task => ({
  id,
  title: id,
  notes: "",
  questId: null,
  day,
  startMinute: null,
  durationMinutes: null,
  done: false,
  doneAt: null,
  order,
  createdAt: 0,
  seriesId: null,
  ...extra,
})

const titlesOn = (w: Workspace, day: string | null) =>
  w.tasks.filter((t) => t.day === day).sort((a, b) => a.order - b.order).map((t) => t.title)

const materialize = Planner.Service.use((p) => p.materialize())

test("rollover on startup: undone past tasks go to the top of today in order; done ones stay", () => {
  const initial: Workspace = {
    ...emptyWorkspace(),
    revision: 7,
    tasks: [
      task("today-1", TODAY, 1),
      task("today-2", TODAY, 2),
      task("old-b", addDays(TODAY, -3), 5),
      task("old-a", addDays(TODAY, -3), 2),
      task("yday", addDays(TODAY, -1), 1),
      task("yday-done", addDays(TODAY, -1), 2, { done: true, doneAt: 1 }),
      task("later", null, 1),
    ],
  }
  return withPlanner(
    Effect.gen(function* () {
      const w = yield* ws
      assert.deepEqual(titlesOn(w, TODAY), ["old-a", "old-b", "yday", "today-1", "today-2"])
      assert.deepEqual(titlesOn(w, addDays(TODAY, -1)), ["yday-done"])
      assert.deepEqual(titlesOn(w, null), ["later"])
      assert.equal(w.revision, 8, "rollover bumps the revision")
      const err = yield* Effect.flip(exec({ _tag: "Undo" }))
      assert.equal(err._tag, "Planner.NothingToUndo", "rollover is not an undo step")
    }),
    initial,
  )
})

test("rollover: a missed recurring copy is skipped and deleted, not carried", () => {
  const initial: Workspace = {
    ...emptyWorkspace(),
    series: [
      { id: "s1", title: "Stretch", notes: "", questId: null, rule: { freq: "daily", interval: 1, start: addDays(TODAY, -5) }, skipped: [] },
    ],
    tasks: [
      task("stretch-missed", addDays(TODAY, -1), 1, { title: "Stretch", seriesId: "s1" }),
      task("stretch-done", addDays(TODAY, -2), 1, { title: "Stretch", seriesId: "s1", done: true, doneAt: 1 }),
    ],
  }
  return withPlanner(
    Effect.gen(function* () {
      const w = yield* materialize
      assert.equal(w.tasks.find((t) => t.id === "stretch-missed"), undefined)
      assert.ok(w.tasks.find((t) => t.id === "stretch-done"), "done copies stay")
      assert.deepEqual(w.series[0].skipped, [addDays(TODAY, -1)])
      const copies = w.tasks.filter((t) => t.seriesId === "s1" && !t.done).map((t) => t.day!).sort()
      assert.equal(copies[0], TODAY, "past occurrences are never materialized")
      assert.equal(copies.filter((d) => d === TODAY).length, 1)
    }),
    initial,
  )
})

test("rollover at a day change: on read and after a command, broadcast, no undo step", () =>
  withPlanner(
    Effect.gen(function* () {
      const a = (yield* exec({ _tag: "AddTask", title: "A", day: TODAY })).createdId!
      yield* exec({ _tag: "AddTask", title: "B", day: TODAY })
      yield* exec({ _tag: "SetTaskDone", id: a, done: true })
      const tomorrow = addDays(TODAY, 1)
      yield* exec({ _tag: "AddTask", title: "T", day: tomorrow })

      // Nothing to do on the same day: no new revision.
      const rev0 = (yield* ws).revision
      yield* materialize
      assert.equal((yield* ws).revision, rev0)

      yield* Effect.scoped(
        Effect.gen(function* () {
          const sub = yield* Planner.Service.use((p) => p.changes)
          yield* TestClock.adjust("1 day")
          const w = yield* materialize
          assert.equal(w.revision, rev0 + 1)
          assert.deepEqual(titlesOn(w, tomorrow), ["B", "T"], "B goes to the top of the new today")
          assert.deepEqual(titlesOn(w, TODAY), ["A"], "done work stays where it was")
          const pushed = yield* PubSub.take(sub)
          assert.equal(pushed.revision, w.revision, "the rollover is broadcast")
        }),
      )

      // Undo reverts the last command (adding T), not the rollover.
      yield* exec({ _tag: "Undo" })
      const w = yield* ws
      assert.deepEqual(titlesOn(w, tomorrow), ["B"])
    }),
  ))

test("rollover runs after commands too", () =>
  withPlanner(
    Effect.gen(function* () {
      yield* exec({ _tag: "AddTask", title: "Old", day: TODAY })
      yield* TestClock.adjust("2 days")
      yield* exec({ _tag: "AddTask", title: "New", day: addDays(TODAY, 2) })
      const w = yield* ws
      assert.deepEqual(titlesOn(w, addDays(TODAY, 2)), ["Old", "New"])
      assert.deepEqual(titlesOn(w, TODAY), [])
    }),
  ))
