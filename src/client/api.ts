import type { Command, CommandResult } from "../shared/commands.ts"
import type { Entry, Quest, Task, Workspace } from "../shared/domain.ts"
import { addDays, startOfWeek, toDay } from "../shared/dates.ts"
import { timerStart } from "../shared/entries.ts"
import { liveGoals } from "../shared/review.ts"
import { createStore, useStore } from "./lib/createStore.ts"
import { toast } from "./ui.ts"
import { noteSnapshot, sendFinished, sendStarted } from "./lib/activity.ts"
import { landedAdds, placeInList } from "./lib/order.ts"

/**
 * Client data layer.
 *
 * `server` is the newest snapshot we have seen (SSE or GET). Commands that we can
 * predict are kept in `pending` and replayed on top of the snapshot so toggles and
 * drags feel instant; each one is dropped once a snapshot at or past the revision
 * the server answered with arrives. The server snapshot is always the truth.
 */

export type Conn = "connecting" | "open" | "closed"
export interface Range {
  from: string
  to: string
}

interface Pending {
  seq: number
  cmd: Command
  rev: number | null
}

interface DataState {
  view: Workspace | null
  conn: Conn
  loadError: string | null
}

export const data = createStore<DataState>({ view: null, conn: "connecting", loadError: null })

let server: Workspace | null = null
let pending: Pending[] = []
let seq = 0

const defaultRange = (): Range => ({ from: addDays(toDay(), -7), to: addDays(toDay(), 60) })
let range: Range = defaultRange()
const isDefaultRange = () => {
  const d = defaultRange()
  return range.from === d.from && range.to === d.to
}

function recompute() {
  const view = server ? pending.reduce((ws, p) => applyOptimistic(ws, p.cmd, p.seq), server) : null
  data.set((s) => ({ ...s, view }))
}

function accept(ws: Workspace) {
  if (server && ws.revision < server.revision) return
  const prev = server
  server = ws
  noteSnapshot(prev, ws)
  // An add whose answer hasn't come back yet may already be in this snapshot: stop drawing its
  // optimistic copy, or the list briefly shows the task twice.
  const waiting = pending.map((p) => (p.rev === null ? p.cmd : null))
  for (const i of landedAdds(prev?.tasks ?? null, ws.tasks, waiting)) pending[i].rev = ws.revision
  pending = pending.filter((p) => p.rev === null || p.rev > ws.revision)
  recompute()
}

