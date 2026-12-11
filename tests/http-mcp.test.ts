import assert from "node:assert/strict"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { Effect, Layer } from "effect"
import { Feedback } from "../src/server/feedback.ts"
import { serveHttp } from "../src/server/http.ts"
import { Planner, type CommandOk } from "../src/server/planner.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { WorkspaceStore } from "../src/server/store.ts"
import { addDays, toDay, weekdayIndex } from "../src/shared/dates.ts"
import type { Workspace } from "../src/shared/domain.ts"

/** Start the real HTTP server on a random port over an in-memory workspace and run `scenario`. */
function withServer(scenario: (base: string) => Promise<void>) {
  const layer = Layer.mergeAll(
    Planner.layer({ refresh: false }).pipe(Layer.provide(WorkspaceStore.layerMemory(emptyWorkspace()))),
    Feedback.layerFile(join(tmpdir(), `waymark-feedback-${process.pid}.jsonl`)),
  )
  return Effect.runPromise(
    Effect.gen(function* () {
      const server = yield* serveHttp({ host: "127.0.0.1", port: 0 })
      const { port } = server.address() as AddressInfo
      yield* Effect.promise(() => scenario(`http://127.0.0.1:${port}`))
    }).pipe(Effect.scoped, Effect.provide(layer)),
  )
}

const post = (base: string, body: unknown) =>
  fetch(`${base}/api/commands`, { method: "POST", body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }))

/** Read SSE `workspace` events until `predicate` matches one. */
async function waitForEvent(res: Response, predicate: (ws: Workspace) => boolean): Promise<Workspace> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) throw new Error("stream ended")
    buf += value
    let i: number
    while ((i = buf.indexOf("\n\n")) !== -1) {
      const block = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const data = block.split("\n").find((l) => l.startsWith("data: "))
      if (block.includes("event: workspace") && data) {
        const ws = JSON.parse(data.slice(6)) as Workspace
        if (predicate(ws)) {
          await reader.cancel()
          return ws
        }
      }
    }
  }
}

test("HTTP API: health, commands, errors and SSE", () =>
  withServer(async (base) => {
    assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { ok: true, revision: 0 })

    const events = await fetch(`${base}/api/events`)
    assert.equal(events.headers.get("content-type"), "text/event-stream; charset=utf-8")
    const added = await post(base, { _tag: "AddTask", title: "From HTTP", day: toDay() })
    assert.equal(added.status, 200)
    assert.deepEqual(added.json, { ok: true, revision: 1, createdId: added.json.createdId })
    const pushed = await waitForEvent(events, (ws) => ws.revision === 1)
    assert.equal(pushed.tasks[0].title, "From HTTP")

    const bad = await post(base, { _tag: "AddTask" })
    assert.equal(bad.status, 400)
    assert.equal(bad.json.error._tag, "DecodeError")
    const missing = await post(base, { _tag: "DeleteTask", id: "nope" })
    assert.deepEqual([missing.status, missing.json.error._tag], [400, "TaskNotFound"])

    const ws = (await (await fetch(`${base}/api/workspace?from=2026-01-01&to=2026-01-07`)).json()) as Workspace
    assert.equal(ws.tasks.length, 1)
    assert.equal((await fetch(`${base}/api/workspace?from=bad&to=2026-01-07`)).status, 400)
  }))

test("MCP over HTTP: tools/list, add_task then list_tasks, live SSE update", () =>
  withServer(async (base) => {
    const client = new Client({ name: "test", version: "0" })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
    try {
      const { tools } = await client.listTools()
      const names = tools.map((t) => t.name)
      for (const n of ["get_overview", "list_tasks", "add_task", "complete_task", "set_recurrence", "log_time", "review_week", "undo"])
        assert.ok(names.includes(n), `missing tool ${n}`)

      const events = await fetch(`${base}/api/events`)
      await client.callTool({ name: "add_quest", arguments: { title: "Fitness" } })
      const add = await client.callTool({
        name: "add_task",
        arguments: { title: "Stretch", day: "tomorrow", start: "07:30", durationMinutes: 15, quest: "fitness" },
      })
      assert.ok(!add.isError, JSON.stringify(add.content))
      const pushed = await waitForEvent(events, (ws) => ws.tasks.some((t) => t.title === "Stretch"))
      assert.equal(pushed.tasks[0].startMinute, 450)
      assert.equal(pushed.tasks[0].questId, pushed.quests[0].id)

      const list = await client.callTool({ name: "list_tasks", arguments: { day: "tomorrow" } })
      const text = (list.content as Array<{ text: string }>)[0].text
      assert.match(text, /\[ \] Stretch · Fitness/)
      assert.equal((list.structuredContent as { total: number }).total, 1)

      const err = await client.callTool({ name: "complete_task", arguments: { id: "nope" } })
      assert.equal(err.isError, true)
      assert.match((err.content as Array<{ text: string }>)[0].text, /^TaskNotFound/)

      const undo = await client.callTool({ name: "undo", arguments: {} })
      assert.ok(!undo.isError)
      const after = await client.callTool({ name: "list_tasks", arguments: {} })
      assert.equal((after.structuredContent as { total: number }).total, 0)
    } finally {
      await client.close()
    }
  }))

