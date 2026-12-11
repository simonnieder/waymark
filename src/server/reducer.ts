import { Result, type Types } from "effect"
import type { Command } from "../shared/commands.ts"
import { addDays, startOfWeek, timeOfDay, toDay } from "../shared/dates.ts"
import type { Entry, Quest, RecurrenceRule, Task, Workspace } from "../shared/domain.ts"
import { QUEST_COLORS } from "../shared/aims.ts"
import { DAY_START_HOUR, ESTIMATE_MINUTES, inRange, START_MINUTE, WEEK_HOURS, WEEKDAY } from "../shared/limits.ts"
import { findOverlap, freeSegments, MIN_TIMER_ENTRY_MS, overlapMessage, planImport, timerStart } from "../shared/entries.ts"
import { matches, occurrencesBetween, seriesStart } from "../shared/recurrence.ts"
import { liveGoals, MAX_FOCUS_AIMS, mergeWeekReview } from "../shared/review.ts"
import {
  type DomainError,
  EntryNotFound,
  InvalidCommand,
  InvalidTime,
  NoTimerRunning,
  QuestNotFound,
  TaskNotFound,
} from "./errors.ts"

/**
 * The pure core of the planner: apply one Command to a mutable draft of the
 * workspace. The Planner service clones the current workspace, runs this, and
 * only commits the draft if it succeeds, so a failed command never leaves
 * partial changes behind.
 */

export type Draft = Types.DeepMutable<Workspace>
type DTask = Draft["tasks"][number]
type DSeries = Draft["series"][number]

export interface Ctx {
  readonly now: number
  readonly today: string
  readonly newId: () => string
}

export const makeCtx = (now: number, newId: () => string = randomId): Ctx => ({
  now,
  today: toDay(new Date(now)),
  newId,
})

export function randomId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 12)
}

export const cloneDraft = (ws: Workspace): Draft => structuredClone(ws) as Draft

/** Entries shorter than this are discarded when a timer stops (shared with timerStart). */
export { MIN_TIMER_ENTRY_MS }
export const UNDO_LIMIT = 50
export const WINDOW_PAST_DAYS = 7
export const WINDOW_FUTURE_DAYS = 60

/** The aim palette lives in shared/aims.ts so the client can offer the same swatches. */
export { QUEST_COLORS }

/** First palette colour no active aim uses yet, else cycle. */
const nextQuestColor = (d: Draft) => {
  const used = new Set(d.quests.filter((q) => q.status === "active").map((q) => q.color.toLowerCase()))
  return QUEST_COLORS.find((c) => !used.has(c)) ?? QUEST_COLORS[d.quests.length % QUEST_COLORS.length]!
}

// ---------------------------------------------------------------------------
// Lookups

const findTask = (d: Draft, id: string) => {
  const t = d.tasks.find((x) => x.id === id)
  return t ? Result.succeed(t) : Result.fail(TaskNotFound.of(id))
}

const findQuest = (d: Draft, id: string) => {
  const q = d.quests.find((x) => x.id === id)
  return q ? Result.succeed(q) : Result.fail(QuestNotFound.of(id))
}

const findEntry = (d: Draft, id: string) => {
  const e = d.entries.find((x) => x.id === id)
  return e ? Result.succeed(e) : Result.fail(EntryNotFound.of(id))
}

/** Validate an optional/nullable quest reference; returns the normalized value. */
const checkQuestRef = (d: Draft, questId: string | null | undefined) =>
  questId ? Result.map(findQuest(d, questId), () => questId) : Result.succeed(questId)

const invalid = (message: string) => Result.fail(new InvalidCommand({ message }))

// ---------------------------------------------------------------------------
// Ordering

/** Tasks sharing a list (a day, or the backlog when day is null), sorted by order. */
export const listOf = (d: { readonly tasks: ReadonlyArray<Task> }, day: string | null, excludeId?: string) =>
  d.tasks.filter((t) => t.day === day && t.id !== excludeId).sort((a, b) => a.order - b.order)

/**
 * Compute an `order` value for a task placed into `day`'s list: before
 * `beforeId` if given, else at the top or bottom.
 */
