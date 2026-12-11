/**
 * Two clients on one Planner. Client A is the web client's sync state (src/client/lib/sync.ts):
 * it applies its commands optimistically, sends them, and takes snapshots from the SSE stream
 * and from GETs. Client B (the MCP agent) sends commands straight to the Planner. The network
 * is explicit: each of A's requests reaches the server, each answer comes back, each SSE push
 * and each GET response arrives as its own step, in any order the network allows (requests
 * and answers in any order; pushes in order; a GET answer may arrive late).
 *
 * - once every request, answer, push and GET is in, A shows exactly the server's workspace
 *   and has nothing pending;
 * - a rejected command leaves nothing pending behind;
 * - an answered command stays pending only until a snapshot at its revision arrives.
 *
 *   tear test tests/sync.tear.ts --runs 200
 */
import { Effect, Exit, Layer, ManagedRuntime, PubSub, Scope } from "effect"
import { TestClock } from "effect/testing"
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt"
import type { Command, CommandResult } from "../src/shared/commands.ts"
import { addDays } from "../src/shared/dates.ts"
import type { Workspace } from "../src/shared/domain.ts"
import { isPendingId } from "../src/shared/optimistic.ts"
import { makeSync, type Pending, type Sync } from "../src/client/lib/sync.ts"
import { Planner } from "../src/server/planner.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import type { StorageError } from "../src/server/errors.ts"
import { WorkspaceStore } from "../src/server/store.ts"

process.env.TZ = "Europe/Vienna"

const T0 = new Date(2026, 11, 2, 10, 0).getTime()
const TODAY = "2026-12-02"
const TOMORROW = addDays(TODAY, 1)

/** What a client does to a task, or to nothing in particular. */
type Intent =
  | { k: "add"; title: string; day: string | null }
  | { k: "done"; id: string; done: boolean }
  | { k: "move"; id: string; day: string | null }
  | { k: "retitle"; id: string; title: string }
  | { k: "delete"; id: string }
  | { k: "log"; minutesAgo: number }
  | { k: "undo" }

type Act =
  | { op: "aSend"; intent: Intent }
  | { op: "deliver"; i: number }
  | { op: "answer"; i: number }
  | { op: "push" }
  | { op: "getStart" }
  | { op: "getEnd"; i: number }
  | { op: "bSend"; intent: Intent }
  | { op: "settleAll" }

type Reply = { ok: boolean; error?: string }

interface App {
  rt: ManagedRuntime.ManagedRuntime<Planner.Service | TestClock.TestClock, StorageError>
  sub: PubSub.Subscription<Workspace>
  a: Sync
  /** A's requests on their way to the server. */
  requests: { cmd: Command; p: Pending | null }[]
  /** Answers on their way back to A. */
  answers: { p: Pending | null; result: CommandResult }[]
  /** SSE pushes on their way to A, in order. */
  pushes: Workspace[]
  /** GET answers on their way to A. */
  gets: Workspace[]
  /** Seqs of A's commands the server rejected (and A has been told). */
  rejected: number[]
}

interface Snap {
  server: Workspace
  view: Workspace | null
  clientRevision: number | null
  pending: { seq: number; tag: string; rev: number | null }[]
  inFlight: { requests: number; answers: number; pushes: number; gets: number }
  rejected: number[]
}

function toCommand(x: Intent): Command {
  switch (x.k) {
    case "add":
      return { _tag: "AddTask", title: x.title, day: x.day }
    case "done":
      return { _tag: "SetTaskDone", id: x.id, done: x.done }
    case "move":
      return { _tag: "MoveTask", id: x.id, day: x.day, beforeId: null }
    case "retitle":
      return { _tag: "UpdateTask", id: x.id, title: x.title }
    case "delete":
      return { _tag: "DeleteTask", id: x.id }
    case "log":
      return { _tag: "LogTime", taskId: null, start: T0 - (x.minutesAgo + 30) * 60_000, end: T0 - x.minutesAgo * 60_000 }
    case "undo":
      return { _tag: "Undo" }
  }
}

