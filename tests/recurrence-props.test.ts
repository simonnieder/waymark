import assert from "node:assert/strict"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/node"
import type { RecurrenceRule } from "../src/shared/domain.ts"
import { matches, occurrencesBetween } from "../src/shared/recurrence.ts"
import { cloneDraft, makeCtx, materialize } from "../src/server/reducer.ts"
import { emptyWorkspace } from "../src/server/seed.ts"

/**
 * Recurrence rules against a calendar built in UTC (not with the code under test), in time
 * zones whose DST changes land on or near midnight, over month ends, Feb 29 and year ends.
 *
 * A series yields exactly the days its rule names: no duplicates, no skipped day, nothing
 * outside [start, until]. Monthly and yearly rules on the 29th–31st clamp to the month's last
 * day (Jan 31 → Feb 28/29 → Mar 31), as addMonths documents.
 */

const ZONES = ["Europe/Vienna", "America/Sao_Paulo", "America/Santiago", "Australia/Lord_Howe", "America/New_York", "UTC"] as const
const DAY_MS = 86_400_000

function inZone<A>(tz: string, f: () => A): A {
  const old = process.env.TZ
  process.env.TZ = tz
  try {
    return f()
  } finally {
    process.env.TZ = old
  }
}

// ---- A UTC calendar: day numbers since 1970-01-01 -------------------------------------------

const dn = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / DAY_MS
const fromDn = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10)
/** 0 = Monday … 6 = Sunday. 1970-01-01 was a Thursday. */
const wd = (n: number) => (((n + 3) % 7) + 7) % 7
const mondayWeek = (n: number) => Math.floor((n + 3) / 7)
const lastOfMonth = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate()
/** Day `k` months after `start`, clamped to that month's last day. */
function monthsAfter(start: string, k: number): string {
  const y = +start.slice(0, 4)
  const m0 = +start.slice(5, 7) - 1 + k
  const ty = y + Math.floor(m0 / 12)
  const tm = ((m0 % 12) + 12) % 12
  const d = Math.min(+start.slice(8, 10), lastOfMonth(ty, tm))
  return fromDn(Date.UTC(ty, tm, d) / DAY_MS)
}

/** The days the rule names in [from, to], by the UTC calendar. */
function expected(rule: RecurrenceRule, from: string, to: string): string[] {
  const n = rule.interval
  const lo = Math.max(dn(from), dn(rule.start))
  const hi = Math.min(dn(to), rule.until ? dn(rule.until) : Infinity)
  const out: string[] = []
  if (rule.freq === "daily" || rule.freq === "weekly") {
    const s = dn(rule.start)
    const wds = rule.weekdays?.length ? rule.weekdays : [wd(s)]
    for (let d = lo; d <= hi; d++) {
      if (rule.freq === "daily" ? (d - s) % n === 0 : (mondayWeek(d) - mondayWeek(s)) % n === 0 && wds.includes(wd(d))) out.push(fromDn(d))
    }
    return out
  }
  const step = rule.freq === "monthly" ? n : 12 * n
  for (let k = 0; ; k += step) {
    const d = dn(monthsAfter(rule.start, k))
    if (d > hi) break
    if (d >= lo) out.push(fromDn(d))
  }
  return out
}

// ---- Generators ----------------------------------------------------------------------------

/** Days in 2026–2029, often at a month end, the 29th or a Feb 29. */
const day = gen.oneOf(
  gen.int({ min: dn("2026-01-01"), max: dn("2029-12-31") }).map(fromDn),
  gen
    .tuple(gen.int({ min: 2026, max: 2029 }), gen.int({ min: 0, max: 11 }), gen.int({ min: 0, max: 3 }))
    .map(([y, m, back]) => fromDn(Date.UTC(y, m + 1, 0) / DAY_MS - back)),
  gen.constantFrom("2028-02-29", "2027-03-28", "2026-10-25", "2026-12-31", "2027-01-01"),
)

const rule = gen
  .tuple(
    gen.constantFrom<RecurrenceRule["freq"]>("daily", "weekly", "monthly", "yearly"),
    gen.int({ min: 1, max: 3 }),
    gen.option(gen.uniqueArray(gen.int({ min: 0, max: 6 }), { minLength: 1, maxLength: 3 })),
    day,
    gen.option(gen.int({ min: 0, max: 800 })),
  )
  .map(([freq, interval, weekdays, start, until]): RecurrenceRule => ({
    freq,
    interval,
    ...(freq === "weekly" && weekdays ? { weekdays: [...weekdays].sort() } : {}),
    start,
    until: until === null ? null : fromDn(dn(start) + until),
  }))

const zone = gen.constantFrom(...ZONES)

propTest(
  "a series yields exactly the days its rule names, in every time zone",
  property(zone, rule, day, gen.int({ min: 0, max: 500 }), (tz, r, from, len, cx) =>
    inZone(tz, () => {
      const to = fromDn(dn(from) + len)
      cx.collect(r.freq)
      const got = occurrencesBetween(r, from, to)
      const want = expected(r, from, to)
      assert.deepEqual(got, want, "occurrences-match-calendar")
      for (let i = 1; i < got.length; i++) assert.ok(got[i - 1] < got[i], "no-duplicates-in-order")
      for (const d of want) assert.ok(matches(r, d), "matches-every-occurrence")
    }),
  )
    .example(["Europe/Vienna", { freq: "monthly", interval: 1, start: "2028-01-31", until: null }, "2028-01-01", 400])
    .example(["America/Sao_Paulo", { freq: "yearly", interval: 1, start: "2028-02-29", until: null }, "2028-01-01", 500])
    .example(["America/Santiago", { freq: "weekly", interval: 2, weekdays: [0, 6], start: "2026-09-05", until: null }, "2026-08-30", 60]),
)

propTest(
  "materializing a window twice creates nothing the second time",
  property(zone, rule, gen.int({ min: 0, max: 90 }), gen.int({ min: 0, max: 400 }), (tz, r, ahead, len, cx) =>
    inZone(tz, () => {
      const today = r.start <= "2027-06-01" ? r.start : "2027-06-01"
      const now = new Date(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10), 12).getTime()
      let n = 0
      const ctx = makeCtx(now, () => `c${++n}`)
      const ws = emptyWorkspace()
      const d = cloneDraft({ ...ws, series: [{ id: "s", title: "S", notes: "", questId: null, rule: { ...r, until: r.until ?? null }, skipped: [] }] })
      const from = fromDn(dn(today) + ahead - 30)
      const to = fromDn(dn(from) + len)
      const first = materialize(d, from, to, ctx)
      cx.collect(first ? "created" : "nothing")
      const once = JSON.stringify(d)
      assert.equal(materialize(d, from, to, ctx), 0, "second-run-creates-nothing")
      assert.equal(JSON.stringify(d), once, "second-run-changes-nothing")
      // A wider window only adds the days the narrower one left out.
      materialize(d, fromDn(dn(from) - 10), fromDn(dn(to) + 10), ctx)
      const days = d.tasks.map((t) => t.day!)
      assert.equal(new Set(days).size, days.length, "one-copy-per-day")
      const lo = from < today ? today : from
      assert.deepEqual(
        days.filter((x) => x >= lo && x <= to).sort(),
        expected(r, lo, to),
        "copies-on-every-occurrence",
      )
    }),
  ),
)
