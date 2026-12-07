import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect } from "effect"
import type { Command } from "../src/shared/commands.ts"
import type { Quest, Task } from "../src/shared/domain.ts"
import { changedFields, draftCommands, isDirty, liveFields, needsScope, withTitleInput } from "../src/client/lib/taskDraft.ts"
import { TODAY, exec, withPlanner, ws } from "./helpers.ts"

const task = (over: Partial<Task> = {}): Task => ({
  id: "t1",
  title: "Math session",
  notes: "- [ ] ch. 3",
  questId: "a1",
  day: TODAY,
  startMinute: null,
  durationMinutes: null,
  done: false,
  doneAt: null,
  order: 1,
  createdAt: 0,
  seriesId: null,
  ...over,
})
const aim = (id: string, title: string): Quest => ({ id, title, description: "", color: "#888888", icon: "◆", status: "active", order: 0, createdAt: 0, completedAt: null })
const aims = [aim("a1", "discrmath"), aim("a2", "Deep work")]
const weekly = { freq: "weekly" as const, interval: 1, weekdays: [2], start: TODAY }

test("an untouched or reverted draft is clean and sends nothing", () => {
  const t = task()
  const live = liveFields(t, null)
  assert.equal(isDirty(live, {}), false)
  assert.deepEqual(draftCommands(t, live, {}), [])
  // Changed and changed back, a whitespace-only title edit, an emptied title: all no-ops.
  const back = { day: TODAY, questId: "a1", notes: "- [ ] ch. 3", title: "  Math session ", repeat: null }
  assert.equal(isDirty(live, back), false)
  assert.deepEqual(draftCommands(t, live, back), [])
  assert.deepEqual(changedFields(live, { title: "" }), [])
})

test("field edits and a day change become one UpdateTask (one undo step)", () => {
  const t = task()
  const live = liveFields(t, null)
  assert.deepEqual(draftCommands(t, live, { title: " Proofs ", notes: "- [x] ch. 3" }), [
    { _tag: "UpdateTask", id: "t1", title: "Proofs", notes: "- [x] ch. 3" },
  ])
  assert.deepEqual(draftCommands(t, live, { questId: null, day: "2026-12-03" }), [{ _tag: "UpdateTask", id: "t1", questId: null, day: "2026-12-03" }])
})

test("only a day change is a MoveTask; to later is day null", () => {
  const t = task()
  const live = liveFields(t, null)
  assert.deepEqual(draftCommands(t, live, { day: "2026-12-14" }), [{ _tag: "MoveTask", id: "t1", day: "2026-12-14" }])
  assert.deepEqual(draftCommands(t, live, { day: null }), [{ _tag: "MoveTask", id: "t1", day: null }])
})

test("a repeat rule goes last, after the fields and day it starts from", () => {
  const t = task()
  const live = liveFields(t, null)
  const cmds = draftCommands(t, live, { title: "Gym", day: "2026-12-03", repeat: { freq: "daily", interval: 1, until: null } })
  assert.deepEqual(cmds, [
    { _tag: "UpdateTask", id: "t1", title: "Gym", day: "2026-12-03" },
    { _tag: "SetRecurrence", taskId: "t1", rule: { freq: "daily", interval: 1, until: null } },
  ])
  // Same rule in another key order or weekday order is not a change.
  const r = task({ seriesId: "s1" })
  const rl = liveFields(r, { freq: "weekly", interval: 1, weekdays: [2, 0], start: TODAY })
  assert.deepEqual(draftCommands(r, rl, { repeat: { until: null, weekdays: [0, 2], interval: 1, freq: "weekly" } }), [])
  assert.deepEqual(draftCommands(r, rl, { repeat: null }), [{ _tag: "SetRecurrence", taskId: "t1", rule: null }])
})

