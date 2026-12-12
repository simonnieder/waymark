import assert from "node:assert/strict"
import { test } from "node:test"
import { groupTasksByAim } from "../src/client/lib/derive.ts"

test("grouping follows first appearance and preserves the original queue", () => {
  const tasks = ["b", null, "a", "b", "a", null].map((questId, id) => ({ questId, id }))
  assert.deepEqual(groupTasksByAim(tasks).map((t) => t.id), [0, 3, 1, 5, 2, 4])
  assert.deepEqual(tasks.map((t) => t.id), [0, 1, 2, 3, 4, 5])
})
