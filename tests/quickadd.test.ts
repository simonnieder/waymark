import assert from "node:assert/strict"
import { test } from "node:test"
import type { Quest } from "../src/shared/domain.ts"
import { estimateLabel, matchAim, parseEstimate, parseQuickAdd } from "../src/client/lib/quickAdd.ts"

const q = (id: string, title: string): Quest => ({ id, title, description: "", color: "#888888", icon: "◆", status: "active", order: 0, createdAt: 0, completedAt: null })
const aims = [q("a1", "ase"), q("a2", "ai-sem"), q("a3", "discrmath"), q("a4", "Deep work")]
const today = "2026-12-06"

test("#aim matches an exact title or a unique prefix, never a stray word", () => {
  assert.equal(matchAim("ase", aims)?.id, "a1")
  assert.equal(matchAim("disc", aims)?.id, "a3")
  assert.equal(matchAim("deep", aims)?.id, "a4")
  assert.equal(matchAim("deepwork", aims)?.id, "a4")
  assert.equal(matchAim("a", aims), undefined) // too short
  assert.equal(matchAim("e", aims), undefined) // substring, not prefix
  assert.equal(matchAim("goal", aims), undefined)
})

test("parseQuickAdd strips matched tokens and leaves unknown #words in the title", () => {
  assert.deepEqual(parseQuickAdd("Proof sheet #disc @tomorrow", aims, today), { title: "Proof sheet", questId: "a3", day: "2026-12-07" })
  assert.deepEqual(parseQuickAdd("Ship it #goal", aims, today), { title: "Ship it #goal" })
  assert.deepEqual(parseQuickAdd("Read #ase @later", aims, today), { title: "Read", questId: "a1", day: null })
})

test("~estimate parses minutes, hours and h+m, and leaves junk in the title", () => {
  assert.equal(parseEstimate("45m"), 45)
  assert.equal(parseEstimate("45"), 45)
  assert.equal(parseEstimate("1h"), 60)
  assert.equal(parseEstimate("1h30"), 90)
  assert.equal(parseEstimate("1H30M"), 90)
  assert.equal(parseEstimate("1.5h"), 90)
  assert.equal(parseEstimate("0"), undefined)
  assert.equal(parseEstimate("25h"), undefined)
  assert.equal(parseEstimate("soon"), undefined)
  assert.deepEqual(parseQuickAdd("Proof sheet ~45m", aims, today), { title: "Proof sheet", estimate: 45 })
  assert.deepEqual(parseQuickAdd("Proof sheet #disc ~1h30 @tomorrow", aims, today), { title: "Proof sheet", questId: "a3", day: "2026-12-07", estimate: 90 })
  assert.deepEqual(parseQuickAdd("Read ~ch3", aims, today), { title: "Read ~ch3" })
  // Only the last estimate counts; an earlier one stays in the title.
  assert.deepEqual(parseQuickAdd("Run ~30m ~45m", aims, today), { title: "Run ~30m", estimate: 45 })
})

test("estimate labels match the token syntax", () => {
  assert.equal(estimateLabel(15), "15m")
  assert.equal(estimateLabel(60), "1h")
  assert.equal(estimateLabel(90), "1h30")
  assert.equal(estimateLabel(125), "2h05")
  for (const m of [5, 45, 60, 90, 125, 600]) assert.equal(parseEstimate(estimateLabel(m)), m)
})
