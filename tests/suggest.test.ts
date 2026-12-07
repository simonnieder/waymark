import assert from "node:assert/strict"
import { test } from "node:test"
import type { Quest, Task, Workspace } from "../src/shared/domain.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { allDoneOn, laterSuggestions } from "../src/client/lib/suggest.ts"

const TODAY = "2026-12-02"
const quest = (id: string, order: number, status: Quest["status"] = "active"): Quest => ({
  id,
  title: id,
  description: "",
  color: "#888888",
  icon: "",
  status,
  order,
  createdAt: 0,
  completedAt: null,
})
let n = 0
const task = (title: string, day: string | null, extra: Partial<Task> = {}): Task => ({
  id: title,
  title,
  notes: "",
  questId: null,
  day,
  startMinute: null,
  durationMinutes: null,
  done: false,
  doneAt: null,
  order: ++n,
  createdAt: 0,
  seriesId: null,
  ...extra,
})
const ws = (tasks: Task[], quests: Quest[] = []): Workspace => ({ ...emptyWorkspace(), quests, tasks })

test("all done only when the day had tasks and every one is done (within the filter)", () => {
  const a = task("a", TODAY, { done: true, questId: "q1" })
  const b = task("b", TODAY, { questId: "q2" })
  assert.equal(allDoneOn(ws([]), TODAY, TODAY), false)
  assert.equal(allDoneOn(ws([a]), TODAY, TODAY), true)
  assert.equal(allDoneOn(ws([a, b]), TODAY, TODAY), false)
  assert.equal(allDoneOn(ws([a, b]), TODAY, TODAY, "q1"), true)
  assert.equal(allDoneOn(ws([a, b]), TODAY, TODAY, "q3"), false)
  // Past days never suggest.
  assert.equal(allDoneOn(ws([task("p", "2026-12-01", { done: true })]), "2026-12-01", TODAY), false)
  // A running task is still open.
  assert.equal(allDoneOn({ ...ws([a]), timer: { taskId: "a", start: 0 } }, TODAY, TODAY), false)
})

test("suggestions: later list by aim order, then the coming week by day; skips done, repeating, inactive aims", () => {
  const quests = [quest("q2", 2), quest("q1", 1), quest("old", 3, "completed")]
  const tasks = [
    task("none", null),
    task("l2", null, { questId: "q2" }),
    task("l1", null, { questId: "q1" }),
    task("ldone", null, { done: true }),
    task("lold", null, { questId: "old" }),
    task("fri", "2026-12-04"),
    task("thu", "2026-12-03"),
    task("rep", "2026-12-03", { seriesId: "s1" }),
    task("far", "2026-12-20"),
    task("today", TODAY),
  ]
  const ids = (xs: Task[]) => xs.map((t) => t.id)
  assert.deepEqual(ids(laterSuggestions(ws(tasks, quests), TODAY, TODAY)), ["l1", "l2", "none", "thu", "fri"])
  assert.deepEqual(ids(laterSuggestions(ws(tasks, quests), TODAY, TODAY, null, 2)), ["l1", "l2"])
  assert.deepEqual(ids(laterSuggestions(ws(tasks, quests), TODAY, TODAY, "q2")), ["l2"])
  assert.deepEqual(ids(laterSuggestions(ws(tasks, quests), TODAY, TODAY, "")), ["none", "thu", "fri"])
  // Viewing Thursday: upcoming starts after it.
  assert.deepEqual(ids(laterSuggestions(ws(tasks, quests), "2026-12-03", TODAY, "")), ["none", "fri"])
})