test("recurring copies ask this-one/all only for title, aim or notes", () => {
  const r = task({ seriesId: "s1" })
  const live = liveFields(r, weekly)
  assert.equal(needsScope(r, live, { day: "2026-12-04" }), false, "a day move is always just this copy")
  assert.equal(needsScope(r, live, { repeat: { freq: "daily", interval: 1, until: null } }), false)
  assert.equal(needsScope(r, live, { title: "Long run" }), true)
  assert.equal(needsScope(r, live, { title: "Long run", repeat: null }), false, "stopping the repeat: nothing to apply it to")
  assert.equal(needsScope(task(), liveFields(task(), null), { title: "x" }), false)

  assert.deepEqual(draftCommands(r, live, { title: "Long run", day: "2026-12-04" }, "this"), [{ _tag: "UpdateTask", id: "t1", title: "Long run", day: "2026-12-04" }])
  // "All repeats": the series edit goes out from the copy's current day, then the copy moves.
  assert.deepEqual(draftCommands(r, live, { title: "Long run", day: "2026-12-04" }, "all"), [
    { _tag: "UpdateTask", id: "t1", title: "Long run", applyToSeries: true },
    { _tag: "MoveTask", id: "t1", day: "2026-12-04" },
  ])
})

test("the title field reads #aim and @day into the draft, never into the past", () => {
  const live = liveFields(task(), null)
  assert.deepEqual(withTitleInput({}, "Proofs #deep @tomorrow", live, aims, TODAY), { title: "Proofs", questId: "a2", day: "2026-12-03" })
  assert.deepEqual(withTitleInput({ notes: "n" }, "", live, aims, TODAY), { notes: "n", title: "Math session" })
  assert.deepEqual(withTitleInput({}, "Proofs @later", live, aims, TODAY), { title: "Proofs", day: null })
})

test("the estimate is a draft field: set, clear, read from ~time in the title, and asked about on repeats", () => {
  const t = task()
  const live = liveFields(t, null)
  assert.equal(live.estimate, null)
  assert.deepEqual(draftCommands(t, live, { estimate: 45 }), [{ _tag: "UpdateTask", id: "t1", durationMinutes: 45 }])
  const est = task({ durationMinutes: 45 })
  assert.deepEqual(draftCommands(est, liveFields(est, null), { estimate: null }), [{ _tag: "UpdateTask", id: "t1", durationMinutes: null }])
  assert.deepEqual(draftCommands(est, liveFields(est, null), { estimate: 45 }), [])
  assert.deepEqual(withTitleInput({}, "Proofs ~1h30", live, aims, TODAY), { title: "Proofs", estimate: 90 })
  const r = task({ seriesId: "s1" })
  assert.equal(needsScope(r, liveFields(r, weekly), { estimate: 30 }), true)
  assert.deepEqual(draftCommands(r, liveFields(r, weekly), { estimate: 30 }, "all"), [{ _tag: "UpdateTask", id: "t1", durationMinutes: 30, applyToSeries: true }])
})

test("the commands do what the draft shows on a real planner", () =>
  withPlanner(
    Effect.gen(function* () {
      const id = (yield* exec({ _tag: "AddTask", title: "Run", day: TODAY })).createdId!
      yield* exec({ _tag: "SetRecurrence", taskId: id, rule: { freq: "daily", interval: 1 } })
      let w = yield* ws
      const copy = w.tasks.find((t) => t.seriesId && t.day === "2026-12-04")!
      const live = liveFields(copy, w.series[0].rule)
      const run = (cmds: Command[]) => Effect.forEach(cmds, (c) => exec(c), { discard: true })

      yield* run(draftCommands(copy, live, { title: "Long run", notes: "easy pace" }, "all"))
      w = yield* ws
      assert.equal(w.series[0].title, "Long run")
      assert.ok(w.tasks.filter((t) => t.seriesId && t.day! >= "2026-12-04").every((t) => t.title === "Long run" && t.notes === "easy pace"))
      assert.equal(w.tasks.find((t) => t.id === id)!.title, "Run", "earlier copies untouched")

      const rev = w.revision
      yield* run(draftCommands(copy, live, {}))
      assert.equal((yield* ws).revision, rev, "a clean draft changes nothing")
    }),
  ))
