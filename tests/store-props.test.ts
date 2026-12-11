import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { Effect, Schema } from "effect"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/node"
import { Workspace } from "../src/shared/domain.ts"
import { Planner } from "../src/server/planner.ts"
import { WorkspaceStore } from "../src/server/store.ts"
import { bigWorkspace } from "./fixtures/big-workspace.ts"
import { T0, TODAY, withPlanner } from "./helpers.ts"

/**
 * The workspace file:
 *
 * - any workspace the planner can produce round-trips through save and load unchanged;
 * - files written before the optional fields existed still load, as what they say;
 * - a writer killed in the middle of a save leaves the previous or the new workspace, never a
 *   file that doesn't load (the store writes a temp file and renames it over the target).
 */

const dir = await mkdtemp(join(tmpdir(), "waymark-store-"))
after(() => rm(dir, { recursive: true, force: true }))

const load = (path: string) => Effect.runPromise(Effect.provide(WorkspaceStore.Service.use((s) => s.load), WorkspaceStore.layerFile(path)))
const save = (path: string, ws: Workspace) =>
  Effect.runPromise(Effect.provide(WorkspaceStore.Service.use((s) => s.save(ws)), WorkspaceStore.layerFile(path)))

/** JSON's view of a value: keys holding undefined are the same as missing ones. */
const plain = (x: unknown) => JSON.parse(JSON.stringify(x)) as unknown

// ---- Workspaces the planner produces -------------------------------------------------------

const ref = gen.int({ min: 0, max: 7 })
const day = gen.constantFrom<string | null>(TODAY, "2026-12-03", "2026-11-30", null)
const op = gen.oneOf(
  gen.record({ t: gen.constant("AddTask"), day, start: gen.option(gen.constantFrom(0, 540, 1439)), dur: gen.option(gen.constantFrom(15, 90)) }),
  gen.record({ t: gen.constant("UpdateTask"), id: ref, start: gen.option(gen.constant(600)), notes: gen.option(gen.constantFrom("", "x\n\"y\" é 🙂")) }),
  gen.record({ t: gen.constant("SetTaskDone"), id: ref, done: gen.bool() }),
  gen.record({ t: gen.constant("DeleteTask"), id: ref, scope: gen.constantFrom("this", "future", "all") }),
  gen.record({ t: gen.constant("Repeat"), id: ref, freq: gen.constantFrom("daily", "weekly", "monthly", "yearly"), until: gen.bool(), weekdays: gen.bool() }),
  gen.record({ t: gen.constant("AddQuest"), title: gen.constantFrom("Aim", "  Ünïcode ✓  ") }),
  gen.record({ t: gen.constant("UpdateQuest"), id: ref, goal: gen.option(gen.constantFrom(0, 2.5, 168)), done: gen.bool() }),
  gen.record({ t: gen.constant("DeleteQuest"), id: ref }),
  gen.record({ t: gen.constant("LogTime"), ago: gen.int({ min: 1, max: 600 }), len: gen.int({ min: 1, max: 120 }), task: gen.option(ref) }),
  gen.record({ t: gen.constant("StartTimer"), id: ref }),
  gen.record({ t: gen.constant("StopTimer") }),
  gen.record({ t: gen.constant("Import"), n: gen.int({ min: 1, max: 3 }) }),
  gen.record({ t: gen.constant("Reflect"), text: gen.constantFrom("", "ok", "a b") }),
  gen.record({ t: gen.constant("Review"), text: gen.constantFrom("", "fine"), aims: gen.bool(), past: gen.bool() }),
  gen.record({ t: gen.constant("Settings"), target: gen.option(gen.constantFrom(0, 12.5)), pos: gen.option(gen.constantFrom("top", "bottom")) }),
  gen.record({ t: gen.constant("Undo") }),
)

function toCommand(ws: Workspace, o: any, i: number): unknown {
  const task = (k: number) => ws.tasks[k % Math.max(1, ws.tasks.length)]?.id ?? "none"
  const quest = (k: number) => ws.quests[k % Math.max(1, ws.quests.length)]?.id ?? "none"
  switch (o.t) {
    case "AddTask":
      return { _tag: "AddTask", title: `t${i}`, day: o.day, ...(o.start !== null ? { startMinute: o.start } : {}), ...(o.dur !== null ? { durationMinutes: o.dur } : {}) }
    case "UpdateTask":
      return { _tag: "UpdateTask", id: task(o.id), ...(o.start !== null ? { startMinute: o.start } : {}), ...(o.notes !== null ? { notes: o.notes } : {}) }
    case "SetTaskDone":
      return { _tag: "SetTaskDone", id: task(o.id), done: o.done }
    case "DeleteTask":
      return { _tag: "DeleteTask", id: task(o.id), scope: o.scope }
    case "Repeat":
      return {
        _tag: "SetRecurrence",
        taskId: task(o.id),
        rule: { freq: o.freq, interval: 1, ...(o.until ? { until: "2027-01-10" } : {}), ...(o.weekdays && o.freq === "weekly" ? { weekdays: [4, 0] } : {}) },
      }
    case "AddQuest":
      return { _tag: "AddQuest", title: o.title }
    case "UpdateQuest":
      return { _tag: "UpdateQuest", id: quest(o.id), weeklyGoalHours: o.goal, ...(o.done ? { status: "completed" } : {}) }
    case "DeleteQuest":
      return { _tag: "DeleteQuest", id: quest(o.id) }
    case "LogTime":
      return { _tag: "LogTime", start: T0 - o.ago * 60_000 - o.len * 60_000, end: T0 - o.ago * 60_000, ...(o.task !== null ? { taskId: task(o.task) } : {}) }
    case "StartTimer":
      return { _tag: "StartTimer", taskId: task(o.id) }
    case "StopTimer":
      return { _tag: "StopTimer" }
    case "Import":
      return {
        _tag: "ImportEntries",
        source: "solidtime",
        quests: [{ title: "Imported", color: "#123456" }],
        entries: Array.from({ length: o.n }, (_, k) => ({ externalId: `x${i}-${k}`, title: `imp ${k}`, quest: k ? "Imported" : undefined, start: T0 - (2000 + i * 10 + k) * 60_000, end: T0 - (2000 + i * 10 + k) * 60_000 + 30_000 })),
      }
    case "Reflect":
      return { _tag: "SetReflection", day: TODAY, text: o.text }
    case "Review":
      return { _tag: "SetWeekReview", weekStart: o.past ? "2026-11-23" : "2026-11-30", text: o.text, focusAimIds: o.aims ? ws.quests.slice(0, 2).map((q) => q.id) : [] }
    case "Settings":
      return { _tag: "UpdateSettings", patch: { ...(o.target !== null ? { weeklyTargetHours: o.target } : {}), ...(o.pos !== null ? { newTaskPosition: o.pos } : {}) } }
    default:
      return { _tag: "Undo" }
  }
}

