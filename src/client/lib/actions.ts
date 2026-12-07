import { addDays, formatDuration, relativeDay, toDay } from "../../shared/dates.ts"
import type { Task, Workspace } from "../../shared/domain.ts"
import { data, send, undo } from "../api.ts"
import { toast } from "../ui.ts"
import { type Overrides, parseQuickAdd } from "./quickAdd.ts"
import { deletedMessage } from "./swipe.ts"
import { askDeleteScope, patchView, view as vstate } from "../state.ts"

/** Every change goes through send(); these just bundle the commands a gesture needs. */

const ws = (): Workspace | null => data.get().view
const find = (id: string) => ws()?.tasks.find((t) => t.id === id)
const quote = (t: { title: string }) => `“${t.title.length > 40 ? `${t.title.slice(0, 39)}…` : t.title}”`

export const dayWord = (day: string | null, today = toDay()) => (day === null ? "later" : relativeDay(day, today))
const lower = (s: string) => (/^(Today|Tomorrow|Yesterday)$/.test(s) ? s.toLowerCase() : s)

const undoAction = { label: "Undo", run: () => void undo() }

/**
 * Undo toasts are only for quick, easy-to-misfire gestures (keyboard shortcuts, swipe, drag and
 * drop) and for deletes. Explicit edits (the task panel, inline rename, forms) stay quiet: the
 * user saw what they did, and Z undoes either way. Callers opt in with `undoToast`.
 */
export interface Feedback {
  undoToast?: boolean
}

export async function toggleDone(id: string, opts: Feedback = {}) {
  const t = find(id)
  if (!t) return
  if (!t.done && t.day === null) await send({ _tag: "MoveTask", id, day: toDay() })
  const r = await send({ _tag: "SetTaskDone", id, done: !t.done })
  if (r.ok && opts.undoToast) toast(`${t.done ? "Reopened" : "Completed"} ${quote(t)}`, { action: undoAction })
}

export async function toggleTimer(id: string, opts: Feedback = {}) {
  const w = ws()
  const t = find(id)
  if (!w || !t) return
  if (w.timer?.taskId === id) {
    const elapsed = Date.now() - w.timer.start
    const r = await send({ _tag: "StopTimer" })
    if (r.ok && opts.undoToast) {
      if (elapsed >= 30_000) toast(`Logged ${formatDuration(elapsed)} on ${quote(t)}`, { action: undoAction })
    }
    return
  }
  const today = toDay()
  if (t.day !== today) await send({ _tag: "MoveTask", id, day: today })
  if (t.done) await send({ _tag: "SetTaskDone", id, done: false })
  await send({ _tag: "StartTimer", taskId: id })
}

export const stopTimer = () => send({ _tag: "StopTimer" })

/** Move a task to a day (never the past) or to its later list (day null). `toEnd`: even within its own list, put it last. */
export async function moveTask(id: string, day: string | null, opts: { questId?: string | null; beforeId?: string | null; toEnd?: boolean } & Feedback = {}) {
  const t = find(id)
  if (!t) return
  const today = toDay()
  if (day !== null && day < today) {
    toast("Tasks can't move into the past.", { tone: "error" })
    return
  }
  const sameAim = opts.questId === undefined || opts.questId === t.questId
  if (t.day === day && !opts.beforeId && !opts.toEnd && sameAim) return
  if (!sameAim) await send({ _tag: "UpdateTask", id, questId: opts.questId ?? null })
  const r = await send({ _tag: "MoveTask", id, day, beforeId: opts.beforeId ?? null })
  if (r.ok && opts.undoToast && t.day !== day) toast(`Moved ${quote(t)} to ${lower(dayWord(day, today))}`, { action: undoAction })
}

/** Shift+←/→: push a task one day later or earlier, stopping at today. */
export function nudge(id: string, dir: 1 | -1) {
  const t = find(id)
  if (!t) return
  const today = toDay()
  const from = t.day ?? today
  const to = addDays(from < today ? today : from, dir)
  if (to < today) {
    toast("Already on today. Tasks can't move into the past.", { tone: "error" })
    return
  }
  void moveTask(id, to, { undoToast: true })
}

/**
 * Delete a task. Repeating tasks first ask whether to delete this one, later ones or the whole
 * series (anchored to `anchor`); normal tasks go at once with an Undo toast instead of a confirm.
 */
export async function deleteTask(id: string, opts: { scope?: "this" | "future" | "all"; anchor?: Element | null } = {}) {
  const t = find(id)
  if (!t) return
  if (t.seriesId && !opts.scope) return askDeleteScope(id, opts.anchor ?? null)
  const view = vstate.get()
  if (view.selId === id || view.swipeId === id || view.editId === id) patchView({ selId: null, swipeId: null, editId: null, del: null })
  const scope = opts.scope ?? "this"
  const r = await send(scope === "this" ? { _tag: "DeleteTask", id } : { _tag: "DeleteTask", id, scope })
  if (r.ok) toast(deletedMessage(t.title, scope), { action: undoAction })
}

