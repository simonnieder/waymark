import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { Cause, type Context, Effect, Exit, Schema } from "effect"
import { z } from "zod"
import { addDays, dayStart, formatDuration, minuteLabel, startOfWeek, timeOfDay, toDay, weekdayIndex } from "../shared/dates.ts"
import type { Entry, Quest, Task, Workspace } from "../shared/domain.ts"
import { quickAddCommand } from "../shared/quickAdd.ts"
import { describe as describeRule } from "../shared/recurrence.ts"
import { type DecodeError, type PlannerError, wireTag } from "./errors.ts"
import { Planner } from "./planner.ts"
import { Feedback } from "./feedback.ts"
import type { HoursSummary, WeekReview } from "./queries.ts"

/**
 * MCP tools over the Planner. Every mutating tool builds a Command object and
 * sends it through `executeUnknown`, so it is decoded exactly like a UI command.
 */

export const SERVER_INFO = { name: "waymark", version: "0.1.0" }

const INSTRUCTIONS = `Waymark is a goal-driven planner. Quests are long-term goals; tasks are todos scheduled on a day (or unscheduled in the backlog); time is logged as entries, either with the stopwatch timer or after the fact.
Start with get_overview. Days accept "today", "tomorrow", "yesterday", a weekday name (next occurrence, today included) or YYYY-MM-DD. Times accept "HH:MM" (24h) on the given day. Quest inputs accept the quest id or its title. Every change can be reverted with undo.`

/** Bad tool input that we catch before building a Command. */
class InputError extends Schema.TaggedError<InputError>()("Mcp.InputError", { message: Schema.String }) {}

type ToolError = PlannerError | DecodeError | InputError | Feedback.StorageError

/** What the MCP tools run against. */
export type Services = Planner.Service | Feedback.Service
type ToolOutput = { text: string; data?: Record<string, unknown> }

// ---------------------------------------------------------------------------
// Friendly input parsing

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]

export function parseDayInput(input: string, today: string): Effect.Effect<string, InputError> {
  const s = input.trim().toLowerCase()
  if (s === "today") return Effect.succeed(today)
  if (s === "tomorrow") return Effect.succeed(addDays(today, 1))
  if (s === "yesterday") return Effect.succeed(addDays(today, -1))
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Effect.succeed(s)
  const wd = WEEKDAYS.findIndex((w) => w.startsWith(s.slice(0, 3)) && w.startsWith(s))
  if (wd !== -1 && s.length >= 3) return Effect.succeed(addDays(today, (wd - weekdayIndex(today) + 7) % 7))
  return Effect.fail(new InputError({ message: `Unrecognized day "${input}" (use today, tomorrow, a weekday or YYYY-MM-DD)` }))
}

const optDay = (input: string | undefined, today: string) =>
  input === undefined ? Effect.succeed(today) : parseDayInput(input, today)

/** "HH:MM" → minutes after midnight. */
export function parseClock(input: string): Effect.Effect<number, InputError> {
  const m = /^(\d{1,2}):(\d{2})$/.exec(input.trim())
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59)
    return Effect.fail(new InputError({ message: `Unrecognized time "${input}" (use HH:MM, 24h)` }))
  return Effect.succeed(Number(m[1]) * 60 + Number(m[2]))
}

/** "HH:MM" on `day`, "now", or an ISO timestamp → epoch ms. */
function parseInstant(input: string, day: string, now: number): Effect.Effect<number, InputError> {
  const s = input.trim().toLowerCase()
  if (s === "now") return Effect.succeed(now)
  if (/^\d{1,2}:\d{2}$/.test(s)) return Effect.map(parseClock(s), (min) => dayStart(day) + min * 60_000)
  const t = Date.parse(input)
  return Number.isNaN(t)
    ? Effect.fail(new InputError({ message: `Unrecognized time "${input}" (use HH:MM, "now" or ISO 8601)` }))
    : Effect.succeed(t)
}

/** Quest id or (case-insensitive) title → id. Empty string or "none" → null. */
function resolveQuest(ws: Workspace, input: string | null | undefined): Effect.Effect<string | null | undefined, InputError> {
  if (input === undefined || input === null) return Effect.succeed(input)
  const s = input.trim()
  if (s === "" || s.toLowerCase() === "none") return Effect.succeed(null)
  const byId = ws.quests.find((q) => q.id === s)
  if (byId) return Effect.succeed(byId.id)
  const lower = s.toLowerCase()
  const matches = ws.quests.filter((q) => q.title.toLowerCase() === lower)
  const loose = matches.length ? matches : ws.quests.filter((q) => q.title.toLowerCase().includes(lower))
  if (loose.length === 1) return Effect.succeed(loose[0].id)
  return Effect.fail(
    new InputError({
      message: loose.length
        ? `Quest "${input}" is ambiguous: ${loose.map((q) => `${q.title} (${q.id})`).join(", ")}`
        : `No quest matches "${input}". Quests: ${ws.quests.map((q) => `${q.title} (${q.id})`).join(", ") || "none"}`,
    }),
  )
}

// ---------------------------------------------------------------------------
// Formatting

const hours = (ms: number) => formatDuration(ms)

