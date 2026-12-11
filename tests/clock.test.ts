import assert from "node:assert/strict"
import { test } from "node:test"
import { latestAt } from "../src/client/lib/clock.ts"

test("latestAt: today's HH:MM if it has passed, else yesterday's", () => {
  const now = new Date(2026, 11, 2, 10, 0).getTime()
  assert.equal(latestAt("09:40", now), new Date(2026, 11, 2, 9, 40).getTime())
  assert.equal(latestAt("10:00", now), now)
  assert.equal(latestAt("23:50", now), new Date(2026, 11, 1, 23, 50).getTime())
  assert.equal(latestAt("24:00", now), null)
  assert.equal(latestAt("nope", now), null)
})
