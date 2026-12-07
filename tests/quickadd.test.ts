import assert from "node:assert/strict"
import { test } from "node:test"
import type { Quest } from "../src/shared/domain.ts"
import { matchAim, parseQuickAdd } from "../src/client/lib/quickAdd.ts"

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