const workspace = gen.array(op, { maxLength: 25 }).map((ops) => ops)

const produce = (ops: any[]) =>
  withPlanner(
    Effect.gen(function* () {
      const p = yield* Planner.Service
      let i = 0
      for (const o of ops) yield* Effect.ignore(p.executeUnknown(toCommand(yield* p.workspace, o, i++)))
      return yield* p.workspace
    }),
  )

let n = 0
propTest(
  "any workspace the planner produces loads back unchanged",
  property(workspace, async (ops, cx) => {
    const ws = await produce(ops)
    cx.collect(ws.series.length ? "with series" : "no series")
    const path = join(dir, `rt${++n}.json`)
    await save(path, ws)
    const back = await load(path)
    assert.deepStrictEqual(plain(back), plain(ws), "round-trip")
    // Saving what was loaded writes the same file again.
    await save(path, back!)
    assert.deepStrictEqual(plain(await load(path)), plain(ws), "round-trip-twice")
  }),
)

// ---- Older files: the optional fields missing ----------------------------------------------

const encode = Schema.encodeSync(Workspace)
type Strip = "goal" | "reviews" | "reviewTarget" | "reviewGoals" | "seriesTimes" | "until" | "weekdays" | "source"
const STRIPS: Strip[] = ["goal", "reviews", "reviewTarget", "reviewGoals", "seriesTimes", "until", "weekdays", "source"]

function strip(json: any, which: Set<Strip>) {
  const omit = (o: any, ...keys: string[]) => {
    for (const k of keys) delete o[k]
  }
  if (which.has("goal")) for (const q of json.quests) omit(q, "weeklyGoalHours")
  if (which.has("reviews")) omit(json, "reviews")
  for (const r of Object.values<any>(json.reviews ?? {})) {
    if (which.has("reviewTarget")) omit(r, "target")
    if (which.has("reviewGoals")) omit(r, "goals")
  }
  for (const s of json.series) {
    if (which.has("seriesTimes")) omit(s, "startMinute", "durationMinutes")
    if (which.has("until")) omit(s.rule, "until")
    if (which.has("weekdays")) omit(s.rule, "weekdays")
  }
  if (which.has("source")) for (const e of json.entries) omit(e, "source", "externalId")
  return json
}

propTest(
  "a file without the fields added after v1 still loads, as what it says",
  property(workspace, gen.uniqueArray(gen.constantFrom(...STRIPS), { maxLength: STRIPS.length }), async (ops, strips, cx) => {
    const ws = await produce(ops)
    const old = strip(plain(encode(ws)), new Set(strips))
    cx.collect(`${strips.length} kinds missing`)
    const path = join(dir, `old${++n}.json`)
    await writeFile(path, JSON.stringify(old))
    assert.deepStrictEqual(plain(await load(path)), old, "old-shape-loads")
  }),
)

// ---- A writer killed mid-save --------------------------------------------------------------

const A = plain(bigWorkspace("a"))
const B = plain(bigWorkspace("b"))

/** Start a child that saves A and B in turn; kill it `ms` after its first save. */
function killMidSave(path: string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "fixtures", "store-writer.ts"), path], {
      stdio: ["ignore", "pipe", "inherit"],
    })
    child.on("error", reject)
    child.on("exit", () => resolve())
    child.stdout.once("data", () => setTimeout(() => child.kill("SIGKILL"), ms))
  })
}

propTest(
  "a writer killed mid-save leaves the old or the new workspace",
  { maxRuns: 6 },
  property(gen.int({ min: 0, max: 400 }), async (ms) => {
    const sub = await mkdtemp(join(dir, "kill-"))
    const path = join(sub, "workspace.json")
    await killMidSave(path, ms)
    const got = plain(await load(path))
    assert.ok(isDeepStrictEqual(got, A) || isDeepStrictEqual(got, B), "killed-writer-leaves-a-whole-file")
    // The killed writer may leave its temp file; the target is never it.
    for (const f of await readdir(sub)) assert.ok(f === "workspace.json" || f.endsWith(".tmp"), "only-target-and-temp")
  }),
)