test("MCP quick_add shares the planner's aim, date and estimate syntax", () =>
  withServer(async (base) => {
    const client = new Client({ name: "test", version: "0" })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
    try {
      assert.ok((await client.listTools()).tools.some((tool) => tool.name === "quick_add"))
      const aim = await client.callTool({ name: "add_quest", arguments: { title: "Deep Work" } })
      assert.ok(!aim.isError, JSON.stringify(aim.content))
      const questId = (aim.structuredContent as CommandOk | undefined)?.createdId
      assert.ok(questId)
      const today = toDay()
      const cases = [
        ["#deepwork", "Deep Work", null, null],
        ["#deepwork @tomorrow ~1h30", "Deep Work", addDays(today, 1), 90],
        ["@next week #deepwork Read chapter ~45m", "Read chapter", addDays(today, 7 - weekdayIndex(today)), 45],
        ["Review notes #deepwork @today", "Review notes", today, null],
        ["Revise #deepwork @now", "Revise", today, null],
        ["Make outline #deepwork @mon", "Make outline", addDays(today, 7 - weekdayIndex(today)), null],
      ] as const
      const expected = new Map<string, [string, string | null, number | null, string]>()
      for (const [text, title, day, durationMinutes] of cases) {
        const result = await client.callTool({ name: "quick_add", arguments: { text } })
        assert.ok(!result.isError, JSON.stringify(result.content))
        const id = (result.structuredContent as CommandOk | undefined)?.createdId
        assert.ok(id)
        expected.set(id, [title, day, durationMinutes, questId])
      }

      const invalid = await client.callTool({ name: "quick_add", arguments: { text: "@today ~30m" } })
      assert.equal(invalid.isError, true)
      const list = await client.callTool({ name: "list_tasks", arguments: {} })
      const { tasks } = list.structuredContent as { tasks: Workspace["tasks"] }
      assert.equal(tasks.length, expected.size)
      for (const task of tasks) {
        assert.deepEqual([task.title, task.day, task.durationMinutes, task.questId], expected.get(task.id))
      }
    } finally {
      await client.close()
    }
  }))

test("MCP set_timer_start moves the running timer's start", () =>
  withServer(async (base) => {
    const client = new Client({ name: "test", version: "0" })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
    const timer = async () => ((await (await fetch(`${base}/api/workspace`)).json()) as Workspace).timer
    try {
      const none = await client.callTool({ name: "set_timer_start", arguments: { start: new Date(Date.now() - 60_000).toISOString() } })
      assert.match((none.content as Array<{ text: string }>)[0].text, /^NoTimerRunning/)

      const add = await client.callTool({ name: "add_task", arguments: { title: "Write", day: "today" } })
      const id = (add.structuredContent as CommandOk).createdId!
      await client.callTool({ name: "start_timer", arguments: { taskId: id } })
      const start = Date.now() - 20 * 60_000
      const set = await client.callTool({ name: "set_timer_start", arguments: { start: new Date(start).toISOString() } })
      assert.ok(!set.isError, JSON.stringify(set.content))
      assert.equal((await timer())?.start, start)

      const future = await client.callTool({ name: "set_timer_start", arguments: { start: new Date(Date.now() + 3_600_000).toISOString() } })
      assert.equal(future.isError, true)
      assert.equal((await timer())?.start, start)
    } finally {
      await client.close()
    }
  }))

