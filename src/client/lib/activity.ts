import type { Command, CommandResult } from "../../shared/commands.ts"
import type { Task, Workspace } from "../../shared/domain.ts"
import { relativeDay, toDay } from "../../shared/dates.ts"
import { AIM } from "../words.ts"
import { createStore } from "./createStore.ts"

/**
 * "Agent activity": the server has no activity feed, so we diff consecutive
 * snapshots and describe the last change that didn't come from this tab
 * (an MCP agent, the HTTP API, another window, or the server's own rollover).
 *
 * A change is ours when its revision was returned by one of our POSTs. SSE can
 * deliver a snapshot before our POST resolves, so snapshots are queued while a
 * request is in flight and judged once all of them have answered.
 */

export interface Activity {
  who: string
  text: string
  at: number
  taskIds: string[]
}

export const activity = createStore<Activity | null>(null)

let inflight = 0
const ownRevs = new Set<number>()
const ownIds = new Set<string>()
let queue: Array<[Workspace, Workspace]> = []

export const sendStarted = () => void inflight++

export function sendFinished(cmd: Command, result: CommandResult) {
  inflight = Math.max(0, inflight - 1)
  if (result.ok) {
    ownRevs.add(result.revision)
    if (result.createdId) ownIds.add(result.createdId)
  }
  for (const k of ["id", "taskId"] as const) {
    const v = (cmd as Record<string, unknown>)[k]
    if (typeof v === "string") ownIds.add(v)
  }
  flush()
}

export function noteSnapshot(prev: Workspace | null, next: Workspace) {
  if (!prev || next.revision <= prev.revision) return
  queue.push([prev, next])
  flush()
}

function flush() {
  if (inflight > 0 || queue.length === 0) return
  const pairs = queue
  queue = []
  for (const [prev, next] of pairs) {
    let foreign = false
    for (let r = prev.revision + 1; r <= next.revision; r++) if (!ownRevs.has(r)) foreign = true
    if (foreign) describe(prev, next)
  }
  const last = pairs[pairs.length - 1][1].revision
  for (const r of ownRevs) if (r <= last) ownRevs.delete(r)
  ownIds.clear()
}

const q = (t: { title: string }) => `“${t.title.length > 48 ? `${t.title.slice(0, 47)}…` : t.title}”`
const where = (day: string | null) => (day === null ? `later` : relativeDay(day).replace(/^[A-Z]/, (c) => c.toLowerCase()))

function describe(prev: Workspace, next: Workspace) {
  const today = toDay()
  const before = new Map(prev.tasks.map((t) => [t.id, t]))
  const after = new Set(next.tasks.map((t) => t.id))
  const events: { who: string; text: string; id: string }[] = []
  const agent = "Agent"
  for (const t of next.tasks) {
    if (ownIds.has(t.id)) continue
    const p = before.get(t.id)
    if (!p) {
      if (t.seriesId) continue // a materialized recurring copy, not news
      events.push({ who: agent, text: `added ${q(t)} to ${where(t.day)}`, id: t.id })
    } else if (!p.done && t.done) events.push({ who: agent, text: `completed ${q(t)}`, id: t.id })
    else if (p.done && !t.done) events.push({ who: agent, text: `reopened ${q(t)}`, id: t.id })
    else if (p.day !== t.day) {
      if (p.day && p.day < today && t.day === today) events.push({ who: "Waymark", text: `carried ${q(t)} over to today`, id: t.id })
      else events.push({ who: agent, text: `moved ${q(t)} to ${where(t.day)}`, id: t.id })
    } else if (p.title !== t.title) events.push({ who: agent, text: `renamed ${q(p)} to ${q(t)}`, id: t.id })
    else if (p.questId !== t.questId) events.push({ who: agent, text: `changed the ${AIM.one} of ${q(t)}`, id: t.id })
  }
  for (const p of prev.tasks) {
    if (!after.has(p.id) && !ownIds.has(p.id) && !p.seriesId) events.push({ who: agent, text: `deleted ${q(p)}`, id: p.id })
  }
  if (!prev.timer && next.timer) {
    const t: Task | undefined = next.tasks.find((x) => x.id === next.timer!.taskId)
    if (t && !ownIds.has(t.id)) events.push({ who: agent, text: `started the timer on ${q(t)}`, id: t.id })
  }
  if (events.length === 0) return
  const head = events[0]
  const text = events.length > 1 ? `${head.text}, and ${events.length - 1} more change${events.length > 2 ? "s" : ""}` : head.text
  activity.set({ who: head.who, text, at: Date.now(), taskIds: events.map((e) => e.id) })
}
