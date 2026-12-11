/**
 * The Planner under sequences of commands: tasks, timer, logged time, quests, undo and the clock
 * moving (across midnight too). It drives the real Planner (reducer, rollover, undo stack) on an
 * in-memory store and an Effect TestClock, and checks what must hold whatever happened:
 *
 * - logged time never overlaps, ends after it starts and never in the future;
 * - the timer runs on a task that exists, from a moment that has passed;
 * - every list's order is strict and no task is lost or duplicated, even when two commands overlap;
 * - every accepted command raises the revision by exactly one;
 * - Undo restores the workspace from before the command it undoes;
 * - time already logged is never lost by anything but deleting or editing an entry, Undo, or
 *   moving the timer's start later (which gives back time it had taken over).
 *
 * Steps run up to two commands at once (`concurrency: 2`); `--concurrency 1` runs them one by one.
 *
 *   pnpm test:tear        (tear test tests/planner.tear.ts --runs 200)
 */
import { Effect, Exit, Layer, ManagedRuntime } from "effect"
import { TestClock } from "effect/testing"
import { assert, choice, expect, host, knownBug, test, type Choice } from "@anomaly/tear/mbt"
import type { Command } from "../src/shared/commands.ts"
import { addDays } from "../src/shared/dates.ts"
import { MIN_TIMER_ENTRY_MS } from "../src/shared/entries.ts"
import type { Workspace } from "../src/shared/domain.ts"
import { Planner } from "../src/server/planner.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import type { StorageError } from "../src/server/errors.ts"
import { WorkspaceStore } from "../src/server/store.ts"

process.env.TZ = "Europe/Vienna"

const SEC = 1000
const MIN = 60 * SEC
/** Wed 2 Dec 2026, 22:00 local: a few hours of waiting cross midnight. */
const T0 = new Date(2026, 11, 2, 22, 0).getTime()

type Act =
  | { op: "add"; day: string | null; before?: string }
  | { op: "move"; id: string; day: string | null; before: string | null }
  | { op: "done"; id: string; done: boolean }
  | { op: "delete"; id: string }
  | { op: "start"; id: string }
  | { op: "stop" }
  | { op: "setStart"; by: number }
  | { op: "log"; taskId: string | null; endAgo: number; len: number }
  | { op: "editEntry"; id: string; startBy: number; endBy: number }
  | { op: "deleteEntry"; id: string }
  | { op: "quest"; status: "active" | "completed"; goal: number | null }
  | { op: "undo" }
  | { op: "wait"; ms: number }

type Reply = { ok: true; revision: number } | { ok: false; error: string }

interface Snap {
  now: number
  today: string
  revision: number
  tasks: Workspace["tasks"]
  entries: Workspace["entries"]
  timer: Workspace["timer"]
  quests: Workspace["quests"]
}

interface App {
  rt: ManagedRuntime.ManagedRuntime<Planner.Service | TestClock.TestClock, StorageError>
  title: number
}

const initial = (): Workspace => ({
  ...emptyWorkspace(),
  quests: [{ id: "q0", title: "Aim", description: "", color: "#000000", icon: "◆", status: "active", order: 1, createdAt: 0, completedAt: null }],
})

const toCommand = (a: Act, s: Snap, n: number): Command | null => {
  switch (a.op) {
    case "add":
      return { _tag: "AddTask", title: `task ${n}`, day: a.day, questId: n % 2 ? "q0" : null, ...(a.before ? { beforeId: a.before } : {}) }
    case "move":
      return { _tag: "MoveTask", id: a.id, day: a.day, beforeId: a.before }
    case "done":
      return { _tag: "SetTaskDone", id: a.id, done: a.done }
    case "delete":
      return { _tag: "DeleteTask", id: a.id }
    case "start":
      return { _tag: "StartTimer", taskId: a.id }
    case "stop":
      return { _tag: "StopTimer" }
    case "setStart":
      // Relative to the running timer's start (or to now, to hit "no timer running").
      return { _tag: "SetTimerStart", start: (s.timer?.start ?? s.now) + a.by }
    case "log":
      return { _tag: "LogTime", taskId: a.taskId, start: s.now - a.endAgo - a.len, end: s.now - a.endAgo }
    case "editEntry": {
      const e = s.entries.find((x) => x.id === a.id)
      return e ? { _tag: "UpdateEntry", id: a.id, start: e.start + a.startBy, end: e.end + a.endBy } : null
    }
    case "deleteEntry":
      return { _tag: "DeleteEntry", id: a.id }
    case "quest":
      return { _tag: "UpdateQuest", id: "q0", status: a.status, weeklyGoalHours: a.goal }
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
      return { now, today, revision: ws.revision, tasks: ws.tasks, entries: ws.entries, timer: ws.timer, quests: ws.quests }
    }),
  )

