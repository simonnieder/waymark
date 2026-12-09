import AsyncStorage from "@react-native-async-storage/async-storage"
import { fetch } from "expo/fetch"
import { useEffect, useMemo, useSyncExternalStore } from "react"
import { AppState } from "react-native"
import type { Command, CommandResult } from "../../src/shared/commands.ts"
import type { Workspace } from "../../src/shared/domain.ts"
import { applyOptimistic } from "../../src/shared/optimistic.ts"
import { eventFrames, workspaceSnapshot } from "./protocol"

export const SERVER_KEY = "waymark.server"
const CACHE_KEY = "waymark.workspace"
export const defaultServer = process.env.EXPO_PUBLIC_WAYMARK_URL?.trim().replace(/\/$/, "") ?? ""

type View = { workspace: Workspace | null; confirmed: Workspace | null; stale: boolean; refreshing: boolean }
type Pending = { command: Command; key: number; revision?: number }
const networkError = {
  ok: false,
  error: { _tag: "NetworkError", message: "Couldn't confirm the change. Check your connection and refresh before retrying." },
} as const

export async function fetchWorkspace(url: string, range = "", signal?: AbortSignal) {
  const response = await fetch(url + "/api/workspace" + range, {
    signal: signal ?? AbortSignal.timeout(12_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return workspaceSnapshot(await response.json())
}

export class WorkspaceClient {
  private view: View = { workspace: null, confirmed: null, stale: true, refreshing: false }
  private pending: Pending[] = []
  private deferred: Workspace | null = null
  private inFlight = false
  private queue = Promise.resolve<unknown>(undefined)
  private listeners = new Set<() => void>()
  private sequence = 0
  private stream?: AbortController
  private active = false
  private disposed = false
  private range = ""

  constructor(private url: string) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = () => this.view

  private update(patch: Partial<View> = {}) {
    if (this.disposed) return
    const next = { ...this.view, ...patch }
    if (next.confirmed) {
      this.pending = this.pending.filter((item) => item.revision === undefined || item.revision > next.confirmed!.revision)
      next.workspace = this.pending.reduce((ws, item) => applyOptimistic(ws, item.command, item.key), next.confirmed)
    }
    this.view = next
    this.listeners.forEach((listener) => listener())
  }

  private accept(snapshot: Workspace) {
    if (this.disposed || snapshot.revision < (this.view.confirmed?.revision ?? -1)) return
    // Waymark can publish the command's snapshot before it sends the POST response.
    if (this.inFlight) {
      if (!this.deferred || snapshot.revision >= this.deferred.revision) this.deferred = snapshot
      return
    }
    this.update({ confirmed: snapshot, stale: false })
    void AsyncStorage.setItem(CACHE_KEY, JSON.stringify({ url: this.url, snapshot })).catch(console.warn)
  }

  loadCache = async () => {
    try {
      const raw = await AsyncStorage.getItem(CACHE_KEY)
      if (!raw || this.view.confirmed) return
      const cached = JSON.parse(raw)
      if (cached.url === this.url) this.update({ confirmed: workspaceSnapshot(cached.snapshot) })
    } catch (error) {
      console.warn("Couldn't read the Waymark cache", error)
    }
  }

  refresh = async (minimumRevision?: number) => {
    if (!this.url || this.disposed) return
    this.update({ refreshing: true })
    try {
      const ws = await fetchWorkspace(this.url, this.range)
      // A server restored from backup can return a workspace older than the local cache.
      if (this.view.stale && !this.inFlight && !this.pending.length &&
          ws.revision < (this.view.confirmed?.revision ?? -1)) this.update({ confirmed: null, workspace: null })
      this.accept(ws)
    } catch {
      if (minimumRevision === undefined || (this.view.confirmed?.revision ?? -1) < minimumRevision) {
        this.update({ stale: true })
      }
    } finally {
      this.update({ refreshing: false })
    }
  }

  showWeek = (from: string, to: string) => {
    const range = `?from=${from}&to=${to}`
    if (range === this.range) return
    this.range = range
    void this.refresh()
  }

  send = (command: Command): Promise<CommandResult> => {
    if (!this.url || this.view.stale) return Promise.resolve(networkError)
    const item: Pending = { command, key: ++this.sequence }
    this.pending.push(item)
    this.update()
    const result = this.queue.then(async () => {
      let response: CommandResult = networkError
      if (!this.disposed && !this.view.stale) {
        this.inFlight = true
        try {
          const res = await fetch(this.url + "/api/commands", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(command),
            signal: AbortSignal.timeout(12_000),
          })
          const body = await res.json() as CommandResult
          if ((body.ok && Number.isSafeInteger(body.revision)) || (!body.ok && body.error?.message)) response = body
        } catch {
          this.update({ stale: true })
        }
        this.inFlight = false
      }
      if (response.ok) item.revision = response.revision
      else this.pending = this.pending.filter((entry) => entry !== item)
      const snapshot = this.deferred
      this.deferred = null
      if (snapshot) this.accept(snapshot)
      else this.update()
      if (response.ok && response.revision > (this.view.confirmed?.revision ?? -1)) await this.refresh(response.revision)
      else if (response === networkError) void this.refresh()
      return response
    })
    this.queue = result
    return result
  }

  private async connect() {
    this.stream?.abort()
    if (!this.url || !this.active || this.disposed) return
    const controller = new AbortController()
    this.stream = controller
    let watchdog: ReturnType<typeof setTimeout>
    const alive = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => {
        this.update({ stale: true })
        void this.connect()
      }, 55_000)
    }
    alive()
    try {
      const response = await fetch(this.url + "/api/events", {
        headers: { accept: "text/event-stream" },
        signal: controller.signal,
      })
      if (!response.ok || !response.body) throw new Error("Can't open event stream")
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read()
        if (done || controller.signal.aborted) break
        const batch = eventFrames(buffer + decoder.decode(value, { stream: true }))
        buffer = batch.rest
        for (const { name, data } of batch.events) {
          if (name === "workspace") {
            this.accept(workspaceSnapshot(JSON.parse(data)))
            alive()
          } else if (name === "ping") alive()
        }
      }
    } catch {
      // GET and a new stream will recover a dropped connection.
    } finally {
      clearTimeout(watchdog!)
      if (!controller.signal.aborted) {
        this.update({ stale: true })
        setTimeout(() => {
          if (this.stream !== controller || !this.active || this.disposed) return
          void this.refresh()
          void this.connect()
        }, 3_000)
      }
    }
  }

  setActive = (active: boolean) => {
    this.active = active
    if (active) {
      void this.refresh()
      void this.connect()
    } else {
      this.stream?.abort()
      this.update({ stale: true })
    }
  }

  dispose = () => {
    this.disposed = true
    this.stream?.abort()
  }
}

export function useWorkspaceClient(url: string) {
  const client = useMemo(() => new WorkspaceClient(url), [url])
  const view = useSyncExternalStore(client.subscribe, client.getSnapshot)
  useEffect(() => {
    void client.loadCache()
    client.setActive(AppState.currentState === "active")
    const subscription = AppState.addEventListener("change", (status) => client.setActive(status === "active"))
    return () => {
      subscription.remove()
      client.dispose()
    }
  }, [client])
  return { ...view, client }
}
