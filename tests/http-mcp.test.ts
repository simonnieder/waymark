import assert from "node:assert/strict"
import type { AddressInfo } from "node:net"
import { test } from "node:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { Effect, Layer } from "effect"
import { serveHttp } from "../src/server/http.ts"
import { plannerLayer } from "../src/server/planner.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { memoryStore } from "../src/server/store.ts"
import { toDay } from "../src/shared/dates.ts"
import type { Workspace } from "../src/shared/domain.ts"

/** Start the real HTTP server on a random port over an in-memory workspace and run `scenario`. */
function withServer(scenario: (base: string) => Promise<void>) {
  const layer = plannerLayer({ refresh: false }).pipe(Layer.provide(memoryStore(emptyWorkspace())))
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
