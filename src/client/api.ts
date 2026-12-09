import type { Command, CommandResult } from "../shared/commands.ts"
import type { Workspace } from "../shared/domain.ts"
import { addDays, toDay } from "../shared/dates.ts"
import { widenRange } from "./lib/range.ts"
import { applyOptimistic, isOptimistic } from "../shared/optimistic.ts"
import { createStore, useStore } from "./lib/createStore.ts"
import { toast } from "./ui.ts"
import { noteSnapshot, sendFinished, sendStarted } from "./lib/activity.ts"
import { landedAdds } from "../shared/order.ts"

export { isPendingId } from "../shared/optimistic.ts"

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
  range = widenRange(range, from, to)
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