function fmtTask(t: Task, ws: Workspace, withDay = false): string {
  const parts = [`${t.done ? "[x]" : "[ ]"} ${t.title}`]
  const quest = t.questId ? ws.quests.find((q) => q.id === t.questId) : undefined
  if (quest) parts.push(quest.title)
  if (withDay) parts.push(t.day ?? "backlog")
  if (t.startMinute !== null) {
    const end = t.durationMinutes ? `–${minuteLabel(t.startMinute + t.durationMinutes)}` : ""
    parts.push(`${minuteLabel(t.startMinute)}${end}`)
  } else if (t.durationMinutes) parts.push(`estimate ${hours(t.durationMinutes * 60000)}`)
  if (t.seriesId) {
    const s = ws.series.find((x) => x.id === t.seriesId)
    parts.push(`↻ ${describeRule(s?.rule)}`)
  }
  if (ws.timer?.taskId === t.id) parts.push("⏱ running")
  return `- ${parts.join(" · ")} (id ${t.id})`
}

const fmtTasks = (ts: ReadonlyArray<Task>, ws: Workspace, withDay = false) =>
  ts.length ? ts.map((t) => fmtTask(t, ws, withDay)).join("\n") : "(none)"

function fmtEntry(e: Entry, ws: Workspace): string {
  const quest = e.questId ? ws.quests.find((q) => q.id === e.questId)?.title : undefined
  return `- ${timeOfDay(e.start)}–${timeOfDay(e.end)} ${hours(e.end - e.start)} ${e.title}${quest ? ` · ${quest}` : ""} (id ${e.id})`
}

function fmtHours(h: HoursSummary, target?: number): string {
  const lines = [
    `Total ${hours(h.totalMs)} · quest ${hours(h.questMs)}${target !== undefined ? ` of ${target}h target` : ""} · other ${hours(h.otherMs)}`,
  ]
  for (const q of h.perQuest) lines.push(`  - ${q.title}: ${hours(q.ms)}`)
  return lines.join("\n")
}

const fmtQuest = (q: Quest) =>
  `- ${q.icon} ${q.title}${q.status === "completed" ? " (completed)" : ""}${q.weeklyGoalHours ? ` · goal ${q.weeklyGoalHours} h/week` : ""} (id ${q.id})`

// ---------------------------------------------------------------------------
// Server

const ok = (text: string, data?: Record<string, unknown>): ToolOutput => ({ text, data })

