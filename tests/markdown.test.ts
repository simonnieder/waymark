import assert from "node:assert/strict"
import { test } from "node:test"
import { checklistCount, parseBlocks, parseInline, safeHref, toggleChecklist } from "../src/client/lib/markdown.ts"

test("toggleChecklist flips only the given line", () => {
  const src = "# Plan\n- [ ] call Anna\n- [x] book flat\n  * [ ] nested\nplain - [ ] text"
  assert.equal(toggleChecklist(src, 1), "# Plan\n- [x] call Anna\n- [x] book flat\n  * [ ] nested\nplain - [ ] text")
  assert.equal(toggleChecklist(src, 2), "# Plan\n- [ ] call Anna\n- [ ] book flat\n  * [ ] nested\nplain - [ ] text")
  assert.equal(toggleChecklist(src, 3), "# Plan\n- [ ] call Anna\n- [x] book flat\n  * [x] nested\nplain - [ ] text")
  assert.equal(toggleChecklist(src, 0), src, "a heading is not a checkbox")
  assert.equal(toggleChecklist(src, 4), src, "a mid-line [ ] is not a checkbox")
  assert.equal(toggleChecklist(src, 99), src, "out of range is a no-op")
  assert.equal(toggleChecklist(toggleChecklist(src, 1), 1), src, "toggling twice restores the text")
})

test("checklist items keep their source line", () => {
  const blocks = parseBlocks("Intro\n\n- [ ] one\n- [X] two\n- three")
  assert.equal(blocks[0].t, "p")
  const list = blocks[1]
  assert.equal(list.t, "ul")
  if (list.t !== "ul") return
  assert.deepEqual(list.items.map((i) => [i.check, i.line]), [[false, 2], [true, 3], [null, 4]])
  assert.deepEqual(checklistCount("- [ ] one\n- [X] two\n- three"), { done: 1, total: 2 })
})

test("headings, ordered lists, quotes and rules", () => {
  const b = parseBlocks("## Steps\n1. first\n2. second\n---\n> quoted")
  assert.deepEqual(b.map((x) => x.t), ["h", "ol", "hr", "quote"])
  assert.equal(b[0].t === "h" && b[0].level, 2)
  assert.equal(b[1].t === "ol" && b[1].items.length, 2)
})

test("inline marks and safe links", () => {
  assert.deepEqual(parseInline("a **bold** and *it* `x`"), [
    { t: "text", v: "a " },
    { t: "b", c: [{ t: "text", v: "bold" }] },
    { t: "text", v: " and " },
    { t: "i", c: [{ t: "text", v: "it" }] },
    { t: "text", v: " " },
    { t: "code", v: "x" },
  ])
  assert.deepEqual(parseInline("see [docs](https://example.com/a)"), [
    { t: "text", v: "see " },
    { t: "a", href: "https://example.com/a", c: [{ t: "text", v: "docs" }] },
  ])
  assert.deepEqual(parseInline("go to https://x.dev/p."), [
    { t: "text", v: "go to " },
    { t: "a", href: "https://x.dev/p", c: [{ t: "text", v: "https://x.dev/p" }] },
    { t: "text", v: "." },
  ])
  assert.deepEqual(parseInline("[bad](javascript:alert(1))")[0].t, "text")
  assert.equal(safeHref("data:text/html,hi"), null)
  assert.deepEqual(parseInline("snake_case_name"), [{ t: "text", v: "snake_case_name" }])
})