/**
 * Save the inline title editor. Trailing `#aim` and `@day` tokens work like quick-add:
 * they set the aim and day and are stripped from the title.
 */
export async function editTask(id: string, input: string) {
  const w = ws()
  const t = find(id)
  if (!w || !t) return
  const today = toDay()
  const p = parseQuickAdd(input, w.quests.filter((q) => q.status === "active"), today)
  const title = p.title || t.title
  const patch: { title?: string; questId?: string | null } = {}
  if (title !== t.title) patch.title = title
  if (p.questId !== undefined && p.questId !== t.questId) patch.questId = p.questId
  if (Object.keys(patch).length) await send({ _tag: "UpdateTask", id, ...patch })
  if (p.day !== undefined && p.day !== t.day) await moveTask(id, p.day !== null && p.day < today ? today : p.day)
}

export async function setTaskAim(id: string, questId: string | null) {
  const t = find(id)
  if (!t || t.questId === questId) return
  await send({ _tag: "UpdateTask", id, questId })
}

/**
 * Quick-add. `target` is the list the input belongs to: a day, or later (null)
 * for an aim. Trailing `#aim` and `@day` tokens, and chips picked on touch (`overrides`), override it.
 * A bare `#aim` with no title adds a task named after that aim.
 */
export async function quickAdd(
  input: string,
  target: { day: string | null; questId?: string | null },
  overrides: Overrides = {},
): Promise<Task["id"] | null> {
  const w = ws()
  if (!w) return null
  const today = toDay()
  const active = w.quests.filter((q) => q.status === "active")
  const p = parseQuickAdd(input, active, today, overrides)
  // Just `#genai`: the task is named after the aim.
  if (!p.title && p.questId) p.title = w.quests.find((q) => q.id === p.questId)?.title ?? ""
  if (!p.title) return null
  let day = p.day !== undefined ? p.day : target.day
  if (day !== null && day < today) day = today
  const questId = p.questId !== undefined ? p.questId : (target.questId ?? null)
  const r = await send({ _tag: "AddTask", title: p.title, day, questId, ...(p.estimate !== undefined ? { durationMinutes: p.estimate } : {}) })
  if (!r.ok) return null
  const off = day !== target.day || (p.questId !== undefined && p.questId !== (target.questId ?? null))
  if (off) {
    const aim = questId ? w.quests.find((q) => q.id === questId)?.title : null
    // No undo prompt: the task left the list on screen, so this only says where it went.
    toast(`Added ${quote(p)} to ${lower(dayWord(day, today))}${aim ? ` · ${aim}` : ""}`)
  }
  return r.createdId ?? null
}

// ---- Logged time (the day calendar) ------------------------------------------

const entryTitle = (w: Workspace, e: { taskId: string | null; title: string }) =>
  (e.taskId ? w.tasks.find((t) => t.id === e.taskId)?.title : undefined) ?? e.title

/** Same rule as the server: end after start, and not in the future. */
export function checkEntryRange(start: number, end: number, now = Date.now()): string | null {
  if (!(end > start)) return "End must be after start"
  if (end > now) return "End must not be in the future"
  return null
}

export async function logTime(input: { taskId: string | null; questId: string | null; title?: string; start: number; end: number }) {
  const err = checkEntryRange(input.start, input.end)
  if (err) return void toast(err, { tone: "error" })
  await send({ _tag: "LogTime", ...input })
}

export async function updateEntry(
  id: string,
  patch: { taskId?: string | null; questId?: string | null; title?: string; start?: number; end?: number },
  message?: string,
) {
  const w = ws()
  const e = w?.entries.find((x) => x.id === id)
  if (!w || !e) return
  if (patch.start !== undefined || patch.end !== undefined) {
    const err = checkEntryRange(patch.start ?? e.start, patch.end ?? e.end)
    if (err) return void toast(err, { tone: "error" })
  }
  const r = await send({ _tag: "UpdateEntry", id, ...patch })
  if (r.ok && message) toast(message, { action: undoAction })
}

export async function deleteEntry(id: string) {
  const w = ws()
  const e = w?.entries.find((x) => x.id === id)
  if (!w || !e) return
  const r = await send({ _tag: "DeleteEntry", id })
  if (r.ok) toast(`Deleted ${formatDuration(e.end - e.start)} on ${quote({ title: entryTitle(w, e) })}`, { action: undoAction })
}
