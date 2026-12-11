/**
 * Recurring tasks in the real Planner, across Feb 29, month ends, a DST change and a year end.
 * Tasks are made to repeat, completed, edited one at a time or for the whole series, moved,
 * deleted (this / future / all), un-repeated and undone while the clock jumps days ahead.
 * What must hold:
 *
 * - a series has one copy per day it lands on (a copy moved onto that day aside);
 * - from the day of the last command for 60 days, every day the rule names has a copy
 *   unless that day was skipped (deleted or moved away);
 * - a done task is never removed or changed except by a command on that task, or Undo;
 * - completing, editing, moving or deleting one occurrence changes no other task;
 * - "edit the series" retitles the template and undone copies from that copy's day (or today)
 *   on, and nothing before.
 *
 * Commands run one at a time (the Planner serialises them; tests/planner.tear.ts covers overlap).
 *
 *   tear test tests/recurrence.tear.ts --runs 200
 */
import { Effect, Exit, Layer, ManagedRuntime } from "effect"
import { TestClock } from "effect/testing"
import { assert, choice, host, knownBug, test, type Choice } from "@anomaly/tear/mbt"
import type { Command, RecurrenceRuleInput } from "../src/shared/commands.ts"
import { addDays } from "../src/shared/dates.ts"
import type { RecurrenceRule, Workspace } from "../src/shared/domain.ts"
import { occurrencesBetween } from "../src/shared/recurrence.ts"
import { Planner } from "../src/server/planner.ts"
import { WINDOW_FUTURE_DAYS } from "../src/server/reducer.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import type { StorageError } from "../src/server/errors.ts"
import { WorkspaceStore } from "../src/server/store.ts"

process.env.TZ = "Europe/Vienna"

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Sun 27 Feb 2028, 22:00 local: Feb 29 is two days off, DST starts on 26 Mar. */
const T0 = new Date(2028, 1, 27, 22, 0).getTime()

const RULES = ["daily", "daily2-until", "weekly-mon-thu", "weekly2", "monthly-31st", "monthly", "yearly-feb29"] as const
type RuleKind = (typeof RULES)[number]

type Act =
  | { op: "add"; day: "today" | "tomorrow" }
  | { op: "repeat"; id: string; rule: RuleKind }
  | { op: "unrepeat"; id: string }
  | { op: "done"; id: string; done: boolean }
  | { op: "editOne"; id: string }
  | { op: "editSeries"; id: string }
  | { op: "move"; id: string; day: "tomorrow" | null }
  | { op: "delete"; id: string; scope: "this" | "future" | "all" }
  | { op: "undo" }
  | { op: "wait"; ms: number }

type Reply = { ok: true } | { ok: false; error: string }

interface Snap {
  now: number
  today: string
  revision: number
  tasks: Workspace["tasks"]
  series: Workspace["series"]
}

interface App {
  rt: ManagedRuntime.ManagedRuntime<Planner.Service | TestClock.TestClock, StorageError>
  n: number
}

function rule(kind: RuleKind, today: string): typeof RecurrenceRuleInput.Type {
  switch (kind) {
    case "daily":
      return { freq: "daily", interval: 1 }
    case "daily2-until":
      return { freq: "daily", interval: 2, until: addDays(today, 9) }
    case "weekly-mon-thu":
      return { freq: "weekly", interval: 1, weekdays: [0, 3] }
    case "weekly2":
      return { freq: "weekly", interval: 2 }
    case "monthly-31st":
      return { freq: "monthly", interval: 1, start: "2028-01-31" }
    case "monthly":
      return { freq: "monthly", interval: 1 }
    case "yearly-feb29":
      return { freq: "yearly", interval: 1, start: "2028-02-29" }
  }
}

const dayOf = (d: "today" | "tomorrow" | null, s: Snap) => (d === null ? null : d === "today" ? s.today : addDays(s.today, 1))

function toCommand(a: Act, s: Snap, n: number): Command | null {
  switch (a.op) {
    case "add":
      return { _tag: "AddTask", title: `task ${n}`, day: dayOf(a.day, s) }
    case "repeat":
      return { _tag: "SetRecurrence", taskId: a.id, rule: rule(a.rule, s.today) }
    case "unrepeat":
      return { _tag: "SetRecurrence", taskId: a.id, rule: null }
    case "done":
      return { _tag: "SetTaskDone", id: a.id, done: a.done }
    case "editOne":
      return { _tag: "UpdateTask", id: a.id, title: `one ${n}` }
    case "editSeries":
      return { _tag: "UpdateTask", id: a.id, title: `series ${n}`, applyToSeries: true }
    case "move":
      return { _tag: "MoveTask", id: a.id, day: dayOf(a.day, s), beforeId: null }
    case "delete":
      return { _tag: "DeleteTask", id: a.id, scope: a.scope }
    case "undo":
      return { _tag: "Undo" }
    case "wait":
      return null
  }
}