test("MCP set_week_review keeps working after a focus aim is deleted", () =>
  withServer(async (base) => {
    const client = new Client({ name: "test", version: "0" })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
    try {
      await client.callTool({ name: "add_quest", arguments: { title: "Gone" } })
      await client.callTool({ name: "add_quest", arguments: { title: "Kept" } })
      const saved = await client.callTool({ name: "set_week_review", arguments: { focusAims: ["Gone", "Kept"] } })
      assert.ok(!saved.isError, JSON.stringify(saved.content))
      await client.callTool({ name: "delete_quest", arguments: { quest: "Gone" } })
      const text = await client.callTool({ name: "set_week_review", arguments: { text: "Good week" } })
      assert.ok(!text.isError, JSON.stringify(text.content))
      const ws = (await (await fetch(`${base}/api/workspace`)).json()) as Workspace
      const review = Object.values(ws.reviews ?? {})[0]!
      assert.deepEqual([review.text, review.focusAimIds], ["Good week", [ws.quests.find((q) => q.title === "Kept")!.id]])
    } finally {
      await client.close()
    }
  }))

test("impossible dates are refused by commands, the HTTP query and MCP alike", () =>
  withServer(async (base) => {
    const bad = await post(base, { _tag: "AddTask", title: "x", day: "2026-02-30" })
    assert.deepEqual([bad.status, bad.json.error._tag], [400, "DecodeError"])
    assert.match(bad.json.error.message, /not a calendar day/)
    assert.equal((await post(base, { _tag: "SetReflection", day: "2026-13-01", text: "x" })).status, 400)
    assert.equal((await post(base, { _tag: "AddTask", title: "ok", day: "2028-02-29" })).status, 200)
    assert.equal((await fetch(`${base}/api/workspace?from=2026-02-30&to=2026-03-07`)).status, 400)

    const client = new Client({ name: "test", version: "0" })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
    try {
      const r = await client.callTool({ name: "add_task", arguments: { title: "x", day: "2026-02-31" } })
      assert.equal(r.isError, true)
      assert.match((r.content as Array<{ text: string }>)[0].text, /not a calendar day/)
    } finally {
      await client.close()
    }
  }))

test("MCP consolidated tools: complete_task reopens, update_quest completes, review_week and list_entries carry everything", () =>
  withServer(async (base) => {
    const client = new Client({ name: "test", version: "0" })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args })
      assert.ok(!r.isError, `${name}: ${JSON.stringify(r.content)}`)
      return { text: (r.content as Array<{ text: string }>)[0].text, data: r.structuredContent as Record<string, any> }
    }
    try {
      const names = (await client.listTools()).tools.map((t) => t.name)
      for (const gone of ["reopen_task", "complete_quest", "get_week", "get_week_review", "get_hours"]) assert.ok(!names.includes(gone), `${gone} should be gone`)

      await call("add_quest", { title: "Study" })
      const id = (await call("add_task", { title: "Read", day: "today", quest: "Study" })).data.createdId as string
      assert.match((await call("complete_task", { id })).text, /^Completed - \[x\] Read/)
      assert.match((await call("complete_task", { id, done: false })).text, /^Reopened - \[ \] Read/)

      assert.match((await call("update_quest", { quest: "Study", status: "completed" })).text, /\(completed\)/)
      await call("update_quest", { quest: "Study", status: "active" })

      await call("log_time", { taskId: id, start: new Date(Date.now() - 50 * 60_000).toISOString(), end: new Date(Date.now() - 20 * 60_000).toISOString() })
      await call("start_timer", { taskId: id })
      await call("set_timer_start", { start: new Date(Date.now() - 10 * 60_000).toISOString() })
      await call("set_week_review", { text: "Steady", focusAims: ["Study"] })

      const entries = await call("list_entries", {})
      assert.equal(entries.data.entries.length, 1)
      assert.ok(entries.data.hours.questMs >= 40 * 60_000 - 5_000, "hours include the running timer")
      assert.match(entries.text, /Total /)

      const week = await call("review_week", {})
      assert.equal(week.data.tasks.length, 1)
      assert.equal(week.data.entries.length, 1)
      assert.equal(week.data.review.text, "Steady")
      assert.deepEqual(week.data.focusAims.map((a: { title: string }) => a.title), ["Study"])
      assert.equal(Math.round(week.data.hours.questMs / 60_000), Math.round(entries.data.hours.questMs / 60_000), "same numbers as list_entries")
      assert.match(week.text, /\[ \] Read/)
      assert.match(week.text, /Weekly review: Steady\nNext week, lean into: Study/)
    } finally {
      await client.close()
    }
  }))
