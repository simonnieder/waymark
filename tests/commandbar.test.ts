import assert from "node:assert/strict"
import { test } from "node:test"
import { matchScore, parseJump, pushRecent, rank, type Rankable } from "../src/client/lib/commandSearch.ts"
import { aimTotal, cleanIcon, completionLine, dropIndex, placeId, shiftId } from "../src/client/lib/aims.ts"
import type { Entry } from "../src/shared/domain.ts"

const today = "2026-12-07" // a Monday

test("parseJump reads quick-add day words and weekdays", () => {
  assert.equal(parseJump("today", today), "2026-12-07")
  assert.equal(parseJump("tom", today), "2026-12-08")
  assert.equal(parseJump("yesterday", today), "2026-12-06")
  assert.equal(parseJump("tue", today), "2026-12-08")
  assert.equal(parseJump("Tuesday", today), "2026-12-08")
  assert.equal(parseJump("mon", today), "2026-12-14") // the next Monday, like @mon
  assert.equal(parseJump("last fri", today), "2026-12-04")
  assert.equal(parseJump("next wed", today), "2026-12-16")
  assert.equal(parseJump("this sun", today), "2026-12-13")
  assert.equal(parseJump("@fri", today), "2026-12-11")
  assert.equal(parseJump("go to thu", today), "2026-12-10")
})

test("parseJump reads weeks, offsets and calendar dates", () => {
  assert.equal(parseJump("next week", today), "2026-12-14")
  assert.equal(parseJump("nextweek", today), "2026-12-14")
  assert.equal(parseJump("last week", today), "2026-11-30")
  assert.equal(parseJump("in 3 days", today), "2026-12-10")
  assert.equal(parseJump("+10", today), "2026-12-17")
  assert.equal(parseJump("-2", today), "2026-12-05")
  assert.equal(parseJump("12 dec", today), "2026-12-12")
  assert.equal(parseJump("dec 12", today), "2026-12-12")
  assert.equal(parseJump("3rd January", today), "2027-01-03") // nearest occurrence, so next year
  assert.equal(parseJump("1 nov", today), "2026-11-01")
  assert.equal(parseJump("12 dec 2027", today), "2027-12-12")
  assert.equal(parseJump("24.12.", today), "2026-12-24")
  assert.equal(parseJump("2026-12-09", today), "2026-12-09")
})

test("parseJump ignores things that aren't dates", () => {
  for (const q of ["", "monkey", "read paper", "31 feb", "2026-02-30", "mo", "dec", "13.13.", "december"]) assert.equal(parseJump(q, today), null, q)
})

test("matchScore prefers word starts, needs every token, and allows loose subsequences", () => {
  assert.equal(matchScore("xyz", "Read paper"), null)
  assert.equal(matchScore("read zz", "Read paper"), null)
  assert.ok(matchScore("pap", "Read paper")! > matchScore("ape", "Read paper")!)
  assert.ok(matchScore("dsm", "discrmath") !== null)
  assert.equal(matchScore("dqz", "discrmath"), null)
  assert.ok(matchScore("week", "Week")! > matchScore("week", "Weekly review")!)
  // Hidden words match too, but count for less than the title.
  assert.ok(matchScore("ase", "Exercise sheet", "ase") !== null)
  assert.ok(matchScore("ase", "ase")! > matchScore("ase", "Exercise sheet", "ase")!)
  assert.ok(matchScore("café", "Cafe run") !== null)
  assert.equal(matchScore("pro", "Switch to light theme", "dark light mode appearance toggle"), null)
})

test("rank puts the likely pick first: open and near tasks over done and far ones", () => {
  const items: Rankable[] = [
    { key: "t1", kind: "task", title: "Proof sheet 5", day: "2026-10-01", done: true },
    { key: "t2", kind: "task", title: "Proof sheet 6", day: "2026-12-08", done: false },
    { key: "t3", kind: "task", title: "Proofread essay", day: null, done: false },
    { key: "a1", kind: "aim", title: "discrmath" },
    { key: "x1", kind: "action", title: "Week overview", words: "week" },
  ]
  assert.deepEqual(rank("proof sheet", items, today).map((i) => i.key), ["t2", "t1"])
  assert.equal(rank("proof", items, today)[0]!.key, "t2")
  assert.equal(rank("disc", items, today)[0]!.key, "a1")
  assert.equal(rank("week", items, today)[0]!.key, "x1")
  assert.deepEqual(rank("", items, today, 2).map((i) => i.key), ["t1", "t2"])
})

test("pushRecent keeps the newest first without duplicates", () => {
  assert.deepEqual(pushRecent(["a", "b", "c"], "b"), ["b", "a", "c"])
  assert.deepEqual(pushRecent(["a", "b", "c"], "d", 3), ["d", "a", "b"])
})

test("aim ordering helpers move one aim and report no-ops", () => {
  const ids = ["a", "b", "c", "d"]
  assert.deepEqual(shiftId(ids, "b", -1), ["b", "a", "c", "d"])
  assert.deepEqual(shiftId(ids, "b", 1), ["a", "c", "b", "d"])
  assert.equal(shiftId(ids, "a", -1), null)
  assert.equal(shiftId(ids, "d", 1), null)
  assert.deepEqual(placeId(ids, "a", 3), ["b", "c", "d", "a"])
  assert.equal(placeId(ids, "c", 2), null)
  assert.equal(dropIndex([10, 30, 50], 5), 0)
  assert.equal(dropIndex([10, 30, 50], 31), 2)
  assert.equal(dropIndex([10, 30, 50], 99), 3)
})

test("aimTotal sums every entry and completionLine stays calm", () => {
  const h = 3_600_000
  const at = (day: string, hour: number) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00`).getTime()
  const e = (id: string, q: string | null, day: string, hours: number): Entry => ({ id, taskId: null, questId: q, title: "", start: at(day, 9), end: at(day, 9) + hours * h })
  const entries = [e("1", "q", "2026-12-01", 2), e("2", "q", "2026-12-01", 1), e("3", "q", "2026-12-03", 1.5), e("4", "other", "2026-12-03", 5)]
  const t = aimTotal(entries, "q")
  assert.equal(t.ms, 4.5 * h)
  assert.equal(t.days, 2)
  assert.equal(completionLine("ase", t), "“ase” is complete. 4h 30m over 2 days.")
  assert.equal(completionLine("ase", { ms: 0, days: 0 }), "“ase” is complete.")
  assert.equal(completionLine("ase", { ms: h, days: 1 }), "“ase” is complete. 1h over one day.")
})

test("cleanIcon accepts one symbol or emoji only", () => {
  assert.equal(cleanIcon(" ★ "), "★")
  assert.equal(cleanIcon("🧠"), "🧠")
  assert.equal(cleanIcon("👩‍💻"), "👩‍💻")
  assert.equal(cleanIcon("ab"), null)
  assert.equal(cleanIcon(""), null)
})