const snapshot = (app: App): Promise<Snap> =>
  app.rt.runPromise(
    Effect.gen(function* () {
      const p = yield* Planner.Service
      const ws = yield* p.workspace
      const { now, today } = yield* p.now
      return { now, today, revision: ws.revision, tasks: ws.tasks, series: ws.series }
    }),
  )

async function run(app: App, a: Act): Promise<Reply> {
  if (a.op === "wait") {
    await app.rt.runPromise(TestClock.adjust(a.ms))
    return { ok: true }
  }
  const cmd = toCommand(a, await snapshot(app), ++app.n)!
  const exit = await app.rt.runPromiseExit(Planner.Service.use((p) => p.execute(cmd)))
  if (Exit.isSuccess(exit)) return { ok: true }
  const err = exit.cause.reasons.find((r) => r._tag === "Fail")
  if (!err) throw new Error(`defect: ${String(exit.cause)}`)
  return { ok: false, error: (err as { error: { _tag: string } }).error._tag }
}

export const planner = host<App, Act, Reply, Snap>({
  async open() {
    let n = 0
    const layer = Planner.layer({ refresh: false, newId: () => `t${++n}` }).pipe(
      Layer.provide(WorkspaceStore.layerMemory(emptyWorkspace())),
      Layer.provideMerge(TestClock.layer()),
    )
    const rt = ManagedRuntime.make(layer)
    await rt.runPromise(TestClock.setTime(T0))
    return { rt, n: 0 }
  },
  act: run,
  observe: snapshot,
  close: (app) => app.rt.dispose(),
})

interface State {
  /** The snapshot before this step, as JSON. */
  before: string
  /** The local day of the last command that materialized (null after Undo, until the next). */
  windowDay: string | null
  /** "series|day" pairs a copy was moved onto. */
  movedInto: string[]
  /** This step's action, and whether the planner accepted it. */
  last: Act | null
  ok: boolean
}

const doneKey = (t: Snap["tasks"][number]) => JSON.stringify([t.title, t.day, t.done, t.doneAt])
const sameIgnoringOrder = (t: Snap["tasks"][number]) => JSON.stringify({ ...t, order: 0 })