const run = <A, E>(app: App, eff: Effect.Effect<A, E, Planner.Service>) => app.rt.runPromiseExit(eff)

/** The server runs a command: its commits go out on the SSE stream, its answer comes back. */
async function serve(app: App, cmd: Command): Promise<CommandResult> {
  const exit = await run(app, Planner.Service.use((p) => p.execute(cmd)))
  await drain(app)
  if (Exit.isSuccess(exit)) return { ok: true, revision: exit.value.revision }
  const err = exit.cause.reasons.find((r) => r._tag === "Fail")
  if (!err) throw new Error(`defect: ${String(exit.cause)}`)
  const e = (err as unknown as { error: { _tag: string; message: string } }).error
  return { ok: false, error: { _tag: e._tag, message: e.message } }
}

async function drain(app: App) {
  const got = await app.rt.runPromise(
    Effect.gen(function* () {
      const n = yield* PubSub.remaining(app.sub)
      return n > 0 ? yield* PubSub.takeUpTo(app.sub, n) : []
    }),
  )
  app.pushes.push(...got)
}

async function act(app: App, a: Act): Promise<Reply> {
  switch (a.op) {
    case "aSend": {
      const cmd = toCommand(a.intent)
      app.requests.push({ cmd, p: app.a.begin(cmd) })
      return { ok: true }
    }
    case "deliver": {
      const [req] = app.requests.splice(a.i, 1)
      const result = await serve(app, req.cmd)
      app.answers.push({ p: req.p, result })
      return { ok: result.ok, ...(result.ok ? {} : { error: result.error._tag }) }
    }
    case "answer": {
      const [ans] = app.answers.splice(a.i, 1)
      app.a.settle(ans.p, ans.result)
      if (!ans.result.ok && ans.p) app.rejected.push(ans.p.seq)
      return { ok: true }
    }
    case "push":
      app.a.accept(app.pushes.shift()!)
      return { ok: true }
    case "getStart": {
      const exit = await run(app, Planner.Service.use((p) => p.materialize()))
      await drain(app)
      if (Exit.isSuccess(exit)) app.gets.push(exit.value)
      return { ok: Exit.isSuccess(exit) }
    }
    case "getEnd": {
      const [ws] = app.gets.splice(a.i, 1)
      app.a.accept(ws)
      return { ok: true }
    }
    case "bSend": {
      const result = await serve(app, toCommand(a.intent))
      return { ok: result.ok, ...(result.ok ? {} : { error: result.error._tag }) }
    }
    case "settleAll": {
      while (app.requests.length) await act(app, { op: "deliver", i: 0 })
      while (app.answers.length) await act(app, { op: "answer", i: 0 })
      while (app.pushes.length) await act(app, { op: "push" })
      while (app.gets.length) await act(app, { op: "getEnd", i: 0 })
      return { ok: true }
    }
  }
}

export const clients = host<App, Act, Reply, Snap>({
  async open() {
    let n = 0
    const layer = Planner.layer({ refresh: false, newId: () => `t${++n}` }).pipe(
      Layer.provide(WorkspaceStore.layerMemory(emptyWorkspace())),
      Layer.provideMerge(TestClock.layer()),
    )
    const rt = ManagedRuntime.make(layer)
    await rt.runPromise(TestClock.setTime(T0))
    const scope = await rt.runPromise(Scope.make())
    const sub = await rt.runPromise(Planner.Service.use((p) => p.changes).pipe(Scope.provide(scope)))
    const app: App = { rt, sub, a: makeSync(), requests: [], answers: [], pushes: [], gets: [], rejected: [] }
    // The page loads: GET the workspace.
    app.a.accept(await rt.runPromise(Planner.Service.use((p) => p.workspace)))
    return app
  },
  act,
  observe: async (app) => ({
    server: await app.rt.runPromise(Planner.Service.use((p) => p.workspace)),
    view: app.a.view(),
    clientRevision: app.a.server?.revision ?? null,
    pending: app.a.pending.map((p) => ({ seq: p.seq, tag: p.cmd._tag, rev: p.rev })),
    inFlight: { requests: app.requests.length, answers: app.answers.length, pushes: app.pushes.length, gets: app.gets.length },
    rejected: [...app.rejected],
  }),
  close: (app) => app.rt.dispose(),
})

