import assert from "node:assert/strict"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/node"
import { addDays, dayStart, toDay } from "../src/shared/dates.ts"
import type { Entry, Quest, Workspace } from "../src/shared/domain.ts"
import { weekStats } from "../src/shared/review.ts"
import { hoursSummary } from "../src/server/queries.ts"
import { emptyWorkspace } from "../src/server/seed.ts"

/**
 * The week's numbers, in weeks with a DST change, with blocks crossing midnight and the week's
 * edges and with the timer running (time can be logged by hand while it runs):
 *
 * - the days add up to the week, and so do the aims plus time without an aim, and the heat map;
 * - the week counts each logged moment inside it exactly once (never twice, never lost);
 * - the review and the hours summary agree;
 * - no total or goal progress is negative.
 */

const ZONES = ["Europe/Vienna", "America/Sao_Paulo", "America/Santiago", "Australia/Lord_Howe", "UTC"] as const
const MIN = 60_000

function inZone<A>(tz: string, f: () => A): A {
  const old = process.env.TZ
  process.env.TZ = tz
  try {
    return f()
  } finally {
    process.env.TZ = old
  }
}

/** Mondays of weeks holding a DST change in one of the zones, and a plain week. */
const MONDAYS = ["2026-03-23", "2026-03-30", "2026-10-19", "2026-10-26", "2026-09-07", "2026-04-06", "2026-12-28", "2026-06-15"] as const

const quest = (id: string, goal: number | undefined): Quest => ({
  id, title: id, description: "", color: "#000000", icon: "◆", status: "active", order: 1, createdAt: 0, completedAt: null,
  ...(goal === undefined ? {} : { weeklyGoalHours: goal }),
})

/** Entries as (gap, length) in minutes from 2 days before the Monday: never overlapping each other. */
const blocks = gen.array(
  gen.tuple(gen.int({ min: 0, max: 24 * 60 }), gen.int({ min: 1, max: 26 * 60 }), gen.constantFrom<string | null>("q1", "q2", null)),
  { maxLength: 10 },
)
/** The timer: minutes after the first entry starts, and how long ago now (may cover hand-logged time). */
const timer = gen.option(gen.tuple(gen.int({ min: 0, max: 10 * 24 * 60 }), gen.int({ min: 0, max: 3 * 24 * 60 })))

function build(monday: string, bs: [number, number, string | null][], tm: [number, number] | null, goals: [number | undefined, number | undefined]) {
  let at = dayStart(addDays(monday, -2))
  const entries: Entry[] = bs.map(([gap, len, q], i) => {
    const start = at + gap * MIN
    at = start + len * MIN
    return { id: `e${i}`, taskId: i % 3 === 0 ? "k1" : null, questId: q, title: `e${i}`, start, end: at }
  })
  const t0 = dayStart(addDays(monday, -2))
  const timerStart = tm ? t0 + tm[0] * MIN : null
  const now = Math.max(at, timerStart ?? 0) + (tm ? tm[1] * MIN : 0) + 1
  const base = emptyWorkspace()
  const ws: Workspace = {
    ...base,
    quests: [quest("q1", goals[0]), quest("q2", goals[1])],
    tasks: [{ id: "k1", title: "k1", notes: "", questId: "q1", day: monday, startMinute: null, durationMinutes: null, done: false, doneAt: null, order: 1, createdAt: 0, seriesId: null }],
    entries,
    timer: timerStart === null ? null : { taskId: "k1", start: timerStart },
  }
  return { ws, now }
}

/** Measure of the union of spans, clipped to [a, b). */
function covered(spans: { start: number; end: number }[], a: number, b: number): number {
  let total = 0
  let at = a
  for (const s of [...spans].sort((x, y) => x.start - y.start)) {
    const lo = Math.max(s.start, at)
    const hi = Math.min(s.end, b)
    if (hi > lo) total += hi - lo
    at = Math.max(at, Math.min(s.end, b))
  }
  return total
}

const goal = gen.option(gen.constantFrom(0.5, 3, 40)).map((g) => g ?? undefined)

propTest(
  "the week's totals add up, count each moment once and agree with the hours summary",
  property(gen.constantFrom(...ZONES), gen.constantFrom(...MONDAYS), blocks, timer, gen.tuple(goal, goal), (tz, monday, bs, tm, goals, cx) =>
    inZone(tz, () => {
      const { ws, now } = build(monday, bs, tm, goals)
      const today = toDay(new Date(now))
      const s = weekStats(ws, monday, now, today)
      cx.collect(ws.timer ? "timer" : "no timer")
      const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)

      assert.equal(sum(s.days.map((d) => d.ms)), s.totalMs, "days-sum-to-week")
      assert.equal(s.aimMs + s.otherMs, s.totalMs, "aim-plus-other-is-week")
      assert.equal(sum(s.perAim.map((a) => a.ms)), s.totalMs, "per-aim-sums-to-week")
      assert.equal(sum(s.heat.flat()), s.totalMs, "heat-sums-to-week")
      for (const d of s.days) assert.equal(sum(Object.values(d.byAim)), d.ms, "day-by-aim-sums-to-day")

      const live = [...ws.entries, ...(ws.timer ? [{ start: ws.timer.start, end: now }] : [])]
      const wa = dayStart(monday)
      const wb = dayStart(addDays(monday, 7))
      assert.equal(s.totalMs, covered(live, wa, wb), "each-moment-counted-once")

      const h = hoursSummary(ws, s.weekStart, s.weekEnd, now)
      assert.equal(h.totalMs, s.totalMs, "summary-total-matches-review")
      assert.equal(h.questMs, s.aimMs, "summary-aim-time-matches-review")
      assert.equal(s.trend[s.trend.length - 1].ms, s.totalMs, "trend-ends-at-this-week")

      assert.ok(s.totalMs >= 0 && s.aimMs >= 0 && s.otherMs >= 0 && s.prevTotalMs >= 0, "totals-not-negative")
      assert.ok(s.targetProgress >= 0, "target-progress-not-negative")
      for (const a of s.perAim) {
        assert.ok(a.ms >= 0 && a.prevMs >= 0, "aim-time-not-negative")
        assert.ok(a.goalMs === null || a.goalMs > 0, "aim-goal-positive-or-none")
      }
      for (const row of s.heat) for (const v of row) assert.ok(v >= 0, "heat-not-negative")
    }),
  )
    // Found by this property: time logged by hand while the timer ran counted twice until it stopped.
    .example(["Europe/Vienna", "2026-03-23", [[0, 1, "q1"], [1320, 1560, "q1"]], [0, 0], [undefined, undefined]])
    // Found by this property: the heat map dropped the 25th hour of the day DST ends.
    .example(["Europe/Vienna", "2026-10-19", [], [8640, 4320], [undefined, undefined]]),
)