export function placeOrder(
  d: Draft,
  day: string | null,
  opts: { beforeId?: string | null; position: "top" | "bottom"; excludeId?: string },
): Result.Result<number, InvalidCommand | TaskNotFound> {
  return Result.gen(function* () {
    const list = listOf(d, day, opts.excludeId) as Array<DTask>
    if (opts.beforeId) {
      if (!d.tasks.some((t) => t.id === opts.beforeId)) return yield* Result.fail(TaskNotFound.of(opts.beforeId))
      let idx = list.findIndex((t) => t.id === opts.beforeId)
      if (idx === -1) return yield* invalid(`beforeId "${opts.beforeId}" is not in the list for ${day ?? "the backlog"}`)
      const prev = list[idx - 1]
      const next = list[idx]
      if (!prev) return next.order - 1
      if (next.order - prev.order < 1e-6) {
        list.forEach((t, i) => (t.order = i + 1))
        idx = list.findIndex((t) => t.id === opts.beforeId)
      }
      return (list[idx - 1].order + list[idx].order) / 2
    }
    if (list.length === 0) return 1
    return opts.position === "top" ? list[0].order - 1 : list[list.length - 1].order + 1
  })
}

// ---------------------------------------------------------------------------
// Validation

const checkMinutes = (startMinute: number | null | undefined, durationMinutes: number | null | undefined) => {
  if (startMinute != null && !inRange(startMinute, START_MINUTE))
    return invalid(`startMinute must be between ${START_MINUTE.min} and ${START_MINUTE.max}`)
  // An estimate may be fractional (0 < d ≤ max); the client and MCP offer whole minutes.
  if (durationMinutes != null && !(durationMinutes > 0 && inRange(durationMinutes, { min: 0, max: ESTIMATE_MINUTES.max })))
    return invalid(`durationMinutes must be between ${ESTIMATE_MINUTES.min} and ${ESTIMATE_MINUTES.max}`)
  return Result.succeed(undefined)
}

const checkTitle = (title: string | undefined, what: string) =>
  title !== undefined && title.trim() === "" ? invalid(`${what} title must not be empty`) : Result.succeed(undefined)

const checkRange = (start: number, end: number, now: number) => {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return Result.fail(new InvalidTime({ message: "Times must be numbers (epoch ms)" }))
  if (end <= start) return Result.fail(new InvalidTime({ message: "End must be after start" }))
  if (end > now) return Result.fail(new InvalidTime({ message: "End must not be in the future" }))
  return Result.succeed(undefined)
}

function normalizeRule(rule: RecurrenceRule): Result.Result<Types.DeepMutable<RecurrenceRule>, InvalidCommand> {
  const interval = Math.floor(rule.interval)
  if (!Number.isFinite(interval) || interval < 1) return invalid("interval must be at least 1")
  if (rule.weekdays?.some((w) => !Number.isInteger(w) || !inRange(w, WEEKDAY)))
    return invalid("weekdays must be integers 0 (Monday) … 6 (Sunday)")
  if (rule.until && rule.until < rule.start) return invalid("until must not be before start")
  const { weekdays, ...rest } = rule
  return Result.succeed({
    ...rest,
    interval,
    ...(rule.freq === "weekly" && weekdays?.length ? { weekdays: [...new Set(weekdays)].sort() } : {}),
    until: rule.until ?? null,
  })
}

// ---------------------------------------------------------------------------
// Timer & deletion helpers

/** Stop the running timer (if any), logging an entry when it ran long enough. Returns the entry id. */
function stopAndLog(d: Draft, ctx: Ctx): string | undefined {
  const timer = d.timer
  if (!timer) return undefined
  d.timer = null
  const end = ctx.now
  if (end - timer.start < MIN_TIMER_ENTRY_MS) return undefined
  const task = d.tasks.find((t) => t.id === timer.taskId)
  // Time logged by hand while the timer ran wins: the timer only fills the gaps around it.
  let last: string | undefined
  for (const [start, stop] of freeSegments(d.entries, timer.start, end)) {
    if (stop - start < MIN_TIMER_ENTRY_MS) continue
    const entry: Entry = {
      id: ctx.newId(),
      taskId: task ? task.id : null,
      questId: task?.questId ?? null,
      title: task?.title ?? "Timer",
      start,
      end: stop,
    }
    d.entries.push(entry)
    last = entry.id
  }
  return last
}

