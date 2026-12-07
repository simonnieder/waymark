import assert from "node:assert/strict"
import { test } from "node:test"
import { describe } from "../src/shared/recurrence.ts"
import { nextOccurrences, presetOf, ruleForPreset, toggleWeekday } from "../src/client/lib/repeat.ts"

const MON = "2026-12-07"
const WED = "2026-12-09"

test("presets map to rules and back", () => {
  for (const p of ["never", "daily", "weekdays", "weekly", "monthly", "yearly"] as const) {
    assert.equal(presetOf(ruleForPreset(p, WED, null)), p, p)
  }
  assert.equal(ruleForPreset("never", WED, null), null)
  assert.deepEqual(ruleForPreset("weekly", WED, null), { freq: "weekly", interval: 1, weekdays: [2], until: null })
  assert.deepEqual(ruleForPreset("weekdays", WED, null), { freq: "weekly", interval: 1, weekdays: [0, 1, 2, 3, 4], until: null })
  assert.equal(presetOf({ freq: "weekly", interval: 2, weekdays: [0], start: MON }), "custom")
  assert.equal(presetOf({ freq: "weekly", interval: 1, weekdays: [4, 3, 2, 1, 0], start: MON }), "weekdays")
})

test("switching presets keeps the end date and custom weekdays", () => {
  const prev = { freq: "weekly" as const, interval: 1, weekdays: [0, 3], until: "2027-03-01" }
  assert.deepEqual(ruleForPreset("weekly", WED, prev), { freq: "weekly", interval: 1, weekdays: [0, 3], until: "2027-03-01" })
  assert.equal(ruleForPreset("daily", WED, prev)?.until, "2027-03-01")
  assert.deepEqual(ruleForPreset("custom", WED, prev), { freq: "weekly", interval: 2, weekdays: [0, 3], until: "2027-03-01" })
  assert.deepEqual(ruleForPreset("custom", WED, null), { freq: "daily", interval: 2, until: null })
  const every3 = { freq: "monthly" as const, interval: 3, until: null }
  assert.deepEqual(ruleForPreset("custom", WED, every3), every3, "custom keeps an existing custom rule")
})

test("weekday toggles never empty the set", () => {
  assert.deepEqual(toggleWeekday([2], 2), [2])
  assert.deepEqual(toggleWeekday([2], 0), [0, 2])
  assert.deepEqual(toggleWeekday([0, 2], 0), [2])
})

test("next occurrences and the summary", () => {
  const weekly = { ...ruleForPreset("weekdays", MON, null)!, start: MON }
  assert.deepEqual(nextOccurrences(weekly, "2026-12-11"), ["2026-12-11", "2026-12-14", "2026-12-15"])
  assert.equal(describe(weekly), "Every weekday")
  const ending = { freq: "daily" as const, interval: 2, start: MON, until: "2026-12-10" }
  assert.deepEqual(nextOccurrences(ending, MON), ["2026-12-07", "2026-12-09"], "stops at until")
  const yearly = { freq: "yearly" as const, interval: 1, start: "2024-02-29" }
  assert.deepEqual(nextOccurrences(yearly, MON), ["2027-02-28", "2028-02-29", "2029-02-28"])
})
