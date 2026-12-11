import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect } from "effect"
import type { Command } from "../src/shared/commands.ts"
import { addDays } from "../src/shared/dates.ts"
import type { Workspace } from "../src/shared/domain.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { nextOccurrences, previewRule, ruleForPreset } from "../src/client/lib/repeat.ts"
import { draftCommands, liveFields } from "../src/client/lib/taskDraft.ts"
import { exec, TODAY, withPlanner, ws } from "./helpers.ts"

// "repeating task show everyday": a daily series ended up as start == until in the future,
// with the near days skipped, so no copy showed on any following day.

const day = (n: number) => addDays(TODAY, n)
const run = (cmds: Command[]) => Effect.forEach(cmds, (c) => exec(c), { discard: true })
const seriesDays = (w: Workspace, sid: string) =>
  w.tasks
    .filter((t) => t.seriesId === sid)
    .map((t) => t.day!)
    .sort()

test("Every day from the task panel: start on the task's day, no end, a copy every following day", () =>
  withPlanner(
    Effect.gen(function* () {
      const id = (yield* exec({ _tag: "AddTask", title: "study math", day: TODAY })).createdId!
      let w = yield* ws
      const t = w.tasks[0]
      const live = liveFields(t, null)
      const cmds = draftCommands(t, live, { repeat: ruleForPreset("daily", TODAY, null) })
      assert.deepEqual(cmds, [{ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1, until: null } }])
      yield* run(cmds)
      w = yield* ws
      assert.deepEqual(w.series[0].rule, { freq: "daily", interval: 1, start: TODAY, until: null })
      const days = seriesDays(w, w.series[0].id)
      assert.deepEqual(days.slice(0, 4), [day(0), day(1), day(2), day(3)])
      assert.equal(days.length, 61)
    }),
  ))

test("editing the repeat from a later copy keeps the series start (no re-anchoring)", () =>
  withPlanner(
    Effect.gen(function* () {
      const id = (yield* exec({ _tag: "AddTask", title: "study math", day: day(1) })).createdId!
      const sid = (yield* exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1 } })).createdId!
      let w = yield* ws
      const copy = w.tasks.find((t) => t.seriesId === sid && t.day === day(10))!
      // From that copy: "Ends: On a date" (the editor's default end date), saved.
      const live = liveFields(copy, w.series[0].rule)
      yield* run(draftCommands(copy, live, { repeat: { ...live.repeat!, until: day(40) } }))
      w = yield* ws
      assert.equal(w.series[0].rule.start, day(1), "start stays where the series began")
      assert.equal(w.series[0].rule.until, day(40))
      const days = seriesDays(w, sid)
      assert.equal(days[0], day(1))
      assert.equal(days.length, 40, "every day from tomorrow to the end date")
    }),
  ))

test("Simon's chain: move the task, set an end date from there, move it back: copies still show daily", () =>
  withPlanner(
    Effect.gen(function* () {
      // 1. Added tomorrow, made to repeat every day.
      const id = (yield* exec({ _tag: "AddTask", title: "study math", day: day(1) })).createdId!
      const sid = (yield* exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1 } })).createdId!
      // 2. The original moved to a later day (its old day is skipped, the series is untouched).
      yield* exec({ _tag: "MoveTask", id, day: day(10) })
      let w = yield* ws
      assert.deepEqual(w.series[0].rule, { freq: "daily", interval: 1, start: day(1), until: null })
      assert.deepEqual(w.series[0].skipped, [day(1)])
      // 3. From there the repeat gets an end date on that same day.
      yield* exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1, until: day(10) } })
      w = yield* ws
      assert.equal(w.series[0].rule.start, day(1), "was re-anchored to the moved task's day")
      // 4. Moved back to today.
      yield* exec({ _tag: "MoveTask", id, day: TODAY })
      // 5. "Every day" again, ends never, from that task.
      yield* exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1, until: null } })
      w = yield* ws
      assert.deepEqual(w.series[0].rule, { freq: "daily", interval: 1, start: TODAY, until: null })
      const days = seriesDays(w, sid)
      assert.deepEqual(days.slice(0, 3), [TODAY, day(1), day(2)], "tomorrow is back: a rule change re-plans the future")
      assert.equal(days.length, 61)
    }),
  ))

test("moving one copy only affects that copy; the series start and end never change", () =>
  withPlanner(
    Effect.gen(function* () {
      const id = (yield* exec({ _tag: "AddTask", title: "Run", day: TODAY })).createdId!
      const sid = (yield* exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1, until: day(20) } })).createdId!
      let w = yield* ws
      const before = w.series[0].rule
      const c5 = w.tasks.find((t) => t.seriesId === sid && t.day === day(5))!
      yield* exec({ _tag: "MoveTask", id: c5.id, day: day(30) })
      yield* exec({ _tag: "MoveTask", id, day: day(3) })
      yield* exec({ _tag: "UpdateTask", id: c5.id, day: day(7) })
      w = yield* ws
      assert.deepEqual(w.series[0].rule, before)
      assert.deepEqual([...w.series[0].skipped].sort(), [TODAY, day(5)])
      const days = seriesDays(w, sid)
      assert.equal(days.filter((d) => d === day(3)).length, 2, "the moved task joins day 3's copy")
      assert.deepEqual(new Set(days), new Set([...Array(21).keys()].filter((n) => n !== 0 && n !== 5).map(day)))
    }),
  ))