const checkFree = (d: Draft, start: number, end: number, except?: string) => {
  const hit = findOverlap(d.entries, start, end, except)
  return hit ? Result.fail(new InvalidTime({ message: overlapMessage(hit) })) : Result.succeed(undefined)
}

/** Remove tasks, detaching their entries (keeping the title) and stopping a timer on them. */
function removeTasks(d: Draft, ctx: Ctx, ids: ReadonlySet<string>) {
  if (ids.size === 0) return
  if (d.timer && ids.has(d.timer.taskId)) stopAndLog(d, ctx)
  const byId = new Map(d.tasks.map((t) => [t.id, t]))
  for (const e of d.entries) {
    if (e.taskId && ids.has(e.taskId)) {
      e.title = byId.get(e.taskId)?.title ?? e.title
      e.taskId = null
    }
  }
  d.tasks = d.tasks.filter((t) => !ids.has(t.id))
}

/** Remove a series; undone copies go, done copies stay but are unlinked. */
function removeSeries(d: Draft, ctx: Ctx, seriesId: string, keep?: string) {
  const undone = d.tasks.filter((t) => t.seriesId === seriesId && !t.done && t.id !== keep).map((t) => t.id)
  removeTasks(d, ctx, new Set(undone))
  for (const t of d.tasks) if (t.seriesId === seriesId) t.seriesId = null
  d.series = d.series.filter((s) => s.id !== seriesId)
}

/**
 * A recurring copy left its day: remember the day so it isn't re-materialized. Only that
 * occurrence is skipped; the series rule (start, until) never changes. A day the rule doesn't
 * land on (a copy moved there earlier) has nothing to skip.
 */
function skipDay(d: Draft, task: DTask, newDay: string | null) {
  if (!task.seriesId || !task.day || task.day === newDay) return
  const s = d.series.find((x) => x.id === task.seriesId)
  if (s && matches(s.rule, task.day) && !s.skipped.includes(task.day)) s.skipped.push(task.day)
}

// ---------------------------------------------------------------------------
// Recurrence materialization

/** Default materialization window around `today`. */
export const defaultWindow = (today: string): [string, string] => [
  addDays(today, -WINDOW_PAST_DAYS),
  addDays(today, WINDOW_FUTURE_DAYS),
]

/**
 * Create concrete task copies for every series occurrence in [from, to] that is
 * neither skipped nor already present. Returns the number of tasks created.
 */
export function materialize(d: Draft, from: string, to: string, ctx: Ctx): number {
  let created = 0
  // Past occurrences are never created: a missed one is simply skipped (see rollover).
  if (from < ctx.today) from = ctx.today
  if (to < from) return 0
  for (const s of d.series) {
    const existing = new Set(d.tasks.filter((t) => t.seriesId === s.id && t.day).map((t) => t.day))
    for (const day of occurrencesBetween(s.rule, from, to)) {
      if (existing.has(day) || s.skipped.includes(day)) continue
      const list = listOf(d, day)
      d.tasks.push({
        id: ctx.newId(),
        title: s.title,
        notes: s.notes,
        questId: s.questId,
        day,
        startMinute: s.startMinute ?? null,
        durationMinutes: s.durationMinutes ?? null,
        done: false,
        doneAt: null,
        order: list.length ? list[list.length - 1].order + 1 : 1,
        createdAt: ctx.now,
        seriesId: s.id,
      })
      created++
    }
  }
  return created
}

// ---------------------------------------------------------------------------
// Rollover

/**
 * Unfinished work is never left behind on a past day. Every undone task with
 * `day < today` moves to the top of today's list, keeping its relative order
 * (older days first). Recurring copies don't carry over: a missed occurrence is
 * recorded in `series.skipped` and the copy is deleted. Returns how many tasks
 * changed; the Planner commits that without adding an undo step.
 */
