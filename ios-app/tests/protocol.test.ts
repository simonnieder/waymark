import assert from "node:assert/strict"
import test from "node:test"
import { eventFrames, serverAddress, workspaceSnapshot } from "../src/protocol.ts"

test("accepts HTTPS origins and rejects URL components that change the API endpoint", () => {
  assert.equal(serverAddress(" https://example.net:8443/ "), "https://example.net:8443")
  assert.equal(serverAddress(" "), "")
  for (const url of ["https://example.net/api", "https://user@example.net", "https://example.net?x=1", "http://example.net"]) {
    assert.throws(() => serverAddress(url))
  }
})

test("reassembles split SSE messages and handles workspace, pings and retry frames", () => {
  const part = eventFrames('retry: 2000\n\nevent: workspace\ndata: {"revis')
  assert.equal(part.events[0].name, undefined)
  const next = eventFrames(part.rest + 'ion":4}\n\nevent: ping\r\ndata: \r\n\r\n')
  assert.deepEqual(next.events, [{ name: "workspace", data: '{"revision":4}' }, { name: "ping", data: "" }])
  assert.equal(next.rest, "")
})

test("unrelated JSON responses cannot replace a cached workspace", () => {
  assert.throws(() => workspaceSnapshot({ ok: true, revision: 3 }))
})
