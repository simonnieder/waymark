import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { MIN, T0, exec, withPlanner, ws } from "./helpers.ts"

const H = 60 * MIN
const spans = (w: { entries: readonly { start: number; end: number }[] }) =>
  w.entries.map((e) => [(e.start - T0) / MIN, (e.end - T0) / MIN]).sort((a, b) => a[0] - b[0])

test("LogTime rejects overlapping time with a clear error; touching edges are fine", () =>
  withPlanner(
    Effect.gen(function* () {
      yield* exec({ _tag: "LogTime", taskId: null, title: "Deep work", start: T0 - 3 * H, end: T0 - 2 * H })
      const err = yield* Effect.flip(exec({ _tag: "LogTime", taskId: null, title: "Clash", start: T0 - 150 * MIN, end: T0 - 90 * MIN }))
      assert.equal(err._tag, "Planner.InvalidTime")
      assert.match(err.message, /overlaps “Deep work”/)
      // Inside, and covering, are overlaps too.
      assert.equal((yield* Effect.flip(exec({ _tag: "LogTime", taskId: null, start: T0 - 170 * MIN, end: T0 - 130 * MIN })))._tag, "Planner.InvalidTime")
      assert.equal((yield* Effect.flip(exec({ _tag: "LogTime", taskId: null, start: T0 - 4 * H, end: T0 - H })))._tag, "Planner.InvalidTime")
      yield* exec({ _tag: "LogTime", taskId: null, title: "Right after", start: T0 - 2 * H, end: T0 - H })
      yield* exec({ _tag: "LogTime", taskId: null, title: "Right before", start: T0 - 4 * H, end: T0 - 3 * H })
      assert.deepEqual(spans(yield* ws), [
        [-240, -180],
        [-180, -120],
        [-120, -60],
      ])
    }),
  ))

test("UpdateEntry can't move or stretch a block onto another one", () =>
  withPlanner(
    Effect.gen(function* () {
      const a = (yield* exec({ _tag: "LogTime", taskId: null, title: "A", start: T0 - 3 * H, end: T0 - 2 * H })).createdId!
      yield* exec({ _tag: "LogTime", taskId: null, title: "B", start: T0 - H, end: T0 - 30 * MIN })
      assert.equal((yield* Effect.flip(exec({ _tag: "UpdateEntry", id: a, end: T0 - 45 * MIN })))._tag, "Planner.InvalidTime")
      assert.equal((yield* Effect.flip(exec({ _tag: "UpdateEntry", id: a, start: T0 - 70 * MIN, end: T0 - 10 * MIN })))._tag, "Planner.InvalidTime")
      // Moving within its own old span and up to the neighbour is fine.
      yield* exec({ _tag: "UpdateEntry", id: a, start: T0 - 150 * MIN, end: T0 - H })
      assert.deepEqual(spans(yield* ws), [
        [-150, -60],
        [-60, -30],
      ])
    }),
  ))

test("Stopping the timer logs only the gaps around time logged by hand meanwhile", () =>
  withPlanner(
    Effect.gen(function* () {
      const t = (yield* exec({ _tag: "AddTask", title: "Write", day: "2026-12-02" })).createdId!
      yield* exec({ _tag: "StartTimer", taskId: t })
      yield* TestClock.adjust("2 hours")
      // Logged by hand while the timer ran: 10:30–11:00.
      yield* exec({ _tag: "LogTime", taskId: null, title: "Call", start: T0 + 30 * MIN, end: T0 + H })
      yield* exec({ _tag: "StopTimer" })
      const w = yield* ws
      assert.equal(w.timer, null)
      assert.deepEqual(spans(w), [
        [0, 30],
        [30, 60],
        [60, 120],
      ])
      assert.equal(w.entries.filter((e) => e.taskId === t).length, 2)
    }),
  ))

test("A short block is not absorbed by a timer restarted on its task, so a quick switch keeps it", () =>
  withPlanner(
    Effect.gen(function* () {
      // Found by tests/planner.tear.ts: the timer took the 10s block's start, the switch came
      // under 30s after that start, and the block went with the dropped timer run.
      const a = (yield* exec({ _tag: "AddTask", title: "A", day: "2026-12-02" })).createdId!
      const b = (yield* exec({ _tag: "AddTask", title: "B", day: "2026-12-02" })).createdId!
      yield* exec({ _tag: "LogTime", taskId: a, start: T0 - 10_000, end: T0 })
      yield* exec({ _tag: "StartTimer", taskId: a })
      yield* exec({ _tag: "StartTimer", taskId: b })
      const w = yield* ws
      assert.deepEqual(w.entries.map((e) => [e.taskId, e.start - T0, e.end - T0]), [[a, -10_000, 0]])
      assert.deepEqual(w.timer, { taskId: b, start: T0 })
    }),
  ))

test("ImportEntries: one undo step, creates aims with colours, skips duplicates and overlaps", () =>
  withPlanner(
    Effect.gen(function* () {
      yield* exec({ _tag: "LogTime", taskId: null, title: "Existing", start: T0 - 5 * H, end: T0 - 4 * H })
      const batch = {
        _tag: "ImportEntries",
        source: "solidtime",
        quests: [
          { title: "Thesis", color: "#4caf50" },
          { title: "Unused project", color: "#123456" },
        ],
        entries: [
          { externalId: "e1", quest: "Thesis", title: "Read papers", start: T0 - 3 * H, end: T0 - 2 * H },
          { externalId: "e2", quest: "thesis", title: "Write intro", start: T0 - 2 * H, end: T0 - H },
          { externalId: "e3", quest: null, title: "Clash", start: T0 - 270 * MIN, end: T0 - 3 * H },
          { externalId: "e4", quest: "Thesis", title: "Running", start: T0 - 10 * MIN, end: T0 + 10 * MIN },
        ],
      }
      yield* exec(batch)
      let w = yield* ws
      const thesis = w.quests.find((q) => q.title === "Thesis")!
      assert.equal(thesis.color, "#4caf50")
      assert.equal(w.quests.some((q) => q.title === "Unused project"), false, "only projects with entries become aims")
      const imported = w.entries.filter((e) => e.source === "solidtime")
      assert.deepEqual(imported.map((e) => e.externalId).sort(), ["e1", "e2"])
      assert.ok(imported.every((e) => e.questId === thesis.id))

      // Idempotent: a second run adds nothing.
      const again = yield* Effect.flip(exec(batch))
      assert.equal(again._tag, "Planner.InvalidCommand")
      assert.equal((yield* ws).entries.length, 3)

      // One undo reverts the whole import.
      yield* exec({ _tag: "Undo" })
      w = yield* ws
      assert.equal(w.entries.length, 1)
      assert.equal(w.quests.some((q) => q.title === "Thesis"), false)
    }),
  ))