export function rollover(d: Draft, ctx: Ctx): number {
  const stale = d.tasks
    .filter((t) => !t.done && t.day !== null && t.day < ctx.today)
    .sort((a, b) => a.day!.localeCompare(b.day!) || a.order - b.order)
  if (stale.length === 0) return 0
  const missed = stale.filter((t) => t.seriesId !== null)
  for (const t of missed) skipDay(d, t, null)
  removeTasks(d, ctx, new Set(missed.map((t) => t.id)))
  const carried = stale.filter((t) => t.seriesId === null)
  const today = listOf(d, ctx.today)
  const top = today.length ? today[0].order : carried.length + 1
  carried.forEach((t, i) => {
    t.day = ctx.today
    t.order = top - carried.length + i
  })
  return stale.length
}

// ---------------------------------------------------------------------------
// The reducer

type Cmd<T extends Command["_tag"]> = Extract<Command, { _tag: T }>
type CreatedId = string | undefined

/**
 * Apply `cmd` to `d` in place. Succeeds with the id of anything it created
 * (task, quest, entry, series). `Undo` is handled by the Planner, not here.
 */
export function applyCommand(d: Draft, cmd: Command, ctx: Ctx): Result.Result<CreatedId, DomainError> {
  switch (cmd._tag) {
    case "AddTask":
      return addTask(d, cmd, ctx)
    case "UpdateTask":
      return updateTask(d, cmd, ctx)
    case "SetTaskDone":
      return Result.gen(function* () {
        const t = yield* findTask(d, cmd.id)
        if (cmd.done && d.timer?.taskId === t.id) stopAndLog(d, ctx)
        if (t.done !== cmd.done) {
          t.done = cmd.done
          t.doneAt = cmd.done ? ctx.now : null
        }
        return undefined
      })
    case "MoveTask":
      return Result.gen(function* () {
        const t = yield* findTask(d, cmd.id)
        const order = yield* placeOrder(d, cmd.day, { beforeId: cmd.beforeId, position: "bottom", excludeId: t.id })
        skipDay(d, t, cmd.day)
        t.day = cmd.day
        t.order = order
        if (cmd.day === null) t.startMinute = null
        return undefined
      })
    case "DeleteTask":
      return deleteTask(d, cmd, ctx)
    case "SetRecurrence":
      return setRecurrence(d, cmd, ctx)
    case "AddQuest":
      return Result.gen(function* () {
        yield* checkTitle(cmd.title, "Quest")
        const q: Quest = {
          id: ctx.newId(),
          title: cmd.title.trim(),
          description: cmd.description ?? "",
          color: cmd.color ?? nextQuestColor(d),
          icon: cmd.icon ?? "◆",
          status: "active",
          order: d.quests.reduce((m, x) => Math.max(m, x.order), 0) + 1,
          createdAt: ctx.now,
          completedAt: null,
        }
        d.quests.push(q)
        return q.id
      })
    case "UpdateQuest":
      return Result.gen(function* () {
        const q = yield* findQuest(d, cmd.id)
        yield* checkTitle(cmd.title, "Quest")
        if (cmd.title !== undefined) q.title = cmd.title.trim()
        if (cmd.description !== undefined) q.description = cmd.description
        if (cmd.color !== undefined) q.color = cmd.color
        if (cmd.icon !== undefined) q.icon = cmd.icon
        if (cmd.weeklyGoalHours !== undefined) {
          const g = cmd.weeklyGoalHours
          if (g !== null && !inRange(g, WEEK_HOURS)) return yield* invalid(`weeklyGoalHours must be between ${WEEK_HOURS.min} and ${WEEK_HOURS.max}, or null`)
          if (g === null || g === 0) delete q.weeklyGoalHours
          else q.weeklyGoalHours = g
        }
        if (cmd.status !== undefined && cmd.status !== q.status) {
          q.status = cmd.status
          q.completedAt = cmd.status === "completed" ? ctx.now : null
        }
        if (cmd.weeklyGoalHours !== undefined || cmd.status !== undefined) refreshThisWeek(d, ctx)
        return undefined
      })
    case "ReorderQuests":
      return Result.gen(function* () {
        for (const id of cmd.ids) yield* findQuest(d, id)
        const rank = new Map(cmd.ids.map((id, i) => [id, i]))
        const sorted = [...d.quests].sort(
          (a, b) => (rank.get(a.id) ?? cmd.ids.length + a.order) - (rank.get(b.id) ?? cmd.ids.length + b.order),
        )
        sorted.forEach((q, i) => (q.order = i + 1))
        return undefined
      })
    case "DeleteQuest":
      return Result.gen(function* () {
        yield* findQuest(d, cmd.id)
        const moveTo = cmd.moveTo ?? null
        if (moveTo === cmd.id) return yield* invalid("moveTo must be a different quest")
        yield* checkQuestRef(d, moveTo)
        for (const t of d.tasks) if (t.questId === cmd.id) t.questId = moveTo
        for (const e of d.entries) if (e.questId === cmd.id) e.questId = moveTo
        for (const s of d.series) if (s.questId === cmd.id) s.questId = moveTo
        // Saved weekly reviews lean into the heir instead (once, still at most MAX_FOCUS_AIMS).
        for (const r of Object.values(d.reviews ?? {}))
          if (r.focusAimIds.includes(cmd.id))
            r.focusAimIds = [...new Set(r.focusAimIds.flatMap((id) => (id === cmd.id ? (moveTo ? [moveTo] : []) : [id])))].slice(0, MAX_FOCUS_AIMS)
        d.quests = d.quests.filter((q) => q.id !== cmd.id)
        return undefined
      })
    case "StartTimer":
      return Result.gen(function* () {
        const t = yield* findTask(d, cmd.taskId)
        if (d.timer?.taskId === t.id) return undefined
        stopAndLog(d, ctx)
        const from = timerStart(d.entries, t.id, ctx.now)
        if (from.continues) d.entries = d.entries.filter((e) => e.id !== from.continues)
        d.timer = { taskId: t.id, start: from.start }
        return undefined
      })
    case "SetTimerStart":
      return setTimerStart(d, cmd, ctx)
    case "StopTimer":
      return d.timer ? Result.succeed(stopAndLog(d, ctx)) : Result.fail(NoTimerRunning.make())
    case "LogTime":
      return Result.gen(function* () {
        yield* checkRange(cmd.start, cmd.end, ctx.now)
        yield* checkFree(d, cmd.start, cmd.end)
        const task = cmd.taskId ? yield* findTask(d, cmd.taskId) : undefined
        const questId = cmd.questId !== undefined ? yield* checkQuestRef(d, cmd.questId) : task?.questId
        const entry: Entry = {
          id: ctx.newId(),
          taskId: task?.id ?? null,
          questId: questId ?? null,
          title: cmd.title?.trim() || task?.title || "Time block",
          start: cmd.start,
          end: cmd.end,
        }
        d.entries.push(entry)
        return entry.id
      })
    case "UpdateEntry":
      return Result.gen(function* () {
        const e = yield* findEntry(d, cmd.id)
        const start = cmd.start ?? e.start
        const end = cmd.end ?? e.end
        if (cmd.start !== undefined || cmd.end !== undefined) {
          yield* checkRange(start, end, ctx.now)
          yield* checkFree(d, start, end, e.id)
        }
        if (cmd.taskId !== undefined) {
          const task = cmd.taskId ? yield* findTask(d, cmd.taskId) : null
          e.taskId = task?.id ?? null
          if (task) e.title = task.title
          if (task && cmd.questId === undefined) e.questId = task.questId
        }
        if (cmd.questId !== undefined) e.questId = (yield* checkQuestRef(d, cmd.questId)) ?? null
        if (cmd.title !== undefined) e.title = cmd.title
        e.start = start
        e.end = end
        return undefined
      })
    case "DeleteEntry":
      return Result.gen(function* () {
        yield* findEntry(d, cmd.id)
        d.entries = d.entries.filter((e) => e.id !== cmd.id)
        return undefined
      })
    case "ImportEntries":
      return Result.gen(function* () {
        const source = cmd.source.trim()
        if (!source) return yield* invalid("source is required")
        const plan = planImport(d, source, cmd.quests, cmd.entries, ctx.now)
        const norm = (t: string) => t.trim().toLowerCase()
        let order = d.quests.reduce((m, x) => Math.max(m, x.order), 0)
        for (const q of plan.newQuests)
          d.quests.push({
            id: ctx.newId(),
            title: q.title.trim(),
            description: "",
            color: q.color && /^#[0-9a-f]{6}$/i.test(q.color) ? q.color : nextQuestColor(d),
            icon: "◆",
            status: "active",
            order: ++order,
            createdAt: ctx.now,
            completedAt: null,
          })
        const byTitle = new Map(d.quests.map((q) => [norm(q.title), q.id]))
        for (const e of plan.add)
          d.entries.push({
            id: ctx.newId(),
            taskId: null,
            questId: e.quest ? (byTitle.get(norm(e.quest)) ?? null) : null,
            title: e.title.trim() || "Time block",
            start: e.start,
            end: e.end,
            source,
            externalId: e.externalId,
          })
        if (!plan.add.length && !plan.newQuests.length) return yield* invalid("Nothing new to import")
        return undefined
      })
    case "SetReflection":
      if (cmd.text.trim() === "") delete d.reflections[cmd.day]
      else d.reflections[cmd.day] = cmd.text
      return Result.succeed(undefined)
    case "SetWeekReview":
      return setWeekReview(d, cmd, ctx)
    case "UpdateSettings":
      return Result.gen(function* () {
        const p = cmd.patch
        if (p.weeklyTargetHours !== undefined && !inRange(p.weeklyTargetHours, WEEK_HOURS))
          return yield* invalid(`weeklyTargetHours must be between ${WEEK_HOURS.min} and ${WEEK_HOURS.max}`)
        if (p.dayStartHour !== undefined && !(Number.isInteger(p.dayStartHour) && inRange(p.dayStartHour, DAY_START_HOUR)))
          return yield* invalid(`dayStartHour must be an integer ${DAY_START_HOUR.min}–${DAY_START_HOUR.max}`)
        for (const [k, v] of Object.entries(p)) if (v !== undefined) (d.settings as Record<string, unknown>)[k] = v
        if (p.weeklyTargetHours !== undefined) refreshThisWeek(d, ctx)
        return undefined
      })
    case "Undo":
      return invalid("Undo is handled by the Planner")
  }
}