/** What either client can do to the tasks it sees. Titles repeat across clients on purpose. */
function intents(tasks: Workspace["tasks"], n: number): [Intent, number][] {
  const out: [Intent, number][] = [
    [{ k: "add", title: `x${n % 3}`, day: TODAY }, 2],
    [{ k: "add", title: `x${n % 3}`, day: null }, 1],
    [{ k: "log", minutesAgo: (n % 4) * 20 }, 1],
    [{ k: "undo" }, 1],
  ]
  for (const t of tasks.filter((x) => !isPendingId(x.id)).slice(-3)) {
    out.push(
      [{ k: "done", id: t.id, done: !t.done }, 2],
      [{ k: "move", id: t.id, day: t.day === TODAY ? TOMORROW : TODAY }, 1],
      [{ k: "retitle", id: t.id, title: n % 4 ? `r${n % 2}` : " " }, 1],
      [{ k: "delete", id: t.id }, 1],
    )
  }
  return out
}

export default test<Act, { n: number }, { clients: typeof clients }>({
  id: "waymark-two-clients",
  description: "The web client's optimistic sync state and an MCP client on one Planner, over an explicit network",
  maxSteps: 30,
  hosts: { clients },
  state: () => ({ n: 0 }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.clients
    if (!s) return [choice<Act>({ op: "push" })]
    const n = w.state.n
    const out: Choice<Act>[] = []
    // A acts on what it shows (pending tasks are not clickable); B on what the server has.
    for (const [intent, wt] of intents(s.view?.tasks ?? [], n)) if (intent.k !== "undo") out.push(choice<Act>({ op: "aSend", intent }, wt))
    for (const [intent, wt] of intents(s.server.tasks, n + 1)) out.push(choice<Act>({ op: "bSend", intent }, wt))
    for (let i = 0; i < s.inFlight.requests; i++) out.push(choice<Act>({ op: "deliver", i }, 3))
    for (let i = 0; i < s.inFlight.answers; i++) out.push(choice<Act>({ op: "answer", i }, 3))
    for (let i = 0; i < s.inFlight.gets; i++) out.push(choice<Act>({ op: "getEnd", i }, 2))
    if (s.inFlight.pushes) out.push(choice<Act>({ op: "push" }, 4))
    out.push(choice<Act>({ op: "getStart" }), choice<Act>({ op: "settleAll" }))
    return out
  },
  act(w, a) {
    w.state.n++
    w.hosts.clients.send(a)
  },
  check(w) {
    const s = w.snapshots.clients
    for (const seq of s.rejected)
      assert(!s.pending.some((p) => p.seq === seq), "rejected-not-pending", `rejected command ${seq} is still pending`)
    for (const p of s.pending)
      if (p.rev !== null && s.clientRevision !== null)
        assert(p.rev > s.clientRevision, "answered-pending-drops-at-its-revision", `${p.tag} #${p.seq} answered at ${p.rev} still pending at ${s.clientRevision}`)
    const f = s.inFlight
    if (f.requests + f.answers + f.pushes + f.gets === 0) {
      expect(s.pending, "nothing-stuck-pending").toEqual([])
      expect(s.clientRevision, "client-at-server-revision").toEqual(s.server.revision)
      expect(s.view, "client-shows-server").toEqual(s.server)
    }
  },
})
