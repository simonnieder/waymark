import assert from "node:assert/strict"
import { test } from "node:test"
import { placeTip, TIP_GAP, TIP_MARGIN } from "../src/client/lib/tip.ts"

const view = { width: 1000, height: 800 }
const tip = { width: 120, height: 26 }
const overlaps = (b: { left: number; top: number; width: number; height: number }, p: { x: number; y: number }) =>
  p.x < b.left + b.width && p.x + tip.width > b.left && p.y < b.top + b.height && p.y + tip.height > b.top

test("tip sits centred above its target by default", () => {
  const b = { left: 400, top: 300, width: 40, height: 20 }
  const p = placeTip(b, tip, view)
  assert.equal(p.side, "top")
  assert.equal(p.x, 360)
  assert.equal(p.y, 300 - TIP_GAP - tip.height)
})

test("tip flips below when there is no room above, and honours a preferred side", () => {
  assert.equal(placeTip({ left: 400, top: 4, width: 40, height: 20 }, tip, view).side, "bottom")
  const rail = placeTip({ left: 5, top: 100, width: 34, height: 34 }, tip, view, "right")
  assert.equal(rail.side, "right")
  assert.equal(rail.x, 39 + TIP_GAP)
  assert.equal(rail.y, 117 - tip.height / 2)
})

test("tip stays inside the viewport and off the target", () => {
  for (const b of [
    { left: 0, top: 0, width: 30, height: 30 },
    { left: 980, top: 780, width: 20, height: 20 },
    { left: 990, top: 400, width: 10, height: 10 },
    { left: 100, top: -500, width: 300, height: 1290 }, // a tall calendar block scrolled past the top
  ]) {
    for (const side of ["top", "bottom", "right", "left"] as const) {
      const p = placeTip(b, tip, view, side)
      assert.ok(p.x >= TIP_MARGIN && p.x + tip.width <= view.width - TIP_MARGIN, `x in view ${JSON.stringify(b)} ${side}`)
      assert.ok(p.y >= TIP_MARGIN && p.y + tip.height <= view.height - TIP_MARGIN, `y in view ${JSON.stringify(b)} ${side}`)
      assert.ok(!overlaps(b, p), `no overlap ${JSON.stringify(b)} ${side}`)
    }
  }
})