/**
 * Move the running timer's start. It may reach back over free time only: the span it newly
 * claims, [start, old start), must not overlap a logged block. Moving it later just gives time
 * back. Midnight is no boundary; stopping logs the free parts as usual.
 */
function setTimerStart(d: Draft, cmd: Cmd<"SetTimerStart">, ctx: Ctx) {
  return Result.gen(function* () {
    const timer = d.timer
    if (!timer) return yield* Result.fail(NoTimerRunning.make())
    const start = cmd.start
    if (!Number.isFinite(start)) return yield* Result.fail(new InvalidTime({ message: "start must be a number (epoch ms)" }))
    if (start > ctx.now) return yield* Result.fail(new InvalidTime({ message: "The timer can't start in the future" }))
    if (start < timer.start) {
      const hit = findOverlap(d.entries, start, timer.start)
      if (hit) {
        // The earliest start that claims only free time: the end of the last block before the timer.
        const free = d.entries.reduce((m, e) => (e.start < timer.start && e.end > m ? e.end : m), -Infinity)
        const where = free < timer.start ? `Free time begins at ${timeOfDay(free)}, the earliest the timer can start.` : "The timer can't start any earlier."
        return yield* Result.fail(
          new InvalidTime({ message: `That overlaps “${hit.title}” (${timeOfDay(hit.start)}–${timeOfDay(hit.end)}). ${where}` }),
        )
      }
    }
    timer.start = start
    return undefined
  })
}