export default test<Act, State, { planner: typeof planner }>({
  id: "waymark-recurrence",
  description: "Recurring tasks: materialize, complete, edit, move, delete and un-repeat across day changes",
  maxSteps: 25,
  hosts: { planner },
  state: () => ({ before: "", windowDay: null, movedInto: [], last: null, ok: false }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.planner
    if (!s) return [choice<Act>({ op: "add", day: "today" })]
    const out: Choice<Act>[] = [
      choice<Act>({ op: "add", day: "today" }, 2),
      choice<Act>({ op: "add", day: "tomorrow" }),
      choice<Act>({ op: "undo" }),
      ...[HOUR, DAY, 3 * DAY, 10 * DAY, 90 * DAY].map((ms) => choice<Act>({ op: "wait", ms })),
    ]
    const plain = s.tasks.filter((t) => t.seriesId === null).slice(-2)
    for (const t of plain) for (const r of RULES) out.push(choice<Act>({ op: "repeat", id: t.id, rule: r }))
    // A few copies per series: the earliest, the first from today, a done one.
    const picks = new Set<string>()
    for (const sr of s.series) {
      const copies = s.tasks.filter((t) => t.seriesId === sr.id).sort((a, b) => (a.day ?? "").localeCompare(b.day ?? ""))
      for (const t of [copies[0], copies.find((c) => c.day !== null && c.day >= s.today), copies.find((c) => c.done)]) if (t) picks.add(t.id)
    }
    for (const t of plain) picks.add(t.id)
    for (const id of picks) {
      out.push(
        choice<Act>({ op: "done", id, done: true }, 2),
        choice<Act>({ op: "done", id, done: false }),
        choice<Act>({ op: "editOne", id }),
        choice<Act>({ op: "editSeries", id }),
        choice<Act>({ op: "move", id, day: "tomorrow" }),
        choice<Act>({ op: "move", id, day: null }),
        choice<Act>({ op: "delete", id, scope: "this" }),
        choice<Act>({ op: "delete", id, scope: "future" }),
        choice<Act>({ op: "delete", id, scope: "all" }),
        choice<Act>({ op: "unrepeat", id }),
        choice<Act>({ op: "repeat", id, rule: "weekly-mon-thu" }),
      )
    }
    return out
  },
  act(w, a) {
    const s = w.snapshots.planner
    w.state.before = JSON.stringify(s ?? null)
    w.state.last = a
    w.state.ok = false
    if (s && a.op === "move" && a.day !== null) {
      const t = s.tasks.find((x) => x.id === a.id)
      if (t?.seriesId) w.state.movedInto.push(`${t.seriesId}|${dayOf(a.day, s)}`)
    }
    w.hosts.planner.send(a)
  },
  reply(w, sent, reply) {
    const a = sent.action as Act
    const r = reply as Reply
    if (a.op === "wait" || !r.ok) return
    w.state.ok = true
    w.state.windowDay = a.op === "undo" ? null : w.snapshots.planner?.today ?? null
  },
  check(w) {
    const s = w.snapshots.planner
    const st = w.state
    const before = st.before ? (JSON.parse(st.before) as Snap | null) : null
    const a = st.last

    // One copy per series and day.
    const seen = new Map<string, number>()
    for (const t of s.tasks) if (t.seriesId && t.day) seen.set(`${t.seriesId}|${t.day}`, (seen.get(`${t.seriesId}|${t.day}`) ?? 0) + 1)
    for (const [k, n] of seen) {
      if (n <= 1 || st.movedInto.includes(k)) continue
      // Known: making a later-list copy repeat again schedules it today, even when the series
      // already has a done copy today. Which day it should take instead is a product decision.
      const [sid, day] = k.split("|")
      const was = a?.op === "repeat" ? before?.tasks.find((t) => t.id === a.id) : undefined
      if (was && was.day === null && s.tasks.some((t) => t.seriesId === sid && t.day === day && t.done))
        knownBug("backlog-copy-repeats-onto-a-done-day")
      assert(false, "one-copy-per-day", `${n} copies for ${k}`)
    }

    // Every occurrence in the window has a copy, unless skipped.
    if (st.windowDay) {
      const to = addDays(st.windowDay, WINDOW_FUTURE_DAYS)
      for (const sr of s.series) {
        const days = new Set(s.tasks.filter((t) => t.seriesId === sr.id).map((t) => t.day))
        for (const d of occurrencesBetween(sr.rule as RecurrenceRule, st.windowDay, to))
          if (!sr.skipped.includes(d)) assert(days.has(d), "no-occurrence-skipped", `series ${sr.id} has no copy on ${d}`)
      }
    }

    if (!before || !a || a.op === "undo" || a.op === "wait") return
    const target = "id" in a ? a.id : null

    // Done tasks stay, unless the command was on that task.
    for (const t of before.tasks) {
      if (!t.done || t.id === target) continue
      const now = s.tasks.find((x) => x.id === t.id)
      assert(now !== undefined, "done-task-kept", `done task ${t.id} (${t.day}) was removed by ${a.op}`)
      assert(doneKey(now!) === doneKey(t), "done-task-unchanged", `done task ${t.id} changed by ${a.op}: ${doneKey(t)} → ${doneKey(now!)}`)
    }

    // One occurrence: nothing else changes (orders may be renumbered; a day change may roll over).
    const rolled = before.tasks.some((t) => !t.done && t.day !== null && t.day < s.today)
    const one = a.op === "done" || a.op === "editOne" || a.op === "move" || (a.op === "delete" && a.scope === "this")
    if (one && !rolled && st.ok && !(a.op === "delete")) {
      const t = before.tasks.find((x) => x.id === target)!
      if (!s.tasks.some((x) => x.id === target)) {
        // Known: un-ticking a past recurring copy leaves an undone copy on a past day, and rollover
        // deletes missed copies (it skips the day). The copy, its notes and its entries' link go.
        if (a.op === "done" && !a.done && t.seriesId && t.day !== null && t.day < s.today) knownBug("unticked-past-copy-vanishes")
        assert(false, "target-kept", `${a.op} removed its own task ${target}`)
      }
    }
    if (one && !rolled && st.ok) {
      for (const t of before.tasks) {
        if (t.id === target) continue
        const now = s.tasks.find((x) => x.id === t.id)
        assert(now !== undefined, "others-kept", `${a.op} on ${target} removed ${t.id}`)
        assert(sameIgnoringOrder(now!) === sameIgnoringOrder(t), "others-unchanged", `${a.op} on ${target} changed ${t.id}`)
      }
      for (const sr of before.series) {
        const now = s.series.find((x) => x.id === sr.id)
        assert(now !== undefined, "series-kept", `${a.op} on ${target} removed series ${sr.id}`)
        assert(JSON.stringify({ ...now!, skipped: [] }) === JSON.stringify({ ...sr, skipped: [] }), "series-unchanged", `${a.op} on ${target} changed series ${sr.id}`)
      }
    }

    // Edit the series: template and undone copies from max(copy day, today) on; nothing earlier.
    if (a.op === "editSeries" && !rolled && st.ok) {
      const t = before.tasks.find((x) => x.id === a.id)
      const title = s.tasks.find((x) => x.id === a.id)?.title
      if (t?.seriesId && title) {
        const from = t.day && t.day > s.today ? t.day : s.today
        const sr = s.series.find((x) => x.id === t.seriesId)
        if (sr) assert(sr.title === title, "series-template-retitled", `template kept "${sr.title}"`)
        for (const c of s.tasks) {
          if (c.seriesId !== t.seriesId || c.id === t.id) continue
          const old = before.tasks.find((x) => x.id === c.id)
          if (!c.done && c.day && c.day >= from) assert(c.title === title, "series-copies-retitled", `${c.id} on ${c.day} kept "${c.title}"`)
          else if (old) assert(c.title === old.title, "earlier-copies-kept", `${c.id} on ${c.day} retitled`)
        }
      }
    }
  },
})
