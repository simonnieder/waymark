import assert from "node:assert/strict"
import { test } from "node:test"
import { barRow, dotGeometry, FONT, layoutText, ledClockText, ledIdleText, LOGO } from "../src/client/lib/dotmatrix.ts"

test("every digit is 5×7 and the colon is one column", () => {
  for (const ch of "0123456789") {
    assert.equal(FONT[ch].length, 7, ch)
    for (const row of FONT[ch]) assert.match(row, /^[01]{5}$/, ch)
  }
  assert.deepEqual(
    FONT[":"].map((r) => r.length),
    [1, 1, 1, 1, 1, 1, 1],
  )
  assert.equal(LOGO.length, 5)
})

test("clock text: MM:SS under an hour, H:MM:SS after; idle is H:MM", () => {
  assert.equal(ledClockText(0), "00:00")
  assert.equal(ledClockText(-5000), "00:00")
  assert.equal(ledClockText(754_999), "12:34")
  assert.equal(ledClockText(3_600_000), "1:00:00")
  assert.equal(ledClockText(3 * 3_600_000 + 5 * 60_000 + 9_000), "3:05:09")
  assert.equal(ledIdleText(45 * 60_000), "0:45")
  assert.equal(ledIdleText(70 * 60_000 + 59_000), "1:10")
})

test("layout puts one blank column between characters and marks the colon", () => {
  const { rows, colons } = layoutText("12:34")
  // 4 digits × 5 + colon 1 + 4 gaps = 25 columns, 7 rows.
  assert.equal(rows.length, 7)
  for (const r of rows) assert.equal(r.length, 25)
  assert.deepEqual(colons, [12])
  // The gap columns are dark in every row.
  for (const gap of [5, 11, 13, 19]) for (const r of rows) assert.equal(r[gap], "0")
  // The colon lights rows 2 and 4 only.
  assert.equal(rows.map((r) => r[12]).join(""), "0010100")
  // The first digit is the font's "1", the last the font's "4".
  assert.deepEqual(
    rows.map((r) => r.slice(0, 5)),
    [...FONT["1"]],
  )
  assert.deepEqual(
    rows.map((r) => r.slice(20)),
    [...FONT["4"]],
  )
  assert.deepEqual(layoutText("1:00:00").colons, [6, 20])
  assert.throws(() => layoutText("1a"))
})

test("progress bar lights floor(frac·n) dots and clamps", () => {
  assert.equal(barRow(0, 4), "0000")
  assert.equal(barRow(0.5, 4), "1100")
  assert.equal(barRow(0.74, 4), "1100")
  assert.equal(barRow(1.6, 4), "1111")
  assert.equal(barRow(-1, 3), "000")
  assert.equal(barRow(Number.NaN, 3), "000")
})

test("dot geometry snaps to device pixels and keeps a gap", () => {
  for (const dpr of [1, 1.5, 2, 3])
    for (const pitch of [1, 1.5, 2, 2.5, 3, 4, 9, 14]) {
      const g = dotGeometry(pitch, dpr)
      const cell = g.pitch * dpr
      const dot = g.size * dpr
      const inset = g.inset * dpr
      for (const v of [cell, dot, inset]) assert.ok(Math.abs(v - Math.round(v)) < 1e-9, `${pitch}@${dpr}: ${v}`)
      assert.ok(cell >= 3, `${pitch}@${dpr} cell ${cell}`)
      assert.ok(dot >= 1 && dot <= cell - 1, `${pitch}@${dpr} dot ${dot}`)
      assert.ok(inset + dot <= cell)
    }
  assert.deepEqual(dotGeometry(2, 1), { pitch: 3, size: 2, inset: 0 })
  assert.deepEqual(dotGeometry(2, 2), { pitch: 2, size: 1.5, inset: 0 })
  assert.equal(dotGeometry(1, 0).pitch, 3)
})