function setWeekReview(d: Draft, cmd: Cmd<"SetWeekReview">, ctx: Ctx) {
  return Result.gen(function* () {
    const week = startOfWeek(cmd.weekStart)
    // An id already saved for this week whose aim is gone (older data) is dropped, not an error.
    const next = mergeWeekReview(d.reviews?.[week], cmd)
    const saved = new Set(d.reviews?.[week]?.focusAimIds ?? [])
    const known = new Set(d.quests.map((q) => q.id))
    const ids = [...new Set(next.focusAimIds)].filter((id) => known.has(id) || !saved.has(id))
    if (ids.length > MAX_FOCUS_AIMS) return yield* invalid(`Pick at most ${MAX_FOCUS_AIMS} aims for next week`)
    for (const id of ids) yield* findQuest(d, id)
    if (next.text.trim() === "" && ids.length === 0) {
      if (d.reviews) delete d.reviews[week]
      return undefined
    }
    d.reviews ??= {}
    // This week's review always carries the live target and goals; a past week keeps the ones it saved first.
    const old = week === startOfWeek(ctx.today) ? undefined : d.reviews[week]
    d.reviews[week] = {
      text: next.text,
      focusAimIds: ids,
      updatedAt: ctx.now,
      target: old?.target ?? d.settings.weeklyTargetHours,
      goals: old?.goals ?? liveGoals(d.quests),
    }
    return undefined
  })
}

