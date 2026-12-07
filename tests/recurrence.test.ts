import assert from "node:assert/strict"
import { test } from "node:test"
import { matches, occurrencesBetween } from "../src/shared/recurrence.ts"

test("daily with interval", () => {
  const rule = { freq: "daily" as const, interval: 2, start: "2026-12-01" }
  assert.deepEqual(occurrencesBetween(rule, "2026-11-28", "2026-12-07"), ["2026-12-01", "2026-12-03", "2026-12-05", "2026-12-07"])
})

test("weekly on weekdays, every other week", () => {
  const weekdays = { freq: "weekly" as const, interval: 1, weekdays: [0, 1, 2, 3, 4], start: "2026-11-30" }
  assert.deepEqual(occurrencesBetween(weekdays, "2026-11-30", "2026-12-06"), [
    "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04",
  ])
  const biweekly = { freq: "weekly" as const, interval: 2, start: "2026-12-02" } // Wednesdays
  assert.deepEqual(occurrencesBetween(biweekly, "2026-12-01", "2026-12-31"), ["2026-12-02", "2026-12-16", "2026-12-30"])
})

test("monthly clamps to the month's last day; until is inclusive", () => {
  const rule = { freq: "monthly" as const, interval: 1, start: "2026-01-31", until: "2026-04-30" }
  assert.deepEqual(occurrencesBetween(rule, "2026-01-01", "2026-12-31"), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"])
})

test("yearly and leap days", () => {
  const rule = { freq: "yearly" as const, interval: 1, start: "2024-02-29" }
  assert.ok(matches(rule, "2025-02-28"))
  assert.ok(matches(rule, "2028-02-29"))
  assert.ok(!matches(rule, "2028-02-28"))
  assert.ok(!matches(rule, "2023-02-28"), "nothing before start")
})
