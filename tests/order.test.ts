import assert from "node:assert/strict"
import { test } from "node:test"
import { Effect } from "effect"
import type { Task } from "../src/shared/domain.ts"
import { cloneDraft, placeOrder } from "../src/server/reducer.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { isNoopMove, landedAdds, placeInList, sortedDay } from "../src/client/lib/order.ts"
import { beyondSlop } from "../src/client/lib/hold.ts"

const DAY = "2026-12-07"
const task = (id: string, order: number, day: string | null = DAY, extra: Partial<Task> = {}): Task => ({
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

const ids = (tasks: readonly Task[], day: string | null = DAY) => sortedDay(tasks, day).map((t) => t.id)

/** Where the server's reducer puts `id` when moved before `beforeId` (null: bottom). */
function serverMove(tasks: Task[], id: string, beforeId: string | null): string[] {
  const d = cloneDraft({ ...emptyWorkspace(), tasks })
  const order = Effect.runSync(placeOrder(d, DAY, { beforeId, position: "bottom", excludeId: id }))
  const t = d.tasks.find((x) => x.id === id)!
  t.day = DAY
  t.order = order
  return ids(d.tasks as Task[])
}

/** The same move as the client shows it optimistically. */
function clientMove(tasks: Task[], id: string, beforeId: string | null): string[] {
  const { order, renumber } = placeInList(tasks, DAY, { beforeId, except: id })
  const next = tasks.map((t) => (renumber?.has(t.id) ? { ...t, order: renumber.get(t.id)! } : t))
  return ids(next.map((t) => (t.id === id ? { ...t, day: DAY, order } : t)))
}

test("optimistic move lands exactly where the server puts it, for every slot", () => {
  const lists: Task[][] = [
    [task("a", 1), task("b", 2), task("c", 3), task("d", 4)],
    // Equal orders (the server renumbers before splitting them).
    [task("a", 1), task("b", 2), task("c", 2), task("d", 3)],
    // Gaps already halved many times.
    [task("a", -1), task("b", -0.5), task("c", -0.25), task("d", 0), task("x", 1, "2026-12-08")],
  ]
  for (const list of lists) {
    for (const t of list) {
      for (const before of [null, ...list.filter((x) => x.day === DAY).map((x) => x.id)]) {
        if (before === t.id) continue
        assert.deepEqual(clientMove(list, t.id, before), serverMove(list, t.id, before), `${t.id} before ${before}`)
      }
    }
  }
})

test("new tasks go to the top or the bottom like on the server", () => {
  const list = [task("a", 3), task("b", 5)]
  assert.equal(placeInList(list, DAY, { top: true }).order, 2)
  assert.equal(placeInList(list, DAY, {}).order, 6)
  assert.equal(placeInList([], DAY, {}).order, 1)
  // Done tasks count: the list keeps one order for open and done rows.
  assert.equal(placeInList([task("a", 3, DAY, { done: true }), task("b", 5)], DAY, { top: true }).order, 2)
})

test("a drop back onto the same spot is recognised as no move", () => {
  const list = [task("a", 1), task("b", 2), task("c", 3)]
  assert.equal(isNoopMove(list, "a", DAY, "b"), true)
  assert.equal(isNoopMove(list, "a", DAY, "a"), true)
  assert.equal(isNoopMove(list, "a", DAY, "c"), false)
  assert.equal(isNoopMove(list, "c", DAY, null), true)
  assert.equal(isNoopMove(list, "b", DAY, null), false)
  assert.equal(isNoopMove(list, "a", "2026-12-08", null), false)
})

test("a snapshot that already holds a pending add retires its optimistic copy", () => {
  const prev = [task("a", 1)]
  const next = [task("a", 1), task("n1", 2, DAY, { title: "Buy milk" })]
  const add = { _tag: "AddTask", title: " Buy milk ", day: DAY } as const
  const other = { _tag: "AddTask", title: "Call Bob", day: DAY } as const
  assert.deepEqual([...landedAdds(prev, next, [add, other, null])], [0])
  // Two identical adds, one landed: only one is retired.
  assert.deepEqual([...landedAdds(prev, next, [add, add])], [0])
  // A task that was already there doesn't count.
  assert.deepEqual([...landedAdds(next, next, [add])], [])
  assert.deepEqual([...landedAdds(null, next, [add])], [])
})

test("long-press: a finger that wanders past the slop is a scroll", () => {
  assert.equal(beyondSlop(3, 4), false)
  assert.equal(beyondSlop(0, 9), true)
  assert.equal(beyondSlop(-6, -6), true)
})