/** Keep this week's saved review in step when the target or an aim's goal changes mid-week. */
function refreshThisWeek(d: Draft, ctx: Ctx) {
  const r = d.reviews?.[startOfWeek(ctx.today)]
  if (!r) return
  r.target = d.settings.weeklyTargetHours
  r.goals = liveGoals(d.quests)
}

function addTask(d: Draft, cmd: Cmd<"AddTask">, ctx: Ctx) {
  return Result.gen(function* () {
    yield* checkTitle(cmd.title, "Task")
    yield* checkMinutes(cmd.startMinute, cmd.durationMinutes)
    const questId = yield* checkQuestRef(d, cmd.questId)
    // With only a beforeId, land in that task's list.
    let day = cmd.day ?? null
    if (cmd.day === undefined && cmd.beforeId) day = (yield* findTask(d, cmd.beforeId)).day
    const order = yield* placeOrder(d, day, { beforeId: cmd.beforeId, position: d.settings.newTaskPosition })
    const task: Task = {
      id: ctx.newId(),
      title: cmd.title.trim(),
      notes: cmd.notes ?? "",
      questId: questId ?? null,
      day,
      startMinute: day ? (cmd.startMinute ?? null) : null,
      durationMinutes: cmd.durationMinutes ?? null,
      done: false,
      doneAt: null,
      order,
      createdAt: ctx.now,
      seriesId: null,
    }
    d.tasks.push(task)
    return task.id
  })
}

function updateTask(d: Draft, cmd: Cmd<"UpdateTask">, ctx: Ctx) {
  return Result.gen(function* () {
    const t = yield* findTask(d, cmd.id)
    yield* checkTitle(cmd.title, "Task")
    yield* checkMinutes(cmd.startMinute, cmd.durationMinutes)
    const questId = yield* checkQuestRef(d, cmd.questId)
    if (cmd.title !== undefined) t.title = cmd.title.trim()
    if (cmd.notes !== undefined) t.notes = cmd.notes
    if (cmd.questId !== undefined) t.questId = questId ?? null
    if (cmd.startMinute !== undefined) t.startMinute = cmd.startMinute
    if (cmd.durationMinutes !== undefined) t.durationMinutes = cmd.durationMinutes
    if (cmd.day !== undefined && cmd.day !== t.day) {
      const order = yield* placeOrder(d, cmd.day, { position: "bottom", excludeId: t.id })
      skipDay(d, t, cmd.day)
      t.day = cmd.day
      t.order = order
    }
    if (t.day === null) t.startMinute = null

    const series = cmd.applyToSeries && t.seriesId ? d.series.find((s) => s.id === t.seriesId) : undefined
    if (series) {
      const patch = (x: DTask | DSeries) => {
        if (cmd.title !== undefined) x.title = t.title
        if (cmd.notes !== undefined) x.notes = t.notes
        if (cmd.questId !== undefined) x.questId = t.questId
        if (cmd.startMinute !== undefined) x.startMinute = t.startMinute
        if (cmd.durationMinutes !== undefined) x.durationMinutes = t.durationMinutes
      }
      patch(series)
      // Undone copies from the edited occurrence onwards (never the past).
      const from = t.day && t.day > ctx.today ? t.day : ctx.today
      for (const c of d.tasks) {
        if (c.seriesId === series.id && c.id !== t.id && !c.done && c.day && c.day >= from) patch(c)
      }
    }
    return undefined
  })
}

