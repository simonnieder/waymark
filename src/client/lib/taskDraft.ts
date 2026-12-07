import type { Command } from "../../shared/commands.ts"
import type { Quest, RecurrenceRule, Task } from "../../shared/domain.ts"
import { parseQuickAdd } from "../../shared/quickAdd.ts"
import { draftOf, type RuleDraft, sameDraft } from "./repeat.ts"

/**
 * The task detail panel edits a draft: the user's changes sit on top of the live task and
 * nothing is sent until Save. Keeping only the changed fields (not a full copy) means a
 * change that arrives meanwhile (a shortcut, the agent) still shows in every untouched field.
 */

export interface TaskFields {
  title: string
  questId: string | null
  day: string | null
  notes: string
  repeat: RuleDraft | null
  /** Planned duration in minutes (the task's `durationMinutes`), or none. */
  estimate: number | null
}
export type TaskEdits = Partial<TaskFields>
export type Field = keyof TaskFields
/** Recurring copies: does a title/aim/notes change go to this copy only or to every repeat from here on? */
export type Scope = "this" | "all"

export function liveFields(task: Task, rule: RecurrenceRule | null | undefined): TaskFields {
  return { title: task.title, questId: task.questId, day: task.day, notes: task.notes, repeat: rule ? draftOf(rule) : null, estimate: task.durationMinutes }
}

/** The draft as shown: edits over the live values. */
export const merged = (live: TaskFields, edits: TaskEdits): TaskFields => ({ ...live, ...edits })

function same(k: Field, a: TaskFields[Field], b: TaskFields[Field]) {
  if (k === "repeat") return sameDraft(a as RuleDraft | null, b as RuleDraft | null)
  if (k === "title") return (a as string).trim() === (b as string).trim() || (a as string).trim() === ""
  return a === b
}

/** Fields whose draft value differs from the live task (an emptied title counts as unchanged). */
export function changedFields(live: TaskFields, edits: TaskEdits): Field[] {
  return (Object.keys(edits) as Field[]).filter((k) => edits[k] !== undefined && !same(k, edits[k]!, live[k]))
}

export const isDirty = (live: TaskFields, edits: TaskEdits) => changedFields(live, edits).length > 0

const SERIES_FIELDS: Field[] = ["title", "questId", "notes", "estimate"]

/**
 * Whether Save must first ask "only this one / all repeats": a recurring copy whose title, aim,
 * notes or estimate changed, unless the same save stops the repeat (then there is nothing to apply it to).
 */
export function needsScope(task: Task, live: TaskFields, edits: TaskEdits): boolean {
  if (!task.seriesId) return false
  const ch = changedFields(live, edits)
  if (ch.includes("repeat") && merged(live, edits).repeat === null) return false
  return ch.some((k) => SERIES_FIELDS.includes(k))
}

/**
 * The fewest commands that turn the live task into the draft, in an order the server reads
 * correctly: field edits first (a new series copies the task's title/notes/aim), then the
 * day (a series starts on it), then the repeat rule. Without "all repeats" a day change rides
 * along in the UpdateTask, so the whole save is one undo step.
 */
export function draftCommands(task: Task, live: TaskFields, edits: TaskEdits, scope: Scope = "this"): Command[] {
  const ch = new Set(changedFields(live, edits))
  const d = merged(live, edits)
  const all = scope === "all" && needsScope(task, live, edits)
  const out: Command[] = []
  const patch: { title?: string; questId?: string | null; notes?: string; durationMinutes?: number | null } = {}
  if (ch.has("title")) patch.title = d.title.trim()
  if (ch.has("questId")) patch.questId = d.questId
  if (ch.has("notes")) patch.notes = d.notes
  if (ch.has("estimate")) patch.durationMinutes = d.estimate
  let dayDone = false
  if (Object.keys(patch).length) {
    if (ch.has("day") && !all) {
      out.push({ _tag: "UpdateTask", id: task.id, ...patch, day: d.day })
      dayDone = true
    } else out.push({ _tag: "UpdateTask", id: task.id, ...patch, ...(all ? { applyToSeries: true } : {}) })
  }
  if (ch.has("day") && !dayDone) out.push({ _tag: "MoveTask", id: task.id, day: d.day })
  if (ch.has("repeat")) out.push({ _tag: "SetRecurrence", taskId: task.id, rule: d.repeat ? { ...draftOf(d.repeat) } : null })
  return out
}

/**
 * Read the title field like quick add: trailing `#aim`, `@day` and `~45m` set the aim, day (never
 * a past day) and estimate, and are stripped from the title. Returns the edits with those applied.
 */
export function withTitleInput(edits: TaskEdits, input: string, live: TaskFields, quests: readonly Quest[], today: string): TaskEdits {
  const p = parseQuickAdd(input, quests, today)
  const next: TaskEdits = { ...edits, title: p.title || live.title }
  if (p.questId !== undefined) next.questId = p.questId
  if (p.estimate !== undefined) next.estimate = p.estimate
  if (p.day !== undefined) next.day = p.day !== null && p.day < today ? today : p.day
  return next
}