export const planner = host<App, Act, Reply, Snap>({
  async open() {
    let n = 0
    const layer = Planner.layer({ refresh: false, newId: () => `t${++n}` }).pipe(
      Layer.provide(WorkspaceStore.layerMemory(initial())),
      Layer.provideMerge(TestClock.layer()),
    )
    const rt = ManagedRuntime.make(layer)
    await rt.runPromise(TestClock.setTime(T0))
    return { rt, title: 0 }
  },
  act: run,
  // Overlapping commands: every action of a round starts before any finishes.
  round: (app, actions) => Promise.all(actions.map((a) => run(app, a))),
  observe: snapshot,
  close: (app) => app.rt.dispose(),
})

async function run(app: App, a: Act): Promise<Reply> {
  if (a.op === "wait") {
    await app.rt.runPromise(TestClock.adjust(a.ms))
    return { ok: true, revision: -1 }
  }
  const cmd = toCommand(a, await snapshot(app), ++app.title)
  if (!cmd) return { ok: false, error: "gone" }
  const exit = await app.rt.runPromiseExit(Planner.Service.use((p) => p.execute(cmd)))
  if (Exit.isSuccess(exit)) return { ok: true, revision: exit.value.revision }
  const err = exit.cause.reasons.find((r) => r._tag === "Fail")
  if (!err) throw new Error(`defect: ${String(exit.cause)}`)
  return { ok: false, error: (err as { error: { _tag: string } }).error._tag }
}

/** What the planner can't tell us: counts from replies, the step's "before", Undo's history. */
interface State {
  step: number
  /** Actions acted this step. */
  width: number
  /** Tasks there should be, from replies; null after Undo until the next step resyncs it. */
  tasks: number | null
  revision: number
  /** The revisions answered this step. */
  revs: number[]
  /** Time logged up to the start of this step, and whether an action this step may remove some. */
  before: { start: number; end: number }[]
  mayDrop: boolean
  /** Time was logged by hand while the timer ran (since it last stopped). */
  loggedUnderTimer: boolean
  /** The workspace at the start of this step, as JSON with its day. */
  start: string
  /** Workspaces before each command Undo would undo, newest last (a suffix of the real stack). */
  history: string[]
  /** What this step's lone Undo must have restored. */
  undoWant: string | null
}

const content = (s: Pick<Snap, "tasks" | "entries" | "timer" | "quests">) =>
  JSON.stringify({ tasks: s.tasks, entries: s.entries, timer: s.timer, quests: s.quests })

/** The parts of [a, b) no span covers. */
function uncovered(spans: { start: number; end: number }[], a: number, b: number): [number, number][] {
  const out: [number, number][] = []
  let at = a
  for (const s of [...spans].sort((x, y) => x.start - y.start)) {
    if (s.end <= at) continue
    if (s.start >= b) break
    if (s.start > at) out.push([at, s.start])
    at = Math.max(at, s.end)
  }
  if (at < b) out.push([at, b])
  return out
}

