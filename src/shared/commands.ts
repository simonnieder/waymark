import { Schema } from "effect"
import { DayInput as Day, Id, RecurrenceRule, Settings } from "./domain.ts"

/**
 * Every change to the workspace is a Command. The HTTP API (POST /api/commands)
 * and the MCP server both decode into this union and hand it to the same
 * Planner service, so the UI and an agent can do exactly the same things.
 */

const opt = Schema.optional
const nullable = <S extends Schema.Top>(s: S) => Schema.optional(Schema.NullOr(s))

export const AddTask = Schema.TaggedStruct("AddTask", {
  title: Schema.String,
  notes: opt(Schema.String),
  questId: nullable(Id),
  day: nullable(Day),
  startMinute: nullable(Schema.Number),
  durationMinutes: nullable(Schema.Number),
  /** Place before this task in the day's list; omitted = end (or top, per settings). */
  beforeId: nullable(Id),
}).annotate({ description: "Create a task. Omit day for the unscheduled backlog." })

export const UpdateTask = Schema.TaggedStruct("UpdateTask", {
  id: Id,
  title: opt(Schema.String),
  notes: opt(Schema.String),
  questId: nullable(Id),
  day: nullable(Day),
  startMinute: nullable(Schema.Number),
  durationMinutes: nullable(Schema.Number),
  /** For recurring copies: also apply title/notes/quest to the series template. */
  applyToSeries: opt(Schema.Boolean),
}).annotate({ description: "Edit task fields. Only provided keys change; pass null to clear." })

export const SetTaskDone = Schema.TaggedStruct("SetTaskDone", { id: Id, done: Schema.Boolean })

export const MoveTask = Schema.TaggedStruct("MoveTask", {
  id: Id,
  day: Schema.NullOr(Day),
  beforeId: nullable(Id),
}).annotate({ description: "Reschedule and/or reorder. day null = backlog. beforeId omitted = end of list." })

export const DeleteTask = Schema.TaggedStruct("DeleteTask", {
  id: Id,
  scope: opt(Schema.Literals(["this", "future", "all"])).annotate({
    description: "Recurring tasks only: this occurrence (default), this and future, or the whole series",
  }),
})

/** Same as RecurrenceRule, but `start` may be omitted: a new series starts on the task's day (else today); an existing series keeps its start. */
export const RecurrenceRuleInput = Schema.Struct({
  ...RecurrenceRule.fields,
  start: Schema.optional(Day),
  until: Schema.optional(Schema.NullOr(Day)),
})

export const SetRecurrence = Schema.TaggedStruct("SetRecurrence", {
  taskId: Id,
  rule: Schema.NullOr(RecurrenceRuleInput),
}).annotate({ description: "Make a task repeat (creates a series) or stop it repeating (rule null)." })

export const AddQuest = Schema.TaggedStruct("AddQuest", {
  title: Schema.String,
  description: opt(Schema.String),
  color: opt(Schema.String),
  icon: opt(Schema.String),
})

export const UpdateQuest = Schema.TaggedStruct("UpdateQuest", {
  id: Id,
  title: opt(Schema.String),
  description: opt(Schema.String),
  color: opt(Schema.String),
  icon: opt(Schema.String),
  status: opt(Schema.Literals(["active", "completed"])),
  weeklyGoalHours: opt(Schema.NullOr(Schema.Number)),
})

export const ReorderQuests = Schema.TaggedStruct("ReorderQuests", { ids: Schema.Array(Id) })

export const DeleteQuest = Schema.TaggedStruct("DeleteQuest", {
  id: Id,
  moveTo: nullable(Id).annotate({ description: "Quest that inherits tasks and hours; null leaves them unassigned" }),
})

export const StartTimer = Schema.TaggedStruct("StartTimer", { taskId: Id }).annotate({
  description: "Start the stopwatch on a task. Stops (and logs) any running timer first.",
})
export const SetTimerStart = Schema.TaggedStruct("SetTimerStart", {
  start: Schema.Number.annotate({ description: "Epoch ms" }),
}).annotate({
  description:
    "Change when the running timer started (\"I started 20 minutes ago\"). Not in the future, and not over logged time: the timer can reach back only to the end of the last block before it.",
})
export const StopTimer = Schema.TaggedStruct("StopTimer", {}).annotate({
  description: "Stop the running timer and log the elapsed time as an entry.",
})

