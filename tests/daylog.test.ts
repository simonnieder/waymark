import assert from "node:assert/strict"
import { test } from "node:test"
import type { Entry } from "../src/shared/domain.ts"
import { aimStats, dayLog, daySummary } from "../src/client/lib/daylog.ts"
import { dayDistance, dur, listJoin } from "../src/client/lib/format.ts"

const at = (day: string, h: number, m = 0) => {
  const [y, mo, d] = day.split("-").map(Number)
  return new Date(y, mo - 1, d, h, m).getTime()
}
let n = 0
const entry = (questId: string | null, title: string, day: string, h: number, mins: number): Entry => ({
  id: `e${++n}`,
  taskId: null,
  questId,
  title,
  start: at(day, h),
  end: at(day, h) + mins * 60000,
})
const names = { quest: (id: string) => ({ q1: "discrmath", q2: "ase" })[id], task: () => undefined }
const aimName = names.quest

test("dur and listJoin write durations and lists one way", () => {
  assert.equal(dur(70 * 60000), "1h\u00a010m")
  assert.equal(dur(3 * 3600000), "3h")
  assert.equal(dur(45 * 60000), "45m")
  assert.equal(listJoin(["a"]), "a")
  assert.equal(listJoin(["a", "b"]), "a and b")
  assert.equal(listJoin(["a", "b", "c"]), "a, b and c")
  assert.equal(listJoin(["a", "b", "c", "d"]), "a, b and 2 more")
})

test("dayDistance reads naturally either side of today", () => {
  assert.equal(dayDistance("2026-12-06", "2026-12-06"), "Today")
  assert.equal(dayDistance("2026-12-05", "2026-12-06"), "Yesterday")
  assert.equal(dayDistance("2026-12-03", "2026-12-06"), "3 days ago")
  assert.equal(dayDistance("2026-12-09", "2026-12-06"), "In 3 days")
  assert.equal(dayDistance("2026-11-15", "2026-12-06"), "3 weeks ago")
})

test("dayLog groups by aim, hides titles that only repeat the aim, puts no-aim time last", () => {
  const d = "2026-12-03"
  const es = [
    entry(null, "Untitled", d, 8, 40),
    entry("q1", "discrmath", d, 10, 45),
    entry("q1", "Proof sheet 4", d, 12, 30),
    entry("q1", "discrmath", d, 14, 60),
    entry("q2", "ase", "2026-12-04", 9, 60),
  ]
  const g = dayLog(es, d, names)
  assert.deepEqual(g.map((x) => [x.key, x.ms / 60000, x.sessions]), [["q1", 135, 3], ["", 40, 1]])
  assert.deepEqual(g[0].items, [{ title: "Proof sheet 4", ms: 30 * 60000, count: 1 }])
  assert.deepEqual(g[1].items, [])
  assert.equal(g[0].from, at(d, 10))
  assert.equal(g[0].to, at(d, 15))
})

test("daySummary: no zeros, no 'yet' on past days, plan wording ahead", () => {
  const d = "2026-12-03"
  const one = dayLog([entry("q2", "ase", d, 7, 69)], d, names)
  assert.equal(daySummary({ kind: "past", groups: one, aimName, done: 0, open: 0 }), "1h\u00a09m logged, all on ase.")
  const two = dayLog([entry("q1", "x", d, 7, 60), entry("q2", "ase", d, 9, 30)], d, names)
  assert.equal(daySummary({ kind: "past", groups: two, aimName, done: 2, open: 0 }), "1h\u00a030m logged on discrmath and ase. 2 tasks done.")
  assert.equal(daySummary({ kind: "past", groups: [], aimName, done: 1, open: 0 }), "1 task done, no time logged.")
  assert.equal(daySummary({ kind: "past", groups: [], aimName, done: 0, open: 0 }), "Nothing logged or done.")
  assert.equal(daySummary({ kind: "today", groups: two, aimName, done: 4, open: 1 }), "1 to go, 4 done. 1h\u00a030m logged so far, mostly discrmath.")
  assert.equal(daySummary({ kind: "today", groups: [], aimName, done: 0, open: 0 }), "Nothing planned or logged yet.")
  assert.equal(daySummary({ kind: "future", groups: [], aimName, done: 0, open: 3 }), "3 tasks planned.")
  assert.equal(daySummary({ kind: "future", groups: [], aimName, done: 0, open: 0 }), "Nothing planned yet.")
})

test("aimStats buckets time into weeks ending this week and finds the last day worked", () => {
  const today = "2026-12-06" // a Sunday
  const es = [entry("q1", "a", "2026-12-04", 9, 60), entry("q1", "a", "2026-11-25", 9, 30), entry("q2", "b", "2026-12-05", 9, 15), entry("q1", "a", "2026-09-01", 9, 10)]
  const s = aimStats(es, "q1", today, 4)
  assert.deepEqual(s.weeks.map((ms) => ms / 60000), [0, 0, 30, 60])
  assert.equal(s.week, 60 * 60000)
  assert.equal(s.total, 100 * 60000)
  assert.equal(s.last, "2026-12-04")
  assert.equal(aimStats(es, "q3", today).last, null)
})
