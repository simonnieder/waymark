import { timeOfDay } from "./dates.ts"
import type { Entry, Quest } from "./domain.ts"

/**
 * Logged time never overlaps. These helpers are shared by the reducer (which enforces the
 * rule), the calendar (which snaps against neighbours) and the importer (which reports
 * conflicts before sending anything).
 */

type Span = Pick<Entry, "id" | "start" | "end">

/** The first entry that overlaps [start, end), ignoring `except`. Touching edges don't count. */
export function findOverlap<E extends Span>(entries: readonly E[], start: number, end: number, except?: string): E | undefined {
  let hit: E | undefined
  for (const e of entries) if (e.id !== except && e.start < end && start < e.end && (!hit || e.start < hit.start)) hit = e
  return hit
}

export const overlapMessage = (e: Pick<Entry, "title" | "start" | "end">) =>
  `That overlaps “${e.title}” (${timeOfDay(e.start)}–${timeOfDay(e.end)}). Logged time can't overlap.`

/** Parts of [start, end) not covered by any entry, in order. */
export function freeSegments(entries: readonly Span[], start: number, end: number): [number, number][] {
  const busy = entries.filter((e) => e.start < end && start < e.end).sort((a, b) => a.start - b.start)
  const out: [number, number][] = []
  let cur = start
  for (const e of busy) {
    if (e.start > cur) out.push([cur, Math.min(e.start, end)])
    cur = Math.max(cur, e.end)
    if (cur >= end) break
  }
  if (cur < end) out.push([cur, end])
  return out
}

/** Where a block can sit: the gap around `at` between its neighbours, within [min, max]. */
export function gapAround(entries: readonly Span[], at: number, min: number, max: number, except?: string): [number, number] {
  let lo = min
  let hi = max
  for (const e of entries) {
    if (e.id === except) continue
    if (e.end <= at) lo = Math.max(lo, e.end)
    else if (e.start >= at) hi = Math.min(hi, e.start)
    else return [at, at] // `at` is inside another entry
  }
  return [lo, hi]
}

// ---- Import --------------------------------------------------------------------------------

export interface ImportQuest {
  title: string
  color?: string | undefined
}
export interface ImportEntry {
  externalId: string
  /** Quest title, matched case-insensitively; null for none. */
  quest: string | null
  title: string
  start: number
  end: number
}

export interface ImportPlan {
  newQuests: ImportQuest[]
  add: ImportEntry[]
  duplicates: number
  invalid: { entry: ImportEntry; reason: string }[]
  conflicts: { entry: ImportEntry; with: Pick<Entry, "title" | "start" | "end"> }[]
}

const norm = (s: string) => s.trim().toLowerCase()

/** What importing would do, without changing anything. The reducer applies exactly this plan. */
export function planImport(
  ws: { quests: readonly Pick<Quest, "title">[]; entries: readonly Entry[] },
  source: string,
  quests: readonly ImportQuest[],
  entries: readonly ImportEntry[],
  now: number,
): ImportPlan {
  const have = new Set(ws.quests.map((q) => norm(q.title)))
  const newQuests: ImportQuest[] = []
  const used = new Set(entries.map((e) => e.quest).filter((q): q is string => !!q).map(norm))
  for (const q of quests) {
    const k = norm(q.title)
    if (!k || have.has(k) || !used.has(k)) continue
    have.add(k)
    newQuests.push(q)
  }
  for (const k of used)
    if (!have.has(k)) {
      have.add(k)
      newQuests.push({ title: entries.find((e) => e.quest && norm(e.quest) === k)!.quest!.trim() })
    }

  const seen = new Set(ws.entries.filter((e) => e.source === source && e.externalId).map((e) => e.externalId!))
  const placed: (Span & { title: string })[] = ws.entries.map((e) => ({ id: e.id, start: e.start, end: e.end, title: e.title }))
  const plan: ImportPlan = { newQuests, add: [], duplicates: 0, invalid: [], conflicts: [] }
  for (const e of [...entries].sort((a, b) => a.start - b.start)) {
    if (seen.has(e.externalId)) {
      plan.duplicates++
      continue
    }
    if (!(Number.isFinite(e.start) && Number.isFinite(e.end) && e.end > e.start)) {
      plan.invalid.push({ entry: e, reason: "end is not after start" })
      continue
    }
    if (e.end > now) {
      plan.invalid.push({ entry: e, reason: "still running or in the future" })
      continue
    }
    const hit = findOverlap(placed, e.start, e.end)
    if (hit) {
      plan.conflicts.push({ entry: e, with: hit })
      continue
    }
    seen.add(e.externalId)
    placed.push({ id: `import:${e.externalId}`, start: e.start, end: e.end, title: e.title })
    plan.add.push(e)
  }
  return plan
}

/** A gap shorter than this between blocks is closed. */
export const SNAP_GAP_MS = 60_000

/** Timer runs shorter than this are not logged (a start tapped by mistake). */
export const MIN_TIMER_ENTRY_MS = 30_000

/**
 * Where a timer for `taskId` started at `now` begins. If a block ended under a minute ago, the
 * new one connects to it: the same task continues that block (it is dropped and the timer takes
 * its start), another task, or a block too short to be a timer run, starts where it ended.
 */
export function timerStart(
  entries: ReadonlyArray<{ readonly id: string; readonly taskId: string | null; readonly start: number; readonly end: number }>,
  taskId: string,
  now: number,
): { start: number; continues?: string } {
  let last: (typeof entries)[number] | undefined
  for (const e of entries) if (e.end <= now && (!last || e.end > last.end)) last = e
  if (!last || now - last.end >= SNAP_GAP_MS) return { start: now }
  // A block shorter than a timer run that would be logged is never absorbed: stopping the timer
  // again within that run would drop it with the timer's own time.
  return last.taskId === taskId && last.end - last.start >= MIN_TIMER_ENTRY_MS ? { start: last.start, continues: last.id } : { start: last.end }
}
