import type { Command } from "./commands.ts"
import type { Entry, Quest, Task, Workspace } from "./domain.ts"
import { startOfWeek, toDay } from "./dates.ts"
import { timerStart } from "./entries.ts"
import { liveGoals, mergeWeekReview } from "./review.ts"
import { placeInList } from "./order.ts"

const OPTIMISTIC = new Set<Command["_tag"]>([
  "AddTask",
  "UpdateTask",
  "SetTaskDone",
  "MoveTask",
  "DeleteTask",
  "UpdateQuest",
  "ReorderQuests",
  "StartTimer",
  "SetTimerStart",
  "StopTimer",
  "LogTime",
  "UpdateEntry",
  "DeleteEntry",
  "SetReflection",
  "SetWeekReview",
  "UpdateSettings",
])

export function isOptimistic(cmd: Command) {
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

export function applyOptimistic(ws: Workspace, cmd: Command, key: number): Workspace {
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
        // A backlog task has no time of day (the server drops it too).
        startMinute: day ? (cmd.startMinute ?? null) : null,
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
        if (n.day === null) n.startMinute = null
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
    case "SetTimerStart":
      return ws.timer ? { ...ws, timer: { ...ws.timer, start: Math.min(cmd.start, Date.now()) } } : ws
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
      const next = mergeWeekReview(ws.reviews?.[week], cmd)
      if (!next.text.trim() && !next.focusAimIds.length) delete reviews[week]
      else reviews[week] = { text: next.text, focusAimIds: next.focusAimIds, updatedAt: Date.now(), target: prev?.target ?? ws.settings.weeklyTargetHours, goals: prev?.goals ?? liveGoals(ws.quests) }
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