export default test<Act, State, { planner: typeof planner }>({
  id: "waymark-planner",
  description: "Planner commands, timer, logged time, undo and rollover",
  maxSteps: 20,
  concurrency: 2,
  hosts: { planner },
  state: () => ({ step: 0, width: 0, tasks: 0, revision: 0, revs: [], before: [], mayDrop: false, loggedUnderTimer: false, start: "", history: [], undoWant: null }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.planner
    if (!s) return [choice<Act>({ op: "wait", ms: MIN })]
    const today = s.today
    const tomorrow = addDays(today, 1)
    const ids = s.tasks.map((t) => t.id)
    const out: Choice<Act>[] = [
      choice<Act>({ op: "add", day: today }, 3),
      choice<Act>({ op: "add", day: tomorrow }),
      choice<Act>({ op: "add", day: null }),
      choice<Act>({ op: "stop" }),
      ...[-5 * MIN, -90 * MIN, 2 * MIN, 10 * MIN].map((by) => choice<Act>({ op: "setStart", by })),
      choice<Act>({ op: "undo" }, 2),
      choice<Act>({ op: "quest", status: "completed", goal: 5 }),
      choice<Act>({ op: "quest", status: "active", goal: null }),
      ...[10 * SEC, 25 * SEC, 45 * SEC, 5 * MIN, 3 * 60 * MIN].map((ms) => choice<Act>({ op: "wait", ms })),
      choice<Act>({ op: "log", taskId: null, endAgo: 2 * MIN, len: 30 * MIN }),
    ]
    for (const id of ids.slice(-4)) {
      out.push(
        choice<Act>({ op: "start", id }, 2),
        choice<Act>({ op: "done", id, done: true }),
        choice<Act>({ op: "done", id, done: false }),
        choice<Act>({ op: "delete", id }),
        choice<Act>({ op: "move", id, day: today, before: ids[0] === id ? null : ids[0] }),
        choice<Act>({ op: "move", id, day: tomorrow, before: null }),
        choice<Act>({ op: "add", day: today, before: id }),
        choice<Act>({ op: "log", taskId: id, endAgo: 0, len: 10 * SEC }),
        choice<Act>({ op: "log", taskId: id, endAgo: 20 * SEC, len: 5 * MIN }),
      )
    }
    for (const e of s.entries.slice(-3)) {
      out.push(
        choice<Act>({ op: "editEntry", id: e.id, startBy: -MIN, endBy: 0 }),
        choice<Act>({ op: "editEntry", id: e.id, startBy: 0, endBy: 30 * SEC }),
        choice<Act>({ op: "deleteEntry", id: e.id }),
      )
    }
    return out
  },
  act(w, a) {
    const st = w.state
    const s = w.snapshots.planner
    if (st.step !== w.step) {
      st.step = w.step
      st.width = 0
      st.revs = []
      // Every span logged so far must stay logged (or under the running timer), unless the last
      // step deleted or edited an entry or undid something: then start again from what is there.
      const entries = s.entries.map((e) => ({ start: e.start, end: e.end }))
      st.before = st.mayDrop ? entries : [...st.before, ...entries]
      st.mayDrop = false
      if (!s.timer) st.loggedUnderTimer = false
      st.undoWant = null
      st.start = JSON.stringify({ today: s.today, content: content(s) })
      if (st.tasks === null) st.tasks = s.tasks.length
    }
    st.width++
    if (a.op === "undo" || a.op === "editEntry" || a.op === "deleteEntry" || (a.op === "setStart" && a.by > 0)) st.mayDrop = true
    if (a.op === "log" && s.timer) st.loggedUnderTimer = true
    w.hosts.planner.send(a)
  },
  reply(w, sent, reply) {
    const st = w.state
    const a = sent.action as Act
    const r = reply as Reply
    if (a.op === "wait" || !r.ok) return
    assert(!st.revs.includes(r.revision), "distinct-revisions", `two commands answered revision ${r.revision}`)
    st.revs.push(r.revision)
    st.revision++
    if (a.op === "add" && st.tasks !== null) st.tasks++
    if (a.op === "delete" && st.tasks !== null) st.tasks--
    if (a.op === "undo") {
      st.tasks = null
      const want = st.history.pop()
      // Only a lone Undo in its step, of a command whose "before" we saw, with no day change since.
      // Undo rolls a snapshot from before midnight forward (unfinished tasks move to today), so
      // compare only when the restored workspace had nothing to roll over.
      if (st.width === 1 && want !== undefined) {
        const { content: c } = JSON.parse(want) as { content: string }
        const today = JSON.parse(st.start).today as string
        const stale = (JSON.parse(c) as Snap).tasks.some((t) => !t.done && t.day !== null && t.day < today)
        if (!stale) st.undoWant = c
      }
    } else if (st.width === 1) {
      st.history.push(st.start)
    } else {
      st.history = []
    }
  },
  check(w) {
    const s = w.snapshots.planner
    const st = w.state

    const es = [...s.entries].sort((a, b) => a.start - b.start)
    for (const e of es) assert(e.end > e.start && e.end <= s.now, "entry-in-the-past", `entry ${e.id} [${e.start}, ${e.end}) at ${s.now}`)
    for (let i = 1; i < es.length; i++)
      assert(es[i].start >= es[i - 1].end, "entries-dont-overlap", `${es[i - 1].id} and ${es[i].id} overlap`)

    if (s.timer) {
      assert(s.tasks.some((t) => t.id === s.timer!.taskId), "timer-task-exists", `timer on missing task ${s.timer.taskId}`)
      assert(s.timer.start <= s.now, "timer-started-in-the-past")
    }

    expect(new Set(s.tasks.map((t) => t.id)).size, "task-ids-unique").toEqual(s.tasks.length)
    if (st.tasks !== null) expect(s.tasks.length, "no-lost-or-extra-tasks").toEqual(st.tasks)
    const lists = new Map<string, number[]>()
    for (const t of s.tasks) lists.set(String(t.day), [...(lists.get(String(t.day)) ?? []), t.order])
    for (const orders of lists.values()) expect(new Set(orders).size, "orders-strict").toEqual(orders.length)

    expect(s.revision, "revision-counts-commands").toEqual(st.revision)

    if (st.undoWant !== null) expect(content(s), "undo-restores").toEqual(st.undoWant)

    if (!st.mayDrop) {
      const now = [...s.entries.map((e) => ({ start: e.start, end: e.end })), ...(s.timer ? [{ start: s.timer.start, end: s.now }] : [])]
      const lost = st.before.flatMap((b) => uncovered(now, b.start, b.end))
      // Known: a timer that continued a block, with time then logged by hand over most of that
      // block, logs only remainders of 30s or more when it stops, so a shorter remainder of the
      // continued block is dropped ("hand-logged time wins; the timer only fills the gaps").
      if (lost.length && st.loggedUnderTimer && lost.every(([a, b]) => b - a < MIN_TIMER_ENTRY_MS))
        knownBug("short-remainder-of-a-continued-block")
      for (const [a, b] of lost) assert(false, "logged-time-kept", `time logged in [${a - T0}, ${b - T0}) ms after T0 was lost`)
    }
  },
})
