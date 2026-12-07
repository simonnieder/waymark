import assert from "node:assert/strict"
import { test } from "node:test"
import type { Quest } from "../src/shared/domain.ts"
import { clearOverride, dropToken, estimateLabel, matchAim, parseEstimate, parseQuickAdd, rankAims, typedKinds } from "../src/client/lib/quickAdd.ts"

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

test("overrides (touch chips) merge with typed tokens and win over them", () => {
  assert.deepEqual(parseQuickAdd("Proof sheet", aims, today, { questId: "a3", day: "2026-12-07", estimate: 30 }), {
    title: "Proof sheet",
    questId: "a3",
    day: "2026-12-07",
    estimate: 30,
  })
  // Typed and picked kinds combine.
  assert.deepEqual(parseQuickAdd("Proof sheet #disc", aims, today, { estimate: 45 }), { title: "Proof sheet", questId: "a3", estimate: 45 })
  // A pick wins over a typed token of the same kind; the token is still stripped.
  assert.deepEqual(parseQuickAdd("Read @today", aims, today, { day: null }), { title: "Read", day: null })
  // "Other" is an explicit no-aim.
  assert.deepEqual(parseQuickAdd("Read #ase", aims, today, { questId: null }), { title: "Read", questId: null })
  // No overrides: same result as before.
  assert.deepEqual(parseQuickAdd("Read #ase", aims, today, {}), parseQuickAdd("Read #ase", aims, today))
  // An unknown #word stays text; overrides do not touch the title.
  assert.deepEqual(parseQuickAdd("Ship #goal", aims, today, { questId: "a1" }), { title: "Ship #goal", questId: "a1" })
})

test("dropToken removes only the typed token of one kind", () => {
  assert.equal(dropToken("Proof #disc ~45m @tomorrow", "aim", aims, today), "Proof ~45m @tomorrow")
  assert.equal(dropToken("Proof #disc ~45m @tomorrow", "day", aims, today), "Proof #disc ~45m")
  assert.equal(dropToken("Proof #disc ~45m", "estimate", aims, today), "Proof #disc")
  assert.equal(dropToken("Ship #goal", "aim", aims, today), "Ship #goal")
  assert.equal(dropToken("Proof", "day", aims, today), "Proof")
  assert.deepEqual([...typedKinds("Proof #disc ~45m", aims, today)].sort(), ["aim", "estimate"])
})

test("clearOverride removes one kind and keeps null picks distinct from none", () => {
  const o = { questId: null, day: null, estimate: 30 }
  assert.deepEqual(clearOverride(o, "aim"), { day: null, estimate: 30 })
  assert.deepEqual(clearOverride(o, "day"), { questId: null, estimate: 30 })
  assert.deepEqual(clearOverride(o, "estimate"), { questId: null, day: null })
  assert.deepEqual(o, { questId: null, day: null, estimate: 30 }) // not mutated
})

test("rankAims puts recently used aims first, then the rest in their order", () => {
  const now = Date.UTC(2026, 11, 6)
  const day = 86400000
  const ordered = aims.map((a, i) => ({ ...a, order: i }))
  const tasks = [
    { questId: "a3", createdAt: now - day },
    { questId: "a3", createdAt: now - 2 * day },
    { questId: "a4", createdAt: now - 3 * day },
    { questId: "a2", createdAt: now - 60 * day }, // too old to count
    { questId: null, createdAt: now },
  ]
  assert.deepEqual(
    rankAims(ordered, tasks, now).map((q) => q.id),
    ["a3", "a4", "a1", "a2"],
  )
  // Same count: the more recent one first.
  const tie = [
    { questId: "a1", createdAt: now - 5 * day },
    { questId: "a2", createdAt: now - day },
  ]
  assert.deepEqual(
    rankAims(ordered, tie, now).map((q) => q.id),
    ["a2", "a1", "a3", "a4"],
  )
  // Completed aims are left out.
  const done = { ...ordered[2], status: "completed" as const }
  assert.deepEqual(
    rankAims([ordered[0], ordered[1], done], [], now).map((q) => q.id),
    ["a1", "a2"],
  )
})

test("tokens at the start work like trailing ones", () => {
  const quests = [{ id: "q1", title: "discrmath", status: "active" }] as never
  const p = parseQuickAdd("#discrmath test", quests, "2026-12-07")
  assert.equal(p.title, "test")
  assert.equal(p.questId, "q1")
  const q = parseQuickAdd("@tomorrow #disc solve sheet ~45m", quests, "2026-12-07")
  assert.deepEqual([q.title, q.questId, q.day, q.estimate], ["solve sheet", "q1", "2026-12-08", 45])
  assert.equal(parseQuickAdd("fix #discrmath notes", quests, "2026-12-07").title, "fix #discrmath notes")
  assert.equal(dropToken("#discrmath test", "aim", quests, "2026-12-07"), "test")
})

test("@now is today, @next week / @next / @nextweek are next Monday", () => {
  const quests = [] as never
  assert.equal(parseQuickAdd("call mum @now", quests, "2026-12-07").day, "2026-12-07")
  for (const t of ["plan @next week", "plan @next", "plan @nextweek", "@next week plan"]) {
    const p = parseQuickAdd(t, quests, "2026-12-07")
    assert.deepEqual([p.title, p.day], ["plan", "2026-12-14"], t)
  }
})