let fetchSeq = 0
async function fetchWorkspace(): Promise<void> {
  const mine = ++fetchSeq
  try {
    const res = await fetch(`/api/workspace?from=${range.from}&to=${range.to}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const ws = (await res.json()) as Workspace
    if (mine !== fetchSeq && server && ws.revision <= server.revision) return
    accept(ws)
    data.set((s) => ({ ...s, loadError: null }))
  } catch (e) {
    if (!server) data.set((s) => ({ ...s, loadError: String(e instanceof Error ? e.message : e) }))
  }
}

let rangeTimer: number | undefined
function scheduleFetch(delay = 60) {
  window.clearTimeout(rangeTimer)
  rangeTimer = window.setTimeout(fetchWorkspace, delay)
}

/** Make sure recurring copies are materialized for [from, to]. Widens the loaded window if needed. */
export function ensureRange(from: string, to: string) {
  if (from >= range.from && to <= range.to) return
  range = { from: from < range.from ? addDays(from, -14) : range.from, to: to > range.to ? addDays(to, 30) : range.to }
  scheduleFetch(0)
}

// ---- SSE -------------------------------------------------------------------

let es: EventSource | null = null
let retry = 0
let watchdog = 0
/** The server pings every 25 s. A proxy can keep a dead stream "open", so silence means reconnect. */
function alive() {
  window.clearTimeout(watchdog)
  watchdog = window.setTimeout(() => {
    data.set((s) => ({ ...s, conn: "closed" }))
    connect()
  }, 60_000)
}
function connect() {
  es?.close()
  alive()
  data.set((s) => ({ ...s, conn: s.conn === "open" ? "closed" : s.conn }))
  es = new EventSource(`/api/events?from=${range.from}&to=${range.to}`)
  es.addEventListener("ping", alive)
  es.addEventListener("open", () => {
    retry = 0
    alive()
    data.set((s) => ({ ...s, conn: "open" }))
  })
  es.addEventListener("workspace", (ev) => {
    retry = 0
    alive()
    data.set((s) => (s.conn === "open" ? s : { ...s, conn: "open" }))
    let ws: Workspace
    try {
      ws = JSON.parse((ev as MessageEvent<string>).data) as Workspace
    } catch {
      return
    }
    // The stream carries the default window. If we widened it, re-read our window instead
    // so far-off recurring copies don't blink out.
    if (isDefaultRange()) accept(ws)
    else if (!server || ws.revision > server.revision || pending.length) scheduleFetch()
  })
  es.addEventListener("error", () => {
    window.clearTimeout(watchdog)
    es?.close()
    es = null
    data.set((s) => ({ ...s, conn: "closed" }))
    const wait = Math.min(15000, 500 * 2 ** retry++)
    window.setTimeout(connect, wait)
  })
}

let started = false
export function start() {
  if (started) return
  started = true
  void fetchWorkspace()
  connect()
  // Day rollover: keep the default window centered on today.
  let today = toDay()
  window.setInterval(() => {
    if (toDay() !== today) {
      today = toDay()
      const d = defaultRange()
      range = { from: d.from < range.from ? d.from : range.from, to: d.to > range.to ? d.to : range.to }
      scheduleFetch(0)
    }
  }, 60000)
}

// ---- Commands --------------------------------------------------------------

export async function send(cmd: Command): Promise<CommandResult> {
  const p: Pending | null = isOptimistic(cmd) ? { seq: ++seq, cmd, rev: null } : null
  if (p) {
    pending.push(p)
    recompute()
  }
  let result: CommandResult
  sendStarted()
  try {
    const res = await fetch("/api/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cmd),
    })
    result = (await res.json()) as CommandResult
  } catch (e) {
    result = { ok: false, error: { _tag: "NetworkError", message: "Couldn't reach the server" } }
  }
  sendFinished(cmd, result)
  if (result.ok) {
    if (p) p.rev = result.revision
    if (!server || server.revision < result.revision) {
      // SSE normally delivers the new snapshot; fall back to a fetch if it doesn't.
      window.setTimeout(() => {
        if (!server || server.revision < result.revision!) void fetchWorkspace()
      }, data.get().conn === "open" ? 1200 : 0)
    }
    if (p && server && server.revision >= result.revision) {
      pending = pending.filter((x) => x !== p)
      recompute()
    }
  } else {
    if (p) {
      pending = pending.filter((x) => x !== p)
      recompute()
    }
    toast(result.error.message || "Something went wrong", { tone: "error" })
  }
  return result
}

export const undo = () => send({ _tag: "Undo" })

// ---- Hooks -----------------------------------------------------------------

export const useWorkspace = () => useStore(data, (s) => s.view)
export const useConn = () => useStore(data, (s) => s.conn)
export const useLoadError = () => useStore(data, (s) => s.loadError)

// ---- Optimistic application ------------------------------------------------

const OPTIMISTIC = new Set<Command["_tag"]>([
  "AddTask",
  "UpdateTask",
  "SetTaskDone",
  "MoveTask",
  "DeleteTask",
  "UpdateQuest",
  "ReorderQuests",
  "StartTimer",
  "StopTimer",
  "LogTime",
  "UpdateEntry",
  "DeleteEntry",
  "SetReflection",
  "SetWeekReview",
  "UpdateSettings",
])

function isOptimistic(cmd: Command) {
  if (cmd._tag === "DeleteTask" && cmd.scope && cmd.scope !== "this") return false
  return OPTIMISTIC.has(cmd._tag)
}

/** Order for a task placed into `day`, renumbering that list like the server does when it must. */
function place(ws: Workspace, day: string | null, opts: { beforeId?: string | null; top?: boolean; except?: string }) {
  const { order, renumber } = placeInList(ws.tasks, day, opts)
  const tasks = renumber ? ws.tasks.map((t) => (renumber.has(t.id) ? { ...t, order: renumber.get(t.id)! } : t)) : ws.tasks
  return { order, tasks }
}

function patchTask(ws: Workspace, id: string, f: (t: Task) => Task): Workspace {
  return { ...ws, tasks: ws.tasks.map((t) => (t.id === id ? f(t) : t)) }
}

function applyOptimistic(ws: Workspace, cmd: Command, key: number): Workspace {
  switch (cmd._tag) {
    case "AddTask": {
      // As on the server: with only a beforeId, the task joins that task's list.
      const day = cmd.day === undefined && cmd.beforeId ? (ws.tasks.find((t) => t.id === cmd.beforeId)?.day ?? null) : (cmd.day ?? null)
      const at = place(ws, day, { beforeId: cmd.beforeId, top: ws.settings.newTaskPosition === "top" })
      const task: Task = {
        id: `pending-${key}-${cmd.title}`,
        title: cmd.title,
        notes: cmd.notes ?? "",
        questId: cmd.questId ?? null,
        day,
        startMinute: cmd.startMinute ?? null,
        durationMinutes: cmd.durationMinutes ?? null,
        done: false,
        doneAt: null,
        order: at.order,
        createdAt: Date.now(),
        seriesId: null,
      }
      return { ...ws, tasks: [...at.tasks, task] }
    }
    case "UpdateTask":
      return patchTask(ws, cmd.id, (t) => {
        const n: { -readonly [K in keyof Task]: Task[K] } = { ...t }
        if (cmd.title !== undefined) n.title = cmd.title
        if (cmd.notes !== undefined) n.notes = cmd.notes
        if (cmd.questId !== undefined) n.questId = cmd.questId
        if (cmd.day !== undefined && cmd.day !== t.day) {
          n.day = cmd.day
          n.order = placeInList(ws.tasks, cmd.day, { except: t.id }).order
        }
        if (cmd.startMinute !== undefined) n.startMinute = cmd.startMinute
        if (cmd.durationMinutes !== undefined) n.durationMinutes = cmd.durationMinutes
        return n
      })
    case "SetTaskDone":
      return patchTask(ws, cmd.id, (t) => ({ ...t, done: cmd.done, doneAt: cmd.done ? Date.now() : null }))
    case "MoveTask": {
      const at = place(ws, cmd.day, { beforeId: cmd.beforeId, except: cmd.id })
      return patchTask({ ...ws, tasks: at.tasks }, cmd.id, (t) => ({
        ...t,
        day: cmd.day,
        order: at.order,
        startMinute: cmd.day === null ? null : t.startMinute,
      }))
    }
    case "DeleteTask":
      return {
        ...ws,
        tasks: ws.tasks.filter((t) => t.id !== cmd.id),
        timer: ws.timer?.taskId === cmd.id ? null : ws.timer,
      }
    case "UpdateQuest":
      return {
        ...ws,
        quests: ws.quests.map((q): Quest => {
          if (q.id !== cmd.id) return q
          return {
            ...q,
            title: cmd.title ?? q.title,
            description: cmd.description ?? q.description,
            color: cmd.color ?? q.color,
            icon: cmd.icon ?? q.icon,
            status: cmd.status ?? q.status,
            completedAt: cmd.status === "completed" ? Date.now() : cmd.status === "active" ? null : q.completedAt,
            weeklyGoalHours: cmd.weeklyGoalHours === undefined ? q.weeklyGoalHours : cmd.weeklyGoalHours || null,
          }
        }),
      }
    case "ReorderQuests":
      return {
        ...ws,
        quests: ws.quests.map((q) => {
          const i = cmd.ids.indexOf(q.id)
          return i >= 0 ? { ...q, order: i } : q
        }),
      }
    case "StartTimer": {
      const stopped = ws.timer ? stopEntry(ws) : null
      const logged = stopped ? [...ws.entries, stopped] : ws.entries
      const from = timerStart(logged, cmd.taskId, Date.now())
      return {
        ...ws,
        entries: from.continues ? logged.filter((e) => e.id !== from.continues) : logged,
        timer: { taskId: cmd.taskId, start: from.start },
      }
    }
    case "StopTimer": {
      const stopped = ws.timer ? stopEntry(ws) : null
      return { ...ws, entries: stopped ? [...ws.entries, stopped] : ws.entries, timer: null }
    }
    case "UpdateEntry":
      return {
        ...ws,
        entries: ws.entries.map((e): Entry => {
          if (e.id !== cmd.id) return e
          return {
            ...e,
            taskId: cmd.taskId !== undefined ? cmd.taskId : e.taskId,
            questId: cmd.questId !== undefined ? cmd.questId : e.questId,
            title: cmd.title ?? e.title,
            start: cmd.start ?? e.start,
            end: cmd.end ?? e.end,
          }
        }),
      }
    case "DeleteEntry":
      return { ...ws, entries: ws.entries.filter((e) => e.id !== cmd.id) }
    case "LogTime": {
      const task = cmd.taskId ? ws.tasks.find((t) => t.id === cmd.taskId) : undefined
      const entry: Entry = {
        id: `pending-entry-log-${cmd.start}-${cmd.end}`,
        taskId: task?.id ?? null,
        questId: cmd.questId !== undefined ? cmd.questId : (task?.questId ?? null),
        title: cmd.title?.trim() || task?.title || "Time block",
        start: cmd.start,
        end: cmd.end,
      }
      return { ...ws, entries: [...ws.entries, entry] }
    }
    case "SetReflection":
      return { ...ws, reflections: { ...ws.reflections, [cmd.day]: cmd.text } }
    case "SetWeekReview": {
      const week = startOfWeek(cmd.weekStart)
      const prev = week === startOfWeek(toDay()) ? undefined : ws.reviews?.[week]
      const reviews = { ...ws.reviews }
      if (!cmd.text.trim() && !cmd.focusAimIds.length) delete reviews[week]
      else reviews[week] = { text: cmd.text, focusAimIds: cmd.focusAimIds, updatedAt: Date.now(), target: prev?.target ?? ws.settings.weeklyTargetHours, goals: prev?.goals ?? liveGoals(ws.quests) }
      return { ...ws, reviews }
    }
    case "UpdateSettings": {
      const patch = Object.fromEntries(Object.entries(cmd.patch).filter(([, v]) => v !== undefined))
      return { ...ws, settings: { ...ws.settings, ...patch } }
    }
    default:
      return ws
  }
}

function stopEntry(ws: Workspace): Entry | null {
  const timer = ws.timer
  if (!timer) return null
  const task = ws.tasks.find((t) => t.id === timer.taskId)
  return {
    id: `pending-entry-${timer.start}`,
    taskId: timer.taskId,
    questId: task?.questId ?? null,
    title: task?.title ?? "",
    start: timer.start,
    end: Date.now(),
  }
}

export const isPendingId = (id: string) => id.startsWith("pending-")
