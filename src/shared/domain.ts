import { Schema } from "effect"
import { isDay } from "./dates.ts"

/**
 * Waymark domain. One user, one workspace.
 *
 * - Quest: a long-term goal. Time logged on a quest's tasks counts as "quest hours".
 * - Task: a todo. `day` (YYYY-MM-DD) schedules it; null means unscheduled (the backlog).
 * - Series: a recurring task template. Concrete Task copies are materialized per day.
 * - Entry: a logged block of time, optionally tied to a task and/or quest.
 * - Timer: the single running stopwatch, tied to a task.
 */

export const Day = Schema.String.pipe(Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))).annotate({
  description: "A local calendar date, YYYY-MM-DD",
})
export type Day = typeof Day.Type

/**
 * A day arriving as input (commands, HTTP queries, MCP): it must be a real calendar day.
 * Stored workspaces keep decoding with the looser `Day`, so a file that already holds an
 * impossible date still loads.
 */
export const DayInput = Schema.String.pipe(
  Schema.check(Schema.makeFilter((s: string) => isDay(s) || `"${s}" is not a calendar day (YYYY-MM-DD)`)),
).annotate({ description: "A local calendar date, YYYY-MM-DD" })

export const Id = Schema.String.annotate({ description: "Opaque id" })

export const QuestStatus = Schema.Literals(["active", "completed"])

export const Quest = Schema.Struct({
  id: Id,
  title: Schema.String,
  description: Schema.String,
  color: Schema.String.annotate({ description: "Hex color like #d9643a" }),
  icon: Schema.String.annotate({ description: "A single glyph or emoji" }),
  status: QuestStatus,
  order: Schema.Number,
  createdAt: Schema.Number,
  completedAt: Schema.NullOr(Schema.Number),
  /** Optional hours per week to spend on this aim. A guide, not a score. Optional: added after v1. */
  weeklyGoalHours: Schema.optional(Schema.NullOr(Schema.Number)),
})
export interface Quest extends Schema.Schema.Type<typeof Quest> {}

export const Task = Schema.Struct({
  id: Id,
  title: Schema.String,
  notes: Schema.String.annotate({ description: "Free-form markdown notes" }),
  questId: Schema.NullOr(Id),
  day: Schema.NullOr(Day),
  /** Optional planned start time on `day`, minutes after midnight. Shows the task on the calendar grid. */
  startMinute: Schema.NullOr(Schema.Number),
  /** The estimate: how long the task should take, in minutes. Shown on the task and as timer progress. */
  durationMinutes: Schema.NullOr(Schema.Number),
  done: Schema.Boolean,
  doneAt: Schema.NullOr(Schema.Number),
  order: Schema.Number,
  createdAt: Schema.Number,
  seriesId: Schema.NullOr(Id),
})
export interface Task extends Schema.Schema.Type<typeof Task> {}

export const Freq = Schema.Literals(["daily", "weekly", "monthly", "yearly"])

export const RecurrenceRule = Schema.Struct({
  freq: Freq,
  interval: Schema.Number.annotate({ description: "Repeat every N units, >= 1" }),
  weekdays: Schema.optional(
    Schema.Array(Schema.Number).annotate({ description: "Weekly only. 0 = Monday … 6 = Sunday" }),
  ),
  start: Day,
  until: Schema.optional(Schema.NullOr(Day)),
})
export interface RecurrenceRule extends Schema.Schema.Type<typeof RecurrenceRule> {}

export const Series = Schema.Struct({
  id: Id,
  title: Schema.String,
  notes: Schema.String,
  questId: Schema.NullOr(Id),
  rule: RecurrenceRule,
  /** Planned time copied onto each materialized occurrence (optional, added after v1 contract). */
  startMinute: Schema.optional(Schema.NullOr(Schema.Number)),
  durationMinutes: Schema.optional(Schema.NullOr(Schema.Number)),
  /** Days whose occurrence was deleted and must not be re-created. */
  skipped: Schema.Array(Day),
})
export interface Series extends Schema.Schema.Type<typeof Series> {}

export const Entry = Schema.Struct({
  id: Id,
  taskId: Schema.NullOr(Id),
  questId: Schema.NullOr(Id),
  /** Label used when the entry has no task (or its task was deleted). */
  title: Schema.String,
  start: Schema.Number.annotate({ description: "Epoch milliseconds" }),
  end: Schema.Number.annotate({ description: "Epoch milliseconds" }),
  /** Where an imported entry came from (e.g. "solidtime") and its id there. Optional; added after v1. */
  source: Schema.optional(Schema.String),
  externalId: Schema.optional(Schema.String),
})
export interface Entry extends Schema.Schema.Type<typeof Entry> {}

export const Timer = Schema.Struct({ taskId: Id, start: Schema.Number })
export interface Timer extends Schema.Schema.Type<typeof Timer> {}

export const Settings = Schema.Struct({
  theme: Schema.Literals(["system", "light", "dark"]),
  weeklyTargetHours: Schema.Number,
  hideOther: Schema.Boolean.annotate({ description: "Hide tasks without a quest" }),
  clock24: Schema.Boolean,
  newTaskPosition: Schema.Literals(["top", "bottom"]),
  dayStartHour: Schema.Number.annotate({ description: "First hour shown on the calendar grid" }),
})
export interface Settings extends Schema.Schema.Type<typeof Settings> {}

/** A saved weekly review. Stats are computed live from entries; only what Simon writes or picks is stored. */
export const WeekReview = Schema.Struct({
  text: Schema.String.annotate({ description: "How the week went, free text" }),
  focusAimIds: Schema.Array(Id).annotate({ description: "Up to 3 quest ids to lean into next week" }),
  updatedAt: Schema.Number.annotate({ description: "Epoch ms of the last save" }),
  /** Weekly target (hours) in force when the review was first saved, so a past week keeps its own bar. */
  target: Schema.optional(Schema.Number),
  /** Per-aim weekly goals (quest id → hours) in force for that week, kept like `target`. */
  goals: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
})
export interface WeekReview extends Schema.Schema.Type<typeof WeekReview> {}

export const Workspace = Schema.Struct({
  version: Schema.Literal(1),
  /** Monotonic counter, bumped on every change. Clients use it to drop stale snapshots. */
  revision: Schema.Number,
  quests: Schema.Array(Quest),
  tasks: Schema.Array(Task),
  series: Schema.Array(Series),
  entries: Schema.Array(Entry),
  timer: Schema.NullOr(Timer),
  reflections: Schema.Record(Schema.String, Schema.String),
  /** Weekly reviews keyed by the week's Monday (YYYY-MM-DD). Optional: added after v1. */
  reviews: Schema.optional(Schema.Record(Schema.String, WeekReview)),
  settings: Settings,
})
export interface Workspace extends Schema.Schema.Type<typeof Workspace> {}
