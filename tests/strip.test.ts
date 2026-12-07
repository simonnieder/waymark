import assert from "node:assert/strict"
import { test } from "node:test"
import { widenRange } from "../src/client/lib/range.ts"
import { monthSpanLabel, mountWindow, scrollFor, stripLayout, visibleSpan } from "../src/client/lib/strip.ts"

test("strip layout: seven columns fill a wide strip, fewer on narrow ones, one and a peek on a phone", () => {
  const wide = stripLayout(1408)
  assert.equal(wide.colW, 196)
  assert.equal(wide.stride, 202)
  assert.equal(Math.round(stripLayout(800).colW), Math.round((800 - 6 * 3) / 4))
  const phone = stripLayout(390)
  assert.equal(phone.colW, 320)
  assert.equal(phone.lead, 0)
  assert.equal(wide.lead, 1)
  assert.ok(phone.colW < 390)
})

test("visible span: partly shown columns count, a trailing gap does not", () => {
  // stride 100: column i covers [100i, 100i + 94)
  assert.deepEqual(visibleSpan(0, 700, 100, 1000), { first: 0, last: 6 })
  assert.deepEqual(visibleSpan(50, 700, 100, 1000), { first: 0, last: 7 })
  assert.deepEqual(visibleSpan(99_950, 700, 100, 1000), { first: 999, last: 999 })
})

test("mount window: visible columns plus overscan, snapped to blocks of seven", () => {
  assert.deepEqual(mountWindow(20, 26, 1000), { from: 7, to: 34 })
  assert.deepEqual(mountWindow(22, 28, 1000), { from: 14, to: 41 })
  assert.deepEqual(mountWindow(0, 6, 1000), { from: 0, to: 13 })
  assert.deepEqual(mountWindow(995, 999, 1000), { from: 987, to: 999 })
})

test("scrollFor leaves `lead` days of context to the left", () => {
  assert.equal(scrollFor(10, 200), 1800)
  assert.equal(scrollFor(10, 200, 0), 2000)
  assert.equal(scrollFor(0, 200), 0)
})

test("month span label", () => {
  assert.equal(monthSpanLabel("2026-12-01", "2026-12-07"), "December 2026")
  assert.equal(monthSpanLabel("2026-11-28", "2026-12-04"), "November – December 2026")
  assert.equal(monthSpanLabel("2026-12-29", "2027-01-04"), "December 2026 – January 2027")
})

test("widen range: grows to cover, but starts over rather than pass the server cap", () => {
  const cur = { from: "2026-12-01", to: "2027-02-01" }
  assert.equal(widenRange(cur, "2026-12-10", "2027-01-10"), cur)
  assert.deepEqual(widenRange(cur, "2027-02-01", "2027-02-20"), { from: "2026-12-01", to: "2027-03-22" })
  assert.deepEqual(widenRange(cur, "2028-06-01", "2028-06-20"), { from: "2028-05-18", to: "2028-07-20" })
})
