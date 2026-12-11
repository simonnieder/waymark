import type { Command, CommandResult } from "../shared/commands.ts"
import type { Workspace } from "../shared/domain.ts"
import { addDays, toDay } from "../shared/dates.ts"
import { widenRange } from "./lib/range.ts"
import { createStore, useStore } from "./lib/createStore.ts"
import { toast } from "./ui.ts"
import { noteSnapshot, sendFinished, sendStarted } from "./lib/activity.ts"
import { makeSync } from "./lib/sync.ts"

export { isPendingId } from "../shared/optimistic.ts"

/**
 * Client data layer: fetch, SSE and commands around the pure sync state in lib/sync.ts.
 */

export type Conn = "connecting" | "open" | "closed"
export interface Range {
  from: string
  to: string
}

interface DataState {
  view: Workspace | null
  conn: Conn
  loadError: string | null
}

export const data = createStore<DataState>({ view: null, conn: "connecting", loadError: null })

const sync = makeSync()

const defaultRange = (): Range => ({ from: addDays(toDay(), -7), to: addDays(toDay(), 60) })
let range: Range = defaultRange()
const isDefaultRange = () => {
  const d = defaultRange()
  return range.from === d.from && range.to === d.to
}

function recompute() {
  const view = sync.view()
  data.set((s) => ({ ...s, view }))
}

function accept(ws: Workspace) {
  const prev = sync.accept(ws)
  if (prev === false) return
  noteSnapshot(prev, ws)
  recompute()
}

let fetchSeq = 0
async function fetchWorkspace(): Promise<void> {
  const mine = ++fetchSeq
  try {
    const res = await fetch(`/api/workspace?from=${range.from}&to=${range.to}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const ws = (await res.json()) as Workspace
    if (mine !== fetchSeq && sync.server && ws.revision <= sync.server.revision) return
    accept(ws)
    data.set((s) => ({ ...s, loadError: null }))
  } catch (e) {
    if (!sync.server) data.set((s) => ({ ...s, loadError: String(e instanceof Error ? e.message : e) }))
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
    else if (!sync.server || ws.revision > sync.server.revision || sync.pending.length) scheduleFetch()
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
  const p = sync.begin(cmd)
  if (p) recompute()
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
  sync.settle(p, result)
  if (p) recompute()
  if (result.ok) {
    const server = sync.server
    if (!server || server.revision < result.revision) {
      // SSE normally delivers the new snapshot; fall back to a fetch if it doesn't.
      window.setTimeout(() => {
        if (!sync.server || sync.server.revision < result.revision!) void fetchWorkspace()
      }, data.get().conn === "open" ? 1200 : 0)
    }
  } else {
    toast(result.error.message || "Something went wrong", { tone: "error" })
  }
  return result
}

export const undo = () => send({ _tag: "Undo" })

// ---- Hooks -----------------------------------------------------------------

export const useWorkspace = () => useStore(data, (s) => s.view)
export const useConn = () => useStore(data, (s) => s.conn)
export const useLoadError = () => useStore(data, (s) => s.loadError)
