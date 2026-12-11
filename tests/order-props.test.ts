import assert from "node:assert/strict"
import { Result } from "effect"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/node"
import type { Task } from "../src/shared/domain.ts"
import { applyOptimistic } from "../src/shared/optimistic.ts"
import { isNoopMove, sortedDay } from "../src/shared/order.ts"
import { applyCommand, cloneDraft, makeCtx } from "../src/server/reducer.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { T0 } from "./helpers.ts"

/**
 * Task order, checked for every list: the server's MoveTask puts the task exactly before
 * `beforeId` (or at the end), the client's optimistic move agrees with it order for order,
 * and `isNoopMove` is true exactly when the move changes nothing.
 */

const DAY = "2026-12-07"
const OTHER = "2026-12-08"

const mk = (i: number, order: number, day: string | null): Task => ({
  id: `k${i}`,
  title: `k${i}`,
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
})

/** Small orders with halves, so equal and touching neighbours come up often. */
const order = gen.int({ min: -4, max: 8 }).map((n) => n / 2)
const tasks = gen
  .array(gen.tuple(order, gen.constantFrom<string | null>(DAY, DAY, OTHER, null)), { minLength: 1, maxLength: 7 })
  .map((xs) => xs.map(([o, day], i) => mk(i, o, day)))

const ids = (ts: readonly Task[], day: string | null) => sortedDay(ts, day).map((t) => t.id)

function serverMove(ts: Task[], id: string, day: string | null, beforeId: string | null): Task[] {
  const d = cloneDraft({ ...emptyWorkspace(), tasks: ts })
  Result.getOrThrow(applyCommand(d, { _tag: "MoveTask", id, day, beforeId }, makeCtx(T0, () => "x")))
  return d.tasks as Task[]
}

propTest(
  "MoveTask lands before beforeId, client and server agree, isNoopMove iff nothing moves",
  property(tasks, gen.int({ min: 0, max: 6 }), gen.int({ min: 0, max: 7 }), gen.constantFrom("own", "own", DAY, null), (ts, m, b, to, cx) => {
    const mi = m % ts.length
    const mover = ts[mi].id
    // Mostly a move within the mover's own list, sometimes into another one.
    const day = to === "own" ? ts[mi].day : to
    const target = sortedDay(ts, day, mover)
    // Index target.length (and beyond) means "to the end".
    const beforeId = target[b]?.id ?? null
    cx.collect(ts[mi].day === day ? "same list" : "other list")

    const server = serverMove(ts, mover, day, beforeId)
    const expected = target.map((t) => t.id)
    expected.splice(beforeId ? expected.indexOf(beforeId) : expected.length, 0, mover)
    assert.deepEqual(ids(server, day), expected, "server-lands-before")
    assert.equal(new Set(server.map((t) => t.id)).size, ts.length, "no-lost-or-duplicated-task")

    const client = applyOptimistic({ ...emptyWorkspace(), tasks: ts }, { _tag: "MoveTask", id: mover, day, beforeId }, 1).tasks
    const orders = (xs: readonly Task[]) => Object.fromEntries(sortedDay(xs, day).map((t) => [t.id, t.order]))
    assert.deepEqual(orders(client), orders(server), "client-agrees-with-server")

    const unchanged = ts[mi].day === day && ids(ts, day).join() === ids(server, day).join()
    assert.equal(isNoopMove(ts, mover, day, beforeId), unchanged, "noop-iff-unchanged")
  }),
)
