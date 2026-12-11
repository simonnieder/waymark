import assert from "node:assert/strict"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/node"
import { addDays, addMonths, clipToDay, dayStart, diffDays, monthGrid, parseDay, startOfWeek, toDay, weekDays, weekdayIndex } from "../src/shared/dates.ts"

/**
 * Day arithmetic in time zones whose DST changes land on or near midnight (São Paulo and
 * Santiago jumped from 00:00 to 01:00, Lord Howe moves by half an hour), across year ends.
 */

const ZONES = ["Europe/Vienna", "America/Sao_Paulo", "America/Santiago", "Australia/Lord_Howe", "America/New_York", "UTC"] as const

/** A real calendar day, built in UTC so the generator doesn't use the code under test. */
const day = gen.int({ min: 0, max: 60 * 366 }).map((k) => new Date(Date.UTC(1990, 0, 1) + k * 86_400_000).toISOString().slice(0, 10))
const zone = gen.constantFrom(...ZONES)

function inZone<A>(tz: string, f: () => A): A {
  const old = process.env.TZ
  process.env.TZ = tz
  try {
    return f()
  } finally {
    process.env.TZ = old
  }
}

const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

propTest(
  "addDays and diffDays are inverse, and a day survives parseDay/toDay",
  property(zone, day, gen.int({ min: -800, max: 800 }), (tz, d, n) =>
    inZone(tz, () => {
      assert.equal(toDay(parseDay(d)), d, "round-trip")
      const e = addDays(d, n)
      assert.equal(toDay(parseDay(e)), e, "addDays-gives-a-real-day")
      assert.equal(addDays(e, -n), d, "addDays-inverse")
      assert.equal(diffDays(d, e), n, "diffDays-counts-days")
      assert.equal(addDays(d, 1) > d, true, "next-day-sorts-after")
    }),
  ),
)

propTest(
  "startOfWeek is the Monday on or before the day; weekDays are its seven consecutive days",
  property(zone, day, (tz, d) =>
    inZone(tz, () => {
      const mon = startOfWeek(d)
      assert.equal(weekdayIndex(mon), 0, "monday")
      assert.equal(new Date(`${mon}T12:00:00Z`).getUTCDay(), 1, "monday-by-the-calendar")
      const back = diffDays(mon, d)
      assert.ok(back >= 0 && back <= 6, "within-the-week")
      const week = weekDays(d)
      assert.equal(week.length, 7, "seven-days")
      week.forEach((x, i) => assert.equal(x, addDays(mon, i), "consecutive"))
      assert.ok(week.includes(d), "contains-the-day")
    }),
  ),
)

propTest(
  "addMonths clamps to the target month; monthGrid covers the month in whole weeks",
  property(zone, day, gen.int({ min: -30, max: 30 }), (tz, d, n) =>
    inZone(tz, () => {
      const [y, m, dd] = d.split("-").map(Number)
      const r = addMonths(d, n)
      const total = y * 12 + (m - 1) + n
      const ty = Math.floor(total / 12)
      const tm = (total % 12) + 1
      assert.equal(r, `${String(ty).padStart(4, "0")}-${String(tm).padStart(2, "0")}-${String(Math.min(dd, daysInMonth(ty, tm))).padStart(2, "0")}`, "add-months")

      const grid = monthGrid(d)
      assert.equal(grid.length % 7, 0, "whole-weeks")
      assert.equal(weekdayIndex(grid[0]), 0, "starts-monday")
      grid.forEach((x, i) => assert.equal(x, addDays(grid[0], i), "grid-consecutive"))
      const month = d.slice(0, 7)
      const inMonth = grid.filter((x) => x.startsWith(month))
      assert.equal(inMonth.length, daysInMonth(y, m), "covers-the-month")
      assert.ok(grid.length - inMonth.length < 14 && grid[6].startsWith(month) && grid.at(-7)!.startsWith(month), "no-spare-week")
    }),
  ),
)

propTest(
  "clipToDay keeps exactly the part of a span inside the day",
  property(zone, day, gen.int({ min: -30, max: 30 }), gen.int({ min: 0, max: 60 }), (tz, d, a, len) =>
    inZone(tz, () => {
      const H = 3_600_000
      const start = dayStart(d) + a * H
      const end = start + len * H
      const c = clipToDay(start, end, d)
      const lo = dayStart(d)
      const hi = dayStart(addDays(d, 1))
      const want = Math.min(end, hi) - Math.max(start, lo)
      if (want <= 0) assert.equal(c, null, "outside-is-null")
      else assert.deepEqual(c, [Math.max(start, lo), Math.min(end, hi)], "clipped")
    }),
  ),
)
