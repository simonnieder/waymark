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

test("timerActivity: task, hours and minutes, aim and time left", () => {
  const a = timerActivity(ws(60, "q1"), { taskId: "t1", start: 0 }, 75 * MIN)
  assert.equal(a.title, "Proofs")
  assert.equal(a.status, "1h 15m")
  assert.match(a.detail, /^Math · since \d\d:\d\d · 15m over$/)
  assert.equal(a.style, "standard")
  assert.equal("progress" in a, false)
  assert.equal(a.accentColor, "#7d8cf5")
})

test("timerActivity without aim or estimate is plain Other", () => {
  const a = timerActivity(ws(null, null), { taskId: "t1", start: 0 }, 20 * MIN)
  assert.equal(a.status, "20m")
  assert.match(a.detail, /^other · since \d\d:\d\d$/)
  assert.equal(a.accentColor, undefined)
})