export const LogTime = Schema.TaggedStruct("LogTime", {
  taskId: nullable(Id),
  questId: nullable(Id).annotate({ description: "Defaults to the task's quest" }),
  title: opt(Schema.String),
  start: Schema.Number,
  end: Schema.Number,
}).annotate({ description: "Record a past block of work. Times are epoch ms; must not be in the future." })

export const UpdateEntry = Schema.TaggedStruct("UpdateEntry", {
  id: Id,
  taskId: nullable(Id),
  questId: nullable(Id),
  title: opt(Schema.String),
  start: opt(Schema.Number),
  end: opt(Schema.Number),
})

export const DeleteEntry = Schema.TaggedStruct("DeleteEntry", { id: Id })

export const ImportEntries = Schema.TaggedStruct("ImportEntries", {
  source: Schema.String.annotate({ description: "Where the entries come from, e.g. solidtime" }),
  quests: Schema.Array(Schema.Struct({ title: Schema.String, color: opt(Schema.String) })),
  entries: Schema.Array(
    Schema.Struct({
      externalId: Schema.String,
      quest: Schema.NullOr(Schema.String).annotate({ description: "Quest title (matched case-insensitively), or null" }),
      title: Schema.String,
      start: Schema.Number,
      end: Schema.Number,
    }),
  ),
}).annotate({
  description:
    "Bulk-import logged time as one undoable change. Creates missing quests by title, skips entries already imported (same source + externalId), and skips ones that are invalid or would overlap existing time.",
})

export const SetReflection = Schema.TaggedStruct("SetReflection", { day: Day, text: Schema.String }).annotate({
  description: "Save the end-of-day reflection for a day",
})

export const SetWeekReview = Schema.TaggedStruct("SetWeekReview", {
  weekStart: Day.annotate({ description: "Any day of the week; stored under that week's Monday" }),
  text: opt(Schema.String).annotate({ description: "Omitted: keep the saved text" }),
  focusAimIds: opt(Schema.Array(Id)).annotate({ description: "Up to 3 quest ids to lean into next week. Omitted: keep the saved ones" }),
}).annotate({
  description:
    "Save the weekly review (reflection and next week's focus aims). Given fields replace the saved ones, omitted fields keep them, merged on the server in one step. A review left with empty text and no aims is cleared.",
})

export const UpdateSettings = Schema.TaggedStruct("UpdateSettings", {
  patch: Schema.Struct({
    theme: opt(Settings.fields.theme),
    weeklyTargetHours: opt(Schema.Number),
    hideOther: opt(Schema.Boolean),
    clock24: opt(Schema.Boolean),
    newTaskPosition: opt(Settings.fields.newTaskPosition),
    dayStartHour: opt(Schema.Number),
  }),
})

export const Undo = Schema.TaggedStruct("Undo", {}).annotate({ description: "Revert the most recent change" })

export const Command = Schema.Union([
  AddTask,
  UpdateTask,
  SetTaskDone,
  MoveTask,
  DeleteTask,
  SetRecurrence,
  AddQuest,
  UpdateQuest,
  ReorderQuests,
  DeleteQuest,
  StartTimer,
  SetTimerStart,
  StopTimer,
  LogTime,
  UpdateEntry,
  DeleteEntry,
  ImportEntries,
  SetReflection,
  SetWeekReview,
  UpdateSettings,
  Undo,
])
export type Command = typeof Command.Type
/** A command as JSON on the wire, before decoding. MCP builds these, so the compiler checks every field. */
export declare namespace Command {
  type Encoded = typeof Command.Encoded
}

/** Body of POST /api/commands → { ok: true, revision, createdId? } | { ok: false, error } */
export type CommandResult =
  | { ok: true; revision: number; createdId?: string }
  | { ok: false; error: { _tag: string; message: string } }
