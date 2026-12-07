import assert from "node:assert/strict"
import { test } from "node:test"
import { deletedMessage, SWIPE_W, swipeIntent, swipeOffset, swipeSettles } from "../src/client/lib/swipe.ts"

test("swipe intent: waits for movement, then picks horizontal swipe or vertical scroll", () => {
  assert.equal(swipeIntent(3, 2), null)
  assert.equal(swipeIntent(-20, 4), "swipe")
  assert.equal(swipeIntent(-10, 12), "scroll")
  assert.equal(swipeIntent(2, 30), "scroll")
})

test("swipe offset: left only, rubber-bands past the button, starts from open", () => {
  assert.equal(swipeOffset(30, false), 0)
  assert.equal(swipeOffset(-40, false), -40)
  assert.ok(swipeOffset(-200, false) > -200 && swipeOffset(-200, false) < -SWIPE_W)
  assert.equal(swipeOffset(0, true), -SWIPE_W)
  assert.equal(swipeOffset(SWIPE_W, true), 0)
})

test("swipe settles open past half the width or on a flick", () => {
  assert.equal(swipeSettles(-SWIPE_W / 2 - 1), true)
  assert.equal(swipeSettles(-10), false)
  assert.equal(swipeSettles(-10, -1), true)
  assert.equal(swipeSettles(-80, 1), false)
})

test("deleted message names the scope for repeats", () => {
  assert.equal(deletedMessage("read"), "Deleted “read”")
  assert.equal(deletedMessage("read", "future"), "Deleted “read” and later repeats")
  assert.equal(deletedMessage("read", "all"), "Deleted every “read” repeat")
  assert.equal(deletedMessage("x".repeat(50)).length, "Deleted “”".length + 40)
})