export function createMcpServer(context: Context.Context<Services>): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS })
  const runPromiseExit = Effect.runPromiseExitWith(context)

  async function run(program: Effect.Effect<ToolOutput, ToolError, Services>): Promise<CallToolResult> {
    const exit = await runPromiseExit(program)
    if (Exit.isSuccess(exit)) {
      const { text, data } = exit.value
      return data ? { content: [{ type: "text", text }], structuredContent: data } : { content: [{ type: "text", text }] }
    }
    const err = Exit.findErrorOption(exit)
    const message =
      err._tag === "Some" ? `${wireTag(err.value._tag)}: ${err.value.message}` : `Internal error: ${Cause.pretty(exit.cause)}`
    return { isError: true, content: [{ type: "text", text: message }] }
  }

  /** Context shared by most tools. */
  const env = Effect.gen(function* () {
    const planner = yield* Planner.Service
    const { now, today } = yield* planner.now
    const ws = yield* planner.workspace
    return { planner, now, today, ws }
  })

  /** Execute a command object, then describe the affected task. */
  const commandThen = (command: Record<string, unknown>, describe: (ws: Workspace, createdId?: string) => string) =>
    Effect.gen(function* () {
      const planner = yield* Planner.Service
      const result = yield* planner.executeUnknown(command)
      const ws = yield* planner.workspace
      return ok(describe(ws, result.createdId), { ...result })
    })

  const taskLine = (id: string | undefined) => (ws: Workspace) => {
    const t = ws.tasks.find((x) => x.id === id)
    return t ? fmtTask(t, ws, true) : "(task removed)"
  }

  const tool = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: S,
    handler: (args: z.infer<z.ZodObject<S>>) => Effect.Effect<ToolOutput, ToolError, Services>,
    annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } = {},
  ) =>
    server.registerTool(name, { description, inputSchema, annotations }, ((args: z.infer<z.ZodObject<S>>) =>
      run(handler(args).pipe(Effect.withSpan(`Mcp.${name}`)))) as never)

  const dayArg = z.string().describe('"today", "tomorrow", "yesterday", a weekday name, or YYYY-MM-DD')
  const questArg = z.string().describe("Quest id or title")
  const clockArg = z.string().describe("HH:MM, 24h")

  // ---- Reading -------------------------------------------------------------

  tool("get_overview", "Today at a glance: today's tasks, overdue tasks, the running timer, and quest hours today and this week against the weekly target. Start here.", {}, () =>
    Effect.gen(function* () {
      const planner = yield* Planner.Service
      const o = yield* planner.overview
      const ws = yield* planner.workspace
      const timer = o.timer ? `⏱ Timer running on "${o.timer.task?.title ?? "?"}" for ${hours(o.timer.elapsedMs)}` : "No timer running"
      const text = [
        `Today ${o.today}`,
        fmtTasks(o.tasks, ws),
        o.overdue.length ? `\nOverdue:\n${fmtTasks(o.overdue, ws, true)}` : "",
        `\n${timer}`,
        `Today: ${fmtHours(o.hoursToday)}`,
        `This week: ${fmtHours(o.hoursWeek, o.weeklyTargetHours)}`,
        o.aimGoals.length ? `Aim goals this week (guides, not scores): ${o.aimGoals.map((g) => `${g.title} ${g.weekHours.toFixed(1)} of ${g.goalHours} h`).join(", ")}` : "",
        `Backlog: ${o.backlogCount} task(s)`,
        `Active quests:\n${o.activeQuests.map(fmtQuest).join("\n") || "(none)"}`,
      ]
        .filter(Boolean)
        .join("\n")
      return ok(text, { ...o })
    }),
    { readOnlyHint: true },
  )

  tool(
    "list_tasks",
    "Find tasks. All filters are optional and combine with AND. Results are sorted by day, then list order; backlog last.",
    {
      day: dayArg.optional(),
      from: dayArg.optional().describe("Range start (inclusive)"),
      to: dayArg.optional().describe("Range end (inclusive)"),
      quest: questArg.optional().describe('Quest id or title; "none" for tasks without a quest'),
      done: z.boolean().optional(),
      unscheduled: z.boolean().optional().describe("true = only backlog, false = only scheduled"),
      search: z.string().optional().describe("Case-insensitive text in title or notes"),
      limit: z.number().int().positive().optional().describe("Default 100"),
    },
    (a) =>
      Effect.gen(function* () {
        const { planner, today, ws } = yield* env
        const day = a.day ? yield* parseDayInput(a.day, today) : undefined
        const from = a.from ? yield* parseDayInput(a.from, today) : undefined
        const to = a.to ? yield* parseDayInput(a.to, today) : undefined
        if (from && to) yield* planner.materialize(from, to)
        if (day) yield* planner.materialize(day, day)
        const questId = yield* resolveQuest(ws, a.quest)
        const tasks = yield* planner.filterTasks({ day, from, to, questId, done: a.done, unscheduled: a.unscheduled, search: a.search })
        const fresh = yield* planner.workspace
        const shown = tasks.slice(0, a.limit ?? 100)
        const more = tasks.length > shown.length ? `\n… and ${tasks.length - shown.length} more` : ""
        return ok(`${tasks.length} task(s)\n${fmtTasks(shown, fresh, true)}${more}`, { tasks: shown, total: tasks.length })
      }),
    { readOnlyHint: true },
  )

  tool(
    "get_day",
    "One day: its task list in order, logged time entries, hours by quest, and the reflection.",
    { day: dayArg.optional().describe("Defaults to today") },
    (a) =>
      Effect.gen(function* () {
        const { planner, today } = yield* env
        const day = yield* optDay(a.day, today)
        const v = yield* planner.day(day)
        const ws = yield* planner.workspace
        const text = [
          `${day}`,
          `Tasks:\n${fmtTasks(v.tasks, ws)}`,
          `Time:\n${v.entries.map((e) => fmtEntry(e, ws)).join("\n") || "(none)"}`,
          fmtHours(v.hours),
          v.reflection ? `Reflection: ${v.reflection}` : "",
        ]
          .filter(Boolean)
          .join("\n")
        return ok(text, { ...v })
      }),
    { readOnlyHint: true },
  )

  tool(
    "get_week",
    "The Monday–Sunday week containing a day: tasks per day, hours per day and per quest vs the weekly target.",
    { day: dayArg.optional().describe("Any day in the week; defaults to today") },
    (a) =>
      Effect.gen(function* () {
        const { planner, today } = yield* env
        const day = yield* optDay(a.day, today)
        const r = yield* planner.weekReview(day)
        const ws = yield* planner.workspace
        const tasks = yield* planner.tasksInRange(r.weekStart, r.weekEnd)
        const entries = ws.entries.filter((e) => e.end > dayStart(r.weekStart) && e.start < dayStart(addDays(r.weekEnd, 1)))
        const text = [
          `Week ${r.weekStart} – ${r.weekEnd}`,
          ...r.days.map(
            (d) => `\n${d.day} · ${d.done}/${d.planned} done · ${hours(d.ms)} logged\n${fmtTasks(tasks.filter((t) => t.day === d.day), ws)}`,
          ),
          `\n${fmtHours(r.hours, r.weeklyTargetHours)}`,
        ].join("\n")
        return ok(text, { weekStart: r.weekStart, weekEnd: r.weekEnd, days: r.days, hours: r.hours, weeklyTargetHours: r.weeklyTargetHours, tasks, entries })
      }),
    { readOnlyHint: true },
  )

  tool(
    "get_hours",
    "Logged hours for a date range: total, quest hours, other hours and per-quest breakdown (includes the running timer).",
    { from: dayArg, to: dayArg },
    (a) =>
      Effect.gen(function* () {
        const { planner, today } = yield* env
        const from = yield* parseDayInput(a.from, today)
        const to = yield* parseDayInput(a.to, today)
        const h = yield* planner.hoursSummary(from, to)
        return ok(`${from} – ${to}\n${fmtHours(h)}`, { ...h })
      }),
    { readOnlyHint: true },
  )

  tool(
    "list_entries",
    "Logged time entries between two days (inclusive), with ids for update_entry / delete_entry.",
    { from: dayArg.optional().describe("Defaults to today"), to: dayArg.optional().describe("Defaults to from") },
    (a) =>
      Effect.gen(function* () {
        const { today, ws } = yield* env
        const from = yield* optDay(a.from, today)
        const to = a.to ? yield* parseDayInput(a.to, today) : from
        const entries = ws.entries
          .filter((e) => e.end > dayStart(from) && e.start < dayStart(addDays(to, 1)))
          .sort((x, y) => x.start - y.start)
        const lines = entries.map((e) => `${toDay(new Date(e.start))} ${fmtEntry(e, ws).slice(2)}`)
        return ok(`${entries.length} entr${entries.length === 1 ? "y" : "ies"}\n${lines.join("\n")}`, { entries })
      }),
    { readOnlyHint: true },
  )

  tool(
    "list_quests",
    "All quests in display order with hours logged this week and in total.",
    { includeCompleted: z.boolean().optional().describe("Default true") },
    (a) =>
      Effect.gen(function* () {
        const { planner, today, ws } = yield* env
        const week = yield* planner.weekReview(today)
        const quests = [...ws.quests]
          .filter((q) => a.includeCompleted !== false || q.status === "active")
          .sort((x, y) => x.order - y.order)
          .map((q) => {
            const totalMs = ws.entries.filter((e) => e.questId === q.id).reduce((s, e) => s + e.end - e.start, 0)
            const weekMs = week.hours.perQuest.find((p) => p.questId === q.id)?.ms ?? 0
            const openTasks = ws.tasks.filter((t) => t.questId === q.id && !t.done).length
            return { ...q, weekMs, totalMs, openTasks }
          })
        const text = quests
          .map((q) => `${fmtQuest(q)} · ${hours(q.weekMs)} this week · ${hours(q.totalMs)} total · ${q.openTasks} open task(s)${q.description ? `\n  ${q.description}` : ""}`)
          .join("\n")
        return ok(text || "(no quests)", { quests })
      }),
    { readOnlyHint: true },
  )

  tool("get_settings", "Current settings (weekly target hours, theme, clock, new task position, calendar start hour).", {}, () =>
    Effect.map(env, ({ ws }) => ok(JSON.stringify(ws.settings, null, 2), { ...ws.settings })),
    { readOnlyHint: true },
  )

  // ---- Tasks ---------------------------------------------------------------

  tool(
    "quick_add",
    "Create one task from Waymark quick-add text. Put #aim, @day and ~estimate at either end of the title, e.g. 'Read chapter #study @tomorrow ~45m'. A bare #aim uses the aim's title. Use @today, @now, @tomorrow, @next week, a weekday like @fri or a date. With no day token the task goes into the backlog.",
    { text: z.string().trim().min(1) },
    ({ text }) =>
      Effect.gen(function* () {
        const { today, ws } = yield* env
        const command = quickAddCommand(text, ws.quests, today, { day: null })
        if (!command) return yield* new InputError({ message: "Give a task title or a matching #aim." })
        return yield* commandThen(command, (w, id) => `Added ${taskLine(id)(w)}`)
      }),
    { destructiveHint: false },
  )

  tool(
    "add_task",
    "Create a task. Give a day to schedule it (default: unscheduled backlog). durationMinutes is an optional estimate (how long it should take); the app shows it on the task and as progress while its timer runs.",
    {
      title: z.string().min(1),
      notes: z.string().optional().describe("Markdown notes"),
      quest: questArg.optional(),
      day: dayArg.optional().describe("Omit for the backlog"),
      start: clockArg.optional().describe("Planned start time HH:MM (needs a day)"),
      durationMinutes: z.number().int().positive().max(1440).optional().describe("Estimate in minutes: how long the task should take, e.g. 45"),
      beforeId: z.string().optional().describe("Insert before this task in the day's list"),
    },
    (a) =>
      Effect.gen(function* () {
        const { today, ws } = yield* env
        const day = a.day ? yield* parseDayInput(a.day, today) : undefined
        const startMinute = a.start ? yield* parseClock(a.start) : undefined
        const questId = yield* resolveQuest(ws, a.quest)
        return yield* commandThen(
          { _tag: "AddTask", title: a.title, notes: a.notes, questId, day, startMinute, durationMinutes: a.durationMinutes, beforeId: a.beforeId },
          (w, id) => `Added ${taskLine(id)(w)}`,
        )
      }),
  )

  tool(
    "update_task",
    "Edit a task. Only given fields change; pass null to clear quest/day/start/durationMinutes (the estimate). For a recurring task, applyToSeries also updates the series and its future copies.",
    {
      id: z.string(),
      title: z.string().min(1).optional(),
      notes: z.string().optional(),
      quest: questArg.nullable().optional(),
      day: dayArg.nullable().optional().describe("null moves it to the backlog"),
      start: clockArg.nullable().optional(),
      durationMinutes: z.number().int().positive().max(1440).nullable().optional().describe("Estimate in minutes; null clears it"),
      applyToSeries: z.boolean().optional(),
    },
    (a) =>
      Effect.gen(function* () {
        const { today, ws } = yield* env
        const day = a.day ? yield* parseDayInput(a.day, today) : a.day
        const startMinute = a.start ? yield* parseClock(a.start) : a.start
        const questId = yield* resolveQuest(ws, a.quest)
        return yield* commandThen(
          { _tag: "UpdateTask", id: a.id, title: a.title, notes: a.notes, questId, day, startMinute, durationMinutes: a.durationMinutes, applyToSeries: a.applyToSeries },
          (w) => `Updated ${taskLine(a.id)(w)}`,
        )
      }),
  )

  tool("complete_task", "Mark a task done. Stops and logs the timer if it is running on this task.", { id: z.string() }, (a) =>
    commandThen({ _tag: "SetTaskDone", id: a.id, done: true }, (w) => `Completed ${taskLine(a.id)(w)}`),
  )

  tool("reopen_task", "Mark a done task as not done.", { id: z.string() }, (a) =>
    commandThen({ _tag: "SetTaskDone", id: a.id, done: false }, (w) => `Reopened ${taskLine(a.id)(w)}`),
  )

  tool(
    "move_task",
    'Reschedule and/or reorder a task. day "backlog" (or null) unschedules it. Without beforeId it goes to the end of the list.',
    {
      id: z.string(),
      day: z.string().nullable().describe('Target day, or "backlog"/null'),
      beforeId: z.string().optional().describe("Place before this task (must be in the target day's list)"),
    },
    (a) =>
      Effect.gen(function* () {
        const { today } = yield* env
        const day = a.day === null || a.day.toLowerCase() === "backlog" ? null : yield* parseDayInput(a.day, today)
        return yield* commandThen({ _tag: "MoveTask", id: a.id, day, beforeId: a.beforeId }, (w) => `Moved ${taskLine(a.id)(w)}`)
      }),
  )

  tool(
    "delete_task",
    "Delete a task. Its logged time is kept (detached). For recurring tasks, scope picks this occurrence, this and future ones, or the whole series.",
    { id: z.string(), scope: z.enum(["this", "future", "all"]).optional() },
    (a) =>
      Effect.gen(function* () {
        const { ws } = yield* env
        const title = ws.tasks.find((t) => t.id === a.id)?.title ?? a.id
        return yield* commandThen({ _tag: "DeleteTask", id: a.id, scope: a.scope }, () => `Deleted "${title}"${a.scope ? ` (${a.scope})` : ""}`)
      }),
    { destructiveHint: true },
  )

  tool(
    "set_recurrence",
    'Make a task repeat (or change how it repeats). freq "none" stops it repeating. Copies are created automatically for upcoming days.',
    {
      taskId: z.string(),
      freq: z.enum(["daily", "weekly", "monthly", "yearly", "none"]),
      interval: z.number().int().positive().optional().describe("Every N days/weeks/…; default 1"),
      weekdays: z
        .array(z.union([z.number().int().min(0).max(6), z.string()]))
        .optional()
        .describe('Weekly only: 0=Mon…6=Sun or names like "mon". Default: the start day\'s weekday'),
      start: dayArg.optional().describe("First occurrence; defaults to the task's day for a new repeat; a task that already repeats keeps its series start"),
      until: dayArg.nullable().optional().describe("Last possible occurrence (only to end the repeat on a date; must not be before start). Omit or null: repeats with no end"),
    },
    (a) =>
      Effect.gen(function* () {
        const { today } = yield* env
        if (a.freq === "none") return yield* commandThen({ _tag: "SetRecurrence", taskId: a.taskId, rule: null }, (w) => `Stopped repeating: ${taskLine(a.taskId)(w)}`)
        const weekdays: Array<number> = []
        for (const w of a.weekdays ?? []) {
          const idx = typeof w === "number" ? w : WEEKDAYS.findIndex((n) => n.startsWith(w.trim().toLowerCase().slice(0, 3)))
          if (idx < 0) return yield* Effect.fail(new InputError({ message: `Unrecognized weekday "${w}"` }))
          weekdays.push(idx)
        }
        const rule = {
          freq: a.freq,
          interval: a.interval ?? 1,
          weekdays: weekdays.length ? weekdays : undefined,
          start: a.start ? yield* parseDayInput(a.start, today) : undefined,
          until: a.until ? yield* parseDayInput(a.until, today) : a.until,
        }
        return yield* commandThen({ _tag: "SetRecurrence", taskId: a.taskId, rule }, (w) => `Repeating: ${taskLine(a.taskId)(w)}`)
      }),
  )

  // ---- Quests --------------------------------------------------------------

  const questLine = (id: string | undefined) => (ws: Workspace) => {
    const q = ws.quests.find((x) => x.id === id)
    return q ? fmtQuest(q).slice(2) : "(quest removed)"
  }

  tool(
    "add_quest",
    "Create a quest (a long-term goal).",
    {
      title: z.string().min(1),
      description: z.string().optional(),
      color: z.string().optional().describe("Hex color like #d9643a"),
      icon: z.string().optional().describe("A single glyph or emoji"),
    },
    (a) => commandThen({ _tag: "AddQuest", ...a }, (w, id) => `Added quest ${questLine(id)(w)}`),
  )

  tool(
    "update_quest",
    "Edit a quest's title, description, color, icon, status or weekly time goal (weeklyGoalHours; null or 0 clears it).",
    {
      quest: questArg,
      title: z.string().min(1).optional(),
      description: z.string().optional(),
      color: z.string().optional(),
      icon: z.string().optional(),
      status: z.enum(["active", "completed"]).optional(),
      weeklyGoalHours: z.number().min(0).max(168).nullable().optional().describe("Hours per week to aim for on this quest; a guide. null or 0 clears it"),
    },
    ({ quest, ...rest }) =>
      Effect.gen(function* () {
        const { ws } = yield* env
        const id = (yield* resolveQuest(ws, quest)) ?? quest
        return yield* commandThen({ _tag: "UpdateQuest", id, ...rest }, (w) => `Updated quest ${questLine(id)(w)}`)
      }),
  )

  tool(
    "complete_quest",
    "Mark a quest completed (or reopen it with reopen: true).",
    { quest: questArg, reopen: z.boolean().optional() },
    (a) =>
      Effect.gen(function* () {
        const { ws } = yield* env
        const id = (yield* resolveQuest(ws, a.quest)) ?? a.quest
        const status = a.reopen ? "active" : "completed"
        return yield* commandThen({ _tag: "UpdateQuest", id, status }, (w) => `${a.reopen ? "Reopened" : "Completed"} quest ${questLine(id)(w)}`)
      }),
  )

  tool(
    "reorder_quests",
    "Set the display order of quests. Quests not listed keep their relative order after the listed ones.",
    { quests: z.array(questArg).min(1) },
    (a) =>
      Effect.gen(function* () {
        const { ws } = yield* env
        const ids: Array<string> = []
        for (const q of a.quests) ids.push((yield* resolveQuest(ws, q)) ?? q)
        return yield* commandThen({ _tag: "ReorderQuests", ids }, (w) =>
          [...w.quests].sort((x, y) => x.order - y.order).map(fmtQuest).join("\n"),
        )
      }),
  )

  tool(
    "delete_quest",
    "Delete a quest. Its tasks, recurring tasks and logged hours move to moveTo, or become unassigned.",
    { quest: questArg, moveTo: questArg.optional().describe("Quest that inherits tasks and hours") },
    (a) =>
      Effect.gen(function* () {
        const { ws } = yield* env
        const id = (yield* resolveQuest(ws, a.quest)) ?? a.quest
        const moveTo = (yield* resolveQuest(ws, a.moveTo)) ?? null
        const title = ws.quests.find((q) => q.id === id)?.title ?? id
        return yield* commandThen({ _tag: "DeleteQuest", id, moveTo }, () => `Deleted quest "${title}"`)
      }),
    { destructiveHint: true },
  )

  // ---- Time ----------------------------------------------------------------

  tool(
    "start_timer",
    "Start the stopwatch on a task. A timer running on another task is stopped and logged first. If the work began earlier (\"I started 20 minutes ago\"), follow up with set_timer_start.",
    { taskId: z.string() },
    (a) => commandThen({ _tag: "StartTimer", taskId: a.taskId }, (w) => `Timer started: ${taskLine(a.taskId)(w)}`),
  )

  tool(
    "set_timer_start",
    "Change when the running timer started, e.g. the user began 20 minutes before starting it. Not in the future, and not over logged time: the error says where the free time begins.",
    {
      start: z.string().describe('HH:MM on day, or ISO timestamp'),
      day: dayArg.optional().describe("Day for HH:MM; default today"),
    },
    (a) =>
      Effect.gen(function* () {
        const { now, today } = yield* env
        const day = yield* optDay(a.day, today)
        const start = yield* parseInstant(a.start, day, now)
        return yield* commandThen({ _tag: "SetTimerStart", start }, (w) => {
          const t = w.tasks.find((x) => x.id === w.timer?.taskId)
          return w.timer ? `Timer on "${t?.title ?? "?"}" now started ${timeOfDay(w.timer.start)} (${hours(now - w.timer.start)} so far)` : "No timer running"
        })
      }),
  )

  tool("stop_timer", "Stop the running timer and log the elapsed time (runs under 30 seconds are discarded).", {}, () =>
    Effect.gen(function* () {
      const { ws } = yield* env
      const title = ws.tasks.find((t) => t.id === ws.timer?.taskId)?.title
      return yield* commandThen({ _tag: "StopTimer" }, (w, id) => {
        const e = w.entries.find((x) => x.id === id)
        return e ? `Logged ${hours(e.end - e.start)} on "${e.title}"` : `Stopped timer on "${title ?? "?"}" (under 30s, not logged)`
      })
    }),
  )

  tool(
    "log_time",
    "Record a past block of work. Give start plus end or durationMinutes. Quest defaults to the task's quest.",
    {
      taskId: z.string().optional(),
      quest: questArg.optional(),
      title: z.string().optional().describe("Label when there is no task"),
      day: dayArg.optional().describe("Day for HH:MM times; default today"),
      start: z.string().describe('HH:MM on day, or ISO timestamp'),
      end: z.string().optional().describe('HH:MM, "now", or ISO timestamp'),
      durationMinutes: z.number().positive().optional(),
    },
    (a) =>
      Effect.gen(function* () {
        const { now, today, ws } = yield* env
        const day = yield* optDay(a.day, today)
        const start = yield* parseInstant(a.start, day, now)
        if (!a.end && !a.durationMinutes) return yield* Effect.fail(new InputError({ message: "Give end or durationMinutes" }))
        const end = a.end ? yield* parseInstant(a.end, day, now) : start + a.durationMinutes! * 60_000
        const questId = yield* resolveQuest(ws, a.quest)
        return yield* commandThen({ _tag: "LogTime", taskId: a.taskId, questId, title: a.title, start, end }, (w, id) => {
          const e = w.entries.find((x) => x.id === id)
          return e ? `Logged ${fmtEntry(e, w).slice(2)} on ${day}` : "Logged"
        })
      }),
  )

  tool(
    "update_entry",
    "Edit a logged time entry: retarget it to another task/quest, rename, or change its times.",
    {
      id: z.string(),
      taskId: z.string().nullable().optional(),
      quest: questArg.nullable().optional(),
      title: z.string().optional(),
      day: dayArg.optional().describe("Day for HH:MM times; default: the entry's day"),
      start: z.string().optional().describe("HH:MM or ISO"),
      end: z.string().optional().describe('HH:MM, "now" or ISO'),
    },
    (a) =>
      Effect.gen(function* () {
        const { now, ws } = yield* env
        const entry = ws.entries.find((e) => e.id === a.id)
        const entryDay = entry ? toDay(new Date(entry.start)) : undefined
        const day = a.day ? yield* parseDayInput(a.day, entryDay ?? "") : (entryDay ?? "")
        const start = a.start ? yield* parseInstant(a.start, day, now) : undefined
        const end = a.end ? yield* parseInstant(a.end, day, now) : undefined
        const questId = yield* resolveQuest(ws, a.quest)
        return yield* commandThen({ _tag: "UpdateEntry", id: a.id, taskId: a.taskId, questId, title: a.title, start, end }, (w) => {
          const e = w.entries.find((x) => x.id === a.id)
          return e ? `Updated ${fmtEntry(e, w).slice(2)}` : "Updated"
        })
      }),
  )

  tool("delete_entry", "Delete a logged time entry.", { id: z.string() }, (a) =>
    commandThen({ _tag: "DeleteEntry", id: a.id }, () => `Deleted entry ${a.id}`),
    { destructiveHint: true },
  )

  // ---- Review --------------------------------------------------------------

  tool(
    "review_day",
    "End-of-day review: what got done (including tasks from other days), what's still open, where the time went, and the reflection.",
    { day: dayArg.optional().describe("Defaults to today") },
    (a) =>
      Effect.gen(function* () {
        const { planner, today } = yield* env
        const day = yield* optDay(a.day, today)
        const r = yield* planner.dayReview(day)
        const ws = yield* planner.workspace
        const text = [
          `Review of ${day}: ${r.done.length}/${r.tasks.length} planned tasks done`,
          `Done:\n${fmtTasks(r.done, ws)}`,
          r.doneElsewhere.length ? `Also done (from other days):\n${fmtTasks(r.doneElsewhere, ws, true)}` : "",
          `Still open:\n${fmtTasks(r.open, ws)}`,
          `Time:\n${r.entries.map((e) => fmtEntry(e, ws)).join("\n") || "(none)"}`,
          fmtHours(r.hours),
          `Reflection: ${r.reflection ?? "(none yet — save one with set_reflection)"}`,
        ]
          .filter(Boolean)
          .join("\n")
        return ok(text, { ...r })
      }),
    { readOnlyHint: true },
  )

  const fmtWeekReview = (r: WeekReview, ws: Workspace) => {
    const st = r.stats
    const aimName = (id: string | null) => (id ? (ws.quests.find((q) => q.id === id)?.title ?? "(deleted aim)") : "Other")
    const done = r.days.reduce((s, d) => s + d.done, 0)
    const planned = r.days.reduce((s, d) => s + d.planned, 0)
    const saved = st.review
    return [
      `Week ${r.weekStart} – ${r.weekEnd}${st.current ? " (this week)" : ""}: ${r.headline}`,
      `On aims ${hours(st.aimMs)} of the ${r.weeklyTargetHours}h target (${Math.round(st.targetProgress * 100)}%, a guide, not a score)${st.targetHitDay ? `, reached ${st.targetHitDay}` : ""} · aim work ${Math.round(st.aimShare * 100)}%, Other ${st.totalMs ? 100 - Math.round(st.aimShare * 100) : 0}%`,
      `Active days ${st.activeDays}/7 · streak ${st.streak} · ${st.blockCount} blocks, avg ${hours(st.avgBlockMs)}${st.longest ? ` · longest ${hours(st.longest.ms)} "${st.longest.title}" on ${st.longest.day}` : ""} · 4-week average ${hours(st.avg4Ms)}`,
      `${st.done.length} task(s) done; ${done}/${planned} tasks planned in the week done`,
      ...r.days.map((d) => `- ${d.day}: ${d.done}/${d.planned} done, ${hours(d.ms)} logged`),
      `Hours per aim (vs last week):\n${st.perAim.map((a) => `  - ${aimName(a.questId)}: ${hours(a.ms)}${a.goalMs ? ` of a ${hours(a.goalMs)} goal` : ""} (last week ${hours(a.prevMs)})`).join("\n") || "  (none)"}`,
      `Done:\n${fmtTasks(st.done, ws, true)}`,
      `Still open:\n${fmtTasks(r.open, ws, true)}`,
      Object.keys(r.reflections).length
        ? `Day reflections:\n${Object.entries(r.reflections).map(([d, t]) => `- ${d}: ${t}`).join("\n")}`
        : "",
      saved
        ? `Weekly review: ${saved.text || "(no text)"}\nNext week, lean into: ${saved.focusAimIds.map(aimName).join(", ") || "(no aims picked)"}`
        : "Weekly review: (none saved yet — save one with set_week_review)",
    ]
      .filter(Boolean)
      .join("\n")
  }

  tool(
    "review_week",
    "Weekly review for the Monday–Sunday week containing a day: the same numbers as the Review screen (hours vs target, aim share, active days, streak, longest block, hours per aim vs last week, done and open tasks) plus the saved weekly review.",
    { day: dayArg.optional().describe("Any day in the week; defaults to today") },
    (a) =>
      Effect.gen(function* () {
        const { planner, today } = yield* env
        const day = yield* optDay(a.day, today)
        const r = yield* planner.weekReview(day)
        const ws = yield* planner.workspace
        return ok(fmtWeekReview(r, ws), { ...r })
      }),
    { readOnlyHint: true },
  )

  tool(
    "get_week_review",
    "The saved weekly review (reflection text, next week's focus aims, the target it was saved with) for the week containing a day, with the week's headline numbers.",
    { day: dayArg.optional().describe("Any day in the week; defaults to today") },
    (a) =>
      Effect.gen(function* () {
        const { planner, today } = yield* env
        const day = yield* optDay(a.day, today)
        const r = yield* planner.weekReview(day)
        const ws = yield* planner.workspace
        const saved = r.stats.review
        const aims = (saved?.focusAimIds ?? []).map((id) => ({ id, title: ws.quests.find((q) => q.id === id)?.title ?? "(deleted aim)" }))
        const text = [
          `Week ${r.weekStart} – ${r.weekEnd}: ${r.headline}`,
          saved
            ? `Reflection: ${saved.text || "(none)"}\nNext week, lean into: ${aims.map((x) => x.title).join(", ") || "(none)"}\nSaved ${new Date(saved.updatedAt).toISOString()}${saved.target !== undefined ? ` · target ${saved.target}h` : ""}`
            : "No weekly review saved for this week.",
        ].join("\n")
        return ok(text, { weekStart: r.weekStart, headline: r.headline, review: saved, focusAims: aims })
      }),
    { readOnlyHint: true },
  )

  tool(
    "set_week_review",
    "Save the weekly review for the week containing a day. Omitted fields keep their saved value. Empty text and no aims clears the review.",
    {
      day: dayArg.optional().describe("Any day in the week; defaults to today"),
      text: z.string().optional().describe("How the week went"),
      focusAims: z.array(questArg).max(3).optional().describe("Up to 3 aims (ids or titles) to lean into next week"),
    },
    (a) =>
      Effect.gen(function* () {
        const { ws, today } = yield* env
        const day = yield* optDay(a.day, today)
        const weekStart = startOfWeek(day)
        const saved = ws.reviews?.[weekStart]
        // Saved ids go back as they are (the reducer drops any whose aim is gone); only new input is resolved.
        const focusAimIds: string[] = a.focusAims ? [] : [...(saved?.focusAimIds ?? [])]
        for (const q of a.focusAims ?? []) {
          const id = yield* resolveQuest(ws, q)
          if (id) focusAimIds.push(id)
        }
        return yield* commandThen(
          { _tag: "SetWeekReview", weekStart, text: a.text ?? saved?.text ?? "", focusAimIds },
          (w) => (w.reviews?.[weekStart] ? `Saved the weekly review for the week of ${weekStart}` : `Cleared the weekly review for the week of ${weekStart}`),
        )
      }),
  )

  tool(
    "set_reflection",
    "Save the end-of-day reflection for a day (replaces any existing one; empty text clears it).",
    { day: dayArg.optional().describe("Defaults to today"), text: z.string() },
    (a) =>
      Effect.gen(function* () {
        const { today } = yield* env
        const day = yield* optDay(a.day, today)
        return yield* commandThen({ _tag: "SetReflection", day, text: a.text }, () => `Saved reflection for ${day}`)
      }),
  )

  // ---- Settings & undo -------------------------------------------------------

  tool(
    "update_settings",
    "Change settings. Only given fields change.",
    {
      theme: z.enum(["system", "light", "dark"]).optional(),
      weeklyTargetHours: z.number().min(0).max(168).optional().describe("Weekly quest-hours goal"),
      hideOther: z.boolean().optional().describe("Hide tasks without a quest"),
      clock24: z.boolean().optional(),
      newTaskPosition: z.enum(["top", "bottom"]).optional(),
      dayStartHour: z.number().int().min(0).max(23).optional().describe("First hour shown on the calendar"),
    },
    (a) => commandThen({ _tag: "UpdateSettings", patch: a }, (w) => `Settings: ${JSON.stringify(w.settings)}`),
  )

  tool("undo", "Revert the most recent change (from the UI or an agent).", {}, () =>
    commandThen({ _tag: "Undo" }, (_, __) => "Undid the last change"),
    { destructiveHint: true },
  )

  // ---- Feedback --------------------------------------------------------------

  tool(
    "send_feedback",
    "Leave feedback about Waymark itself for its developer: a bug, a missing tool, something confusing, or an idea. Use it whenever a tool fails, can't do what the user asked, or a workaround was needed. Be concrete: what you tried, what happened, what would have helped.",
    {
      message: z.string().trim().min(1).max(4000),
      kind: z.enum(["bug", "missing", "confusing", "idea"]).optional().describe("Default: idea"),
      tool: z.string().optional().describe("The tool this is about, if any"),
    },
    ({ message, kind, tool: about }) =>
      Effect.map(Feedback.Service.use((fb) => fb.add({ message, kind: kind ?? "idea", ...(about ? { tool: about } : {}) })), (f) => ({
        text: `Thanks, noted (${f.kind}${f.tool ? `, ${f.tool}` : ""}).`,
        data: { id: f.id },
      })),
    { destructiveHint: false },
  )

  tool(
    "list_feedback",
    "Read the feedback left so far, newest first.",
    { limit: z.number().int().positive().max(200).optional().describe("Default 20") },
    ({ limit }) =>
      Effect.map(Feedback.Service.use((fb) => fb.list(limit ?? 20)), (items) => ({
        text: items.length
          ? items.map((f) => `${new Date(f.at).toISOString().slice(0, 16).replace("T", " ")} [${f.kind}${f.tool ? ` ${f.tool}` : ""}] ${f.message}`).join("\n")
          : "No feedback yet.",
        data: { feedback: items },
      })),
    { readOnlyHint: true },
  )

  return server
}
