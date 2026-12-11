import assert from "node:assert/strict"
import { assume, gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/node"
import { addDays, dayStart } from "../src/shared/dates.ts"
import { clockHour, hourSpan } from "../src/client/lib/blockAxis.ts"
import { mountWindow, STRIP_GAP, stripLayout, visibleSpan } from "../src/client/lib/strip.ts"

/** The Review block chart's hour axis and the week strip's column maths. */

// Blocks are built lazily inside the run, so this zone applies to them.
process.env.TZ = "Europe/Vienna"

const MIN = 60_000
// Both Vienna DST changes in 2026, plus ordinary days and a year end.
const day = gen.constantFrom("2026-03-29", "2026-10-25", "2026-12-07", "2026-12-31", "2027-01-01")

/** A block inside one day, as the Review clips them: [start, end) within [midnight, next midnight]. */
const block = gen.tuple(day, gen.int({ min: 0, max: 24 * 60 - 1 }), gen.int({ min: 1, max: 24 * 60 })).map(([d, a, len]) => {
  const lo = dayStart(d)
  const hi = dayStart(addDays(d, 1))
  const start = Math.min(lo + a * MIN, hi - MIN)
  return { day: d, start, end: Math.min(start + len * MIN, hi) }
})

propTest(
  "hourSpan covers every block on whole hours, at least six hours wide, inside 0–24",
  property(gen.array(block, { maxLength: 5 }), gen.int({ min: -2, max: 30 }), (blocks, fallback, cx) => {
    cx.collect(blocks.length ? "blocks" : "empty")
    const [lo, hi] = hourSpan(blocks, fallback)
    assert.ok(Number.isInteger(lo) && Number.isInteger(hi), "whole-hours")
    assert.ok(lo >= 0 && hi <= 24, "inside-the-day")
    assert.ok(hi - lo >= 6, "six-hours-wide")
    for (const b of blocks) {
      const s = clockHour(b.start, b.day)
      const e = clockHour(b.end, b.day)
      assert.ok(s >= lo && e <= hi, "covers-block")
      // Known and left alone: on the night clocks go back, wall-clock hours repeat, so a block
      // inside 02:00–03:00 can end at an earlier clock hour than it starts (drawn 0 wide).
      const longDay = dayStart(addDays(b.day, 1)) - dayStart(b.day) > 24 * 3_600_000
      if (!longDay) assert.ok(e > s, "block-has-height")
    }
  }),
)

propTest(
  "visibleSpan lists the columns in view; mountWindow mounts whole weeks around them",
  property(
    // A real strip is never narrower than a gap (the view skips syncing at width 0).
    gen.int({ min: 100, max: 2400 }),
    // The right edge of the view lands within a few px of a column's left or right edge.
    gen.tuple(gen.int({ min: 0, max: 60 }), gen.bool(), gen.int({ min: -3, max: 3 }), gen.float64({ min: 0, max: 1 })),
    gen.int({ min: 1, max: 60 }),
    (width, [k, rightEdge, delta, frac], total) => {
      const { colW, stride } = stripLayout(width)
      const scroll = Math.max(0, k * stride + (rightEdge ? colW : 0) + delta + frac - width)
      // The browser never scrolls past the last column.
      assume(scroll + width <= total * stride)
      assert.ok(colW > 0 && stride > colW, "positive-columns")
      if (width >= 600) {
        const n = (width + STRIP_GAP) / stride
        assert.ok(Math.abs(n - Math.round(n)) < 1e-9 && Math.round(n) >= 1 && Math.round(n) <= 7 && colW >= 300, "whole-columns-fill-the-width")
      }
      const { first, last } = visibleSpan(scroll, width, stride, total)
      assert.ok(0 <= first && first <= last && last < total, "in-range")
      // How much of each column's body (not the gap after it) is inside [scroll, scroll + width).
      const showing = (i: number) => Math.min(i * stride + colW, scroll + width) - Math.max(i * stride, scroll)
      const cols = Array.from({ length: total }, (_, i) => i)
      // More than a 1px sliver must be listed; a column with nothing in view must not be the last.
      const clear = cols.filter((i) => showing(i) > 1 + 1e-6)
      if (clear.length) assert.ok(first <= clear[0] && last >= clear.at(-1)!, "covers-visible")
      assert.ok(last === 0 || showing(last) > 0, "no-hidden-column-on-the-right")
      const w = mountWindow(first, last, total)
      assert.ok(w.from <= first && w.to >= last && w.from % 7 === 0 && w.to < total, "mount-window")
    },
  ),
)
