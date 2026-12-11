import assert from "node:assert/strict"
import { Effect, Exit } from "effect"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/node"
import type { Command } from "../src/shared/commands.ts"
import type { Task, Workspace } from "../src/shared/domain.ts"
import { applyOptimistic } from "../src/shared/optimistic.ts"
import { applyCommand, cloneDraft, makeCtx } from "../src/server/reducer.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { T0, TODAY } from "./helpers.ts"

/**
 * What the client shows right after a task command (applyOptimistic) is what the next snapshot
 * from the server holds, for every task command the server accepts: same lists, same order,
 * same fields.
 */

const DAYS = [TODAY, "2026-12-03", null] as const
const day = gen.constantFrom<string | null>(...DAYS)

const task = (i: number, order: number, d: string | null, start: number | null, done: boolean): Task => ({
  id: `k${i}`,
  title: `k${i}`,
  notes: "",
  questId: i % 2 ? "q1" : null,
  day: d,
  startMinute: d ? start : null,
  durationMinutes: null,
  done,
  doneAt: done ? T0 - 1 : null,
  order,
  createdAt: 0,
  seriesId: null,
})

const workspace = gen
  .tuple(
    gen.array(gen.tuple(gen.int({ min: -2, max: 6 }), day, gen.option(gen.constantFrom(540, 600)), gen.bool(0.2)), { minLength: 1, maxLength: 6 }),
    gen.constantFrom<"top" | "bottom">("bottom", "top"),
  )
  .map(([ts, pos]): Workspace => {
    const ws = emptyWorkspace()
    return {
      ...ws,
      settings: { ...ws.settings, newTaskPosition: pos },
      quests: [{ id: "q1", title: "Q", description: "", color: "#000000", icon: "◆", status: "active", order: 1, createdAt: 0, completedAt: null }],
      tasks: ts.map(([o, d, s, done], i) => task(i, o / 2, d, s, done)),
    }
  })

/** A task id by index into the workspace (wrapped), so every command refers to a real task. */
const ref = gen.int({ min: 0, max: 5 })
const optDay = gen.oneOf(gen.constant(undefined), day)
const command = gen.oneOf(
  gen.record({ t: gen.constant("AddTask"), day: optDay, before: gen.option(ref), start: gen.option(gen.constant(480)) }),
  gen.record({ t: gen.constant("UpdateTask"), id: ref, day: optDay, start: gen.option(gen.constant(720)), questId: gen.option(gen.constant("q1")) }),
  gen.record({ t: gen.constant("MoveTask"), id: ref, day, before: gen.option(ref) }),
  gen.record({ t: gen.constant("SetTaskDone"), id: ref, done: gen.bool() }),
  gen.record({ t: gen.constant("DeleteTask"), id: ref }),
)

function toCommand(ws: Workspace, c: any): Command {
  const id = (i: number) => ws.tasks[i % ws.tasks.length].id
  const strip = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T
  switch (c.t) {
    case "AddTask":
      return strip({ _tag: "AddTask", title: "new", day: c.day, beforeId: c.before === null ? undefined : id(c.before), startMinute: c.start ?? undefined })
    case "UpdateTask":
      return strip({ _tag: "UpdateTask", id: id(c.id), day: c.day, startMinute: c.start ?? undefined, questId: c.questId ?? undefined })
    case "MoveTask":
      return { _tag: "MoveTask", id: id(c.id), day: c.day, beforeId: c.before === null ? null : id(c.before) }
    case "SetTaskDone":
      return { _tag: "SetTaskDone", id: id(c.id), done: c.done }
    default:
      return { _tag: "DeleteTask", id: id(c.id) }
  }
}

/** Each list in display order, tasks by title with the fields a row shows. */
const view = (ws: Workspace) =>
  DAYS.map((d) =>
    ws.tasks
      .filter((t) => t.day === d)
      .sort((a, b) => a.order - b.order)
      .map((t) => ({ title: t.title, day: t.day, order: t.order, done: t.done, questId: t.questId, startMinute: t.startMinute })),
  )

propTest(
  "the optimistic client shows what the server commits, for every accepted task command",
  property(workspace, command, (ws, c, cx) => {
    const cmd = toCommand(ws, c)
    const d = cloneDraft(ws)
    const exit = Effect.runSyncExit(applyCommand(d, cmd, makeCtx(T0, () => "new-id")))
    cx.collect(`${cmd._tag} ${Exit.isSuccess(exit) ? "ok" : "rejected"}`)
    if (!Exit.isSuccess(exit)) return
    const client = applyOptimistic(ws, cmd, 1)
    assert.deepEqual(view({ ...client, tasks: client.tasks.map((t) => (t.id.startsWith("pending-") ? { ...t, title: "new" } : t)) }), view(d as Workspace), "client-matches-server")
  })
    // Found by this property: a backlog task added (or moved there by UpdateTask) kept its time of day on the client.
    .example([{ ...emptyWorkspace(), tasks: [task(0, 0, TODAY, 540, false)] }, { t: "AddTask", day: undefined, before: null, start: 480 }])
    .example([{ ...emptyWorkspace(), tasks: [task(0, 0, TODAY, 540, false)] }, { t: "UpdateTask", id: 0, day: null, start: null, questId: null }]),
)
