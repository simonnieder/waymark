import assert from "node:assert/strict"
import { test } from "node:test"
import type { Workspace } from "../src/shared/domain.ts"
import { formatElapsed, timerActivity } from "../src/server/hark.ts"

const MIN = 60_000

const ws = (durationMinutes: number | null, questId: string | null) =>
  ({
    tasks: [{ id: "t1", title: "Proofs", questId, durationMinutes }],
    quests: [{ id: "q1", title: "Math", color: "#7D8CF5" }],
  }) as unknown as Workspace

test("formatElapsed", () => {
  assert.equal(formatElapsed(0), "0m")
  assert.equal(formatElapsed(59 * MIN), "59m")
  assert.equal(formatElapsed(65 * MIN), "1h 05m")
})

test("timerActivity with estimate shows a ring and time left", () => {
  const a = timerActivity(ws(60, "q1"), { taskId: "t1", start: 0 }, 15 * MIN)
  assert.equal(a.title, "Math")
  assert.equal(a.status, "Proofs · 15m")
  assert.match(a.detail, /45m left$/)
  assert.equal(a.progress, 0.25)
  assert.equal(a.style, "ring")
  assert.equal(a.accentColor, "#7d8cf5")
})

test("timerActivity without aim or estimate is plain Other", () => {
  const a = timerActivity(ws(null, null), { taskId: "t1", start: 0 }, 90 * MIN)
  assert.equal(a.title, "Other")
  assert.equal(a.status, "Proofs · 1h 30m")
  assert.equal(a.progress, undefined)
  assert.equal(a.accentColor, undefined)
})

test("timerActivity over estimate", () => {
  const a = timerActivity(ws(30, "q1"), { taskId: "t1", start: 0 }, 40 * MIN)
  assert.match(a.detail, /10m over$/)
  assert.equal(a.progress, 1)
})