test("an end date before the start is rejected, even when the start defaults to the task's day", () =>
  withPlanner(
    Effect.gen(function* () {
      const id = (yield* exec({ _tag: "AddTask", title: "Run", day: day(5) })).createdId!
      const e1 = yield* Effect.flip(exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1, until: day(3) } }))
      assert.equal(e1._tag, "Planner.InvalidCommand")
      const e2 = yield* Effect.flip(exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1, start: day(5), until: day(4) } }))
      assert.equal(e2._tag, "Planner.InvalidCommand")
      assert.equal((yield* ws).series.length, 0)
    }),
  ))

test("repair for the broken live series: one SetRecurrence on the remaining copy", () => {
  // The live shape, shifted to the test's today: start == until in the future, near days skipped.
  const broken: Workspace = {
    ...emptyWorkspace(),
    tasks: [
      { id: "ed03", title: "study math", notes: "", questId: null, day: TODAY, startMinute: null, durationMinutes: null, done: false, doneAt: null, order: 3, createdAt: 0, seriesId: "s1" },
    ],
    series: [
      { id: "s1", title: "study math", notes: "", questId: null, rule: { freq: "daily", interval: 1, start: day(10), until: day(10) }, startMinute: null, durationMinutes: null, skipped: [day(1), day(10)] },
    ],
  }
  return withPlanner(
    Effect.gen(function* () {
      yield* exec({ _tag: "SetRecurrence", taskId: "ed03", rule: { freq: "daily", interval: 1, start: TODAY, until: null } })
      const w = yield* ws
      assert.deepEqual(w.series[0].rule, { freq: "daily", interval: 1, start: TODAY, until: null })
      assert.deepEqual(w.series[0].skipped, [])
      const days = seriesDays(w, "s1")
      assert.deepEqual(days.slice(0, 3), [TODAY, day(1), day(2)])
      assert.equal(days.length, 61)
      assert.equal(new Set(days).size, 61)
      assert.equal(w.tasks.find((t) => t.id === "ed03")!.day, TODAY, "the existing task is kept")
    }),
    broken,
  )
})

test("the editor's next dates match what the server materializes", () =>
  withPlanner(
    Effect.gen(function* () {
      const id = (yield* exec({ _tag: "AddTask", title: "Run", day: TODAY })).createdId!
      const sid = (yield* exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 2 } })).createdId!
      let w = yield* ws
      const c2 = w.tasks.find((t) => t.seriesId === sid && t.day === day(2))!
      yield* exec({ _tag: "DeleteTask", id: c2.id })
      w = yield* ws
      const s = w.series[0]
      const fromServer = seriesDays(w, sid).filter((d) => d >= day(1)).slice(0, 3)
      assert.deepEqual(nextOccurrences(s.rule, day(1), 3, s.skipped), fromServer)
      assert.deepEqual(fromServer, [day(4), day(6), day(8)], "day 2 was deleted")
      assert.notDeepEqual(nextOccurrences(s.rule, day(1), 3), fromServer, "without the skipped days it would differ")
    }),
  ))

test("the editor previews the start the server will use, not the copy's day", () => {
  const daily = { freq: "daily" as const, interval: 1, until: null }
  // A new repeat starts on the task's day (today for a later-list task).
  assert.equal(previewRule({ draft: daily, taskDay: day(3), today: TODAY }).rule.start, day(3))
  assert.equal(previewRule({ draft: daily, taskDay: null, today: TODAY }).rule.start, TODAY)
  // From a later copy of an existing series: the series start stays.
  const series = { rule: { freq: "daily" as const, interval: 1, start: day(1), until: null }, skipped: [day(2)] }
  const changed = previewRule({ draft: { ...daily, interval: 2 }, series, taskDay: day(10), today: TODAY })
  assert.deepEqual(changed, { rule: { freq: "daily", interval: 2, start: day(1), until: null }, skipped: [] })
  assert.deepEqual(nextOccurrences(changed.rule, TODAY, 3, changed.skipped), [day(1), day(3), day(5)])
  // Unchanged rule: the stored rule and its skipped days (plus a day the copy is leaving).
  const same = previewRule({ draft: daily, series, taskDay: day(4), movedFrom: day(10), today: TODAY })
  assert.deepEqual(same, { rule: series.rule, skipped: [day(2), day(10)] })
  // A copy moved before the series start pulls it back.
  assert.equal(previewRule({ draft: { ...daily, interval: 3 }, series, taskDay: TODAY, today: TODAY }).rule.start, TODAY)
})