function deleteTask(d: Draft, cmd: Cmd<"DeleteTask">, ctx: Ctx) {
  return Result.gen(function* () {
    const t = yield* findTask(d, cmd.id)
    const series = t.seriesId ? d.series.find((s) => s.id === t.seriesId) : undefined
    const scope = series && t.day ? (cmd.scope ?? "this") : "this"

    if (!series || scope === "this") {
      if (series && t.day && !series.skipped.includes(t.day)) series.skipped.push(t.day)
      removeTasks(d, ctx, new Set([t.id]))
      return undefined
    }
    if (scope === "all") {
      removeTasks(d, ctx, new Set([t.id]))
      removeSeries(d, ctx, series.id)
      return undefined
    }
    // scope === "future": end the series the day before, drop undone copies from this day on.
    const from = t.day!
    const until = addDays(from, -1)
    const doomed = d.tasks.filter((c) => c.seriesId === series.id && !c.done && c.day && c.day >= from).map((c) => c.id)
    removeTasks(d, ctx, new Set([t.id, ...doomed]))
    if (until < series.rule.start) removeSeries(d, ctx, series.id)
    else series.rule.until = until
    return undefined
  })
}

function setRecurrence(d: Draft, cmd: Cmd<"SetRecurrence">, ctx: Ctx) {
  return Result.gen(function* () {
    const t = yield* findTask(d, cmd.taskId)
    const existing = t.seriesId ? d.series.find((s) => s.id === t.seriesId) : undefined

    if (cmd.rule === null) {
      if (!existing) return undefined
      // Stop repeating: keep this task and the past, drop undone copies from today on.
      const doomed = d.tasks
        .filter((c) => c.seriesId === existing.id && c.id !== t.id && !c.done && c.day && c.day >= ctx.today)
        .map((c) => c.id)
      removeTasks(d, ctx, new Set(doomed))
      for (const c of d.tasks) if (c.seriesId === existing.id) c.seriesId = null
      d.series = d.series.filter((s) => s.id !== existing.id)
      return undefined
    }

    // An existing series keeps its start: re-anchoring it on the edited copy's day used to
    // drop every copy before that day (and with an end date on it, the whole series).
    const start = seriesStart({ explicit: cmd.rule.start, taskDay: t.day, current: existing?.rule.start, today: ctx.today })
    const rule = yield* normalizeRule({ ...cmd.rule, start })
    if (t.day === null) {
      const day = start < ctx.today ? ctx.today : start
      t.order = yield* placeOrder(d, day, { position: "bottom", excludeId: t.id })
      t.day = day
    }

    if (existing) {
      // A new rule re-plans the future: undone copies from today on are re-created from it,
      // and days skipped under the old rule (deleted or moved-away copies) no longer apply.
      existing.rule = rule
      existing.skipped = existing.skipped.filter((day) => day < ctx.today)
      const doomed = d.tasks
        .filter((c) => c.seriesId === existing.id && c.id !== t.id && !c.done && c.day && c.day >= ctx.today)
        .map((c) => c.id)
      removeTasks(d, ctx, new Set(doomed))
      return existing.id
    }

    const series: DSeries = {
      id: ctx.newId(),
      title: t.title,
      notes: t.notes,
      questId: t.questId,
      rule,
      startMinute: t.startMinute,
      durationMinutes: t.durationMinutes,
      skipped: [],
    }
    d.series.push(series)
    t.seriesId = series.id
    return series.id
  })
}
