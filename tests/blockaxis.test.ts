import assert from "node:assert/strict"
import { test } from "node:test"
import { addDays, dayStart } from "../src/shared/dates.ts"
import { clockHour, hourSpan } from "../src/client/lib/blockAxis.ts"

const DAY = "2026-12-07"
const at = (day: string, h: number, m = 0) => dayStart(day) + (h * 60 + m) * 60_000
const blk = (day: string, h0: number, h1: number) => ({ day, start: at(day, h0), end: h1 >= 24 ? dayStart(addDays(day, 1)) : at(day, h1) })

test("clockHour: the next midnight is 24, not 0", () => {
  assert.equal(clockHour(at(DAY, 9, 30), DAY), 9.5)
  assert.equal(clockHour(dayStart(addDays(DAY, 1)), DAY), 24)
})

test("hourSpan: covers the hours used, padded by an hour", () => {
  assert.deepEqual(hourSpan([blk(DAY, 9, 12), blk(addDays(DAY, 2), 14, 17.5)], 8), [8, 19])
})

test("hourSpan: an early block widens the axis instead of being clipped", () => {
  assert.deepEqual(hourSpan([blk(DAY, 5.5, 7), blk(DAY, 20, 22)], 8), [4, 23])
})

test("hourSpan: a block running to midnight reaches the end of the axis", () => {
  assert.deepEqual(hourSpan([blk(DAY, 21, 24), blk(addDays(DAY, 1), 0, 1.5)], 8), [0, 24])
})

test("hourSpan: a short week is at least six hours wide", () => {
  const [lo, hi] = hourSpan([blk(DAY, 10, 10.25)], 8)
  assert.ok(hi - lo >= 6 && lo <= 10 && hi >= 11)
})

test("hourSpan: an empty week starts at the calendar's start hour", () => {
  assert.deepEqual(hourSpan([], 7), [7, 17])
})
