import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { Effect, PubSub, Schedule, Semaphore } from "effect"
import type { Timer, Workspace } from "../shared/domain.ts"
import { Planner } from "./planner.ts"

/**
 * Mirrors the running timer as a Hark Live Activity on the phone.
 * Off unless a harkctl config (token) exists; set WAYMARK_HARK=0 to force off.
 * Hark failures are logged and never touch the planner.
 */

const KEY = "waymark-timer"
const TICK = "5 minutes"

interface HarkConfig {
  readonly apiUrl: string
  readonly token: string
}

const loadConfig = Effect.tryPromise(async (): Promise<HarkConfig | null> => {
  if (process.env.WAYMARK_HARK === "0") return null
  const path = process.env.HARK_CONFIG || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "hark", "config.json")
  const raw = JSON.parse(await readFile(path, "utf8"))
  return typeof raw.apiUrl === "string" && typeof raw.token === "string" ? { apiUrl: raw.apiUrl, token: raw.token } : null
}).pipe(Effect.orElseSucceed(() => null))

export function formatElapsed(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60000))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`
}

const clockTime = (t: number) =>
  new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })

/** The Live Activity props for a running timer. */
export function timerActivity(ws: Workspace, timer: Timer, now: number) {
  const task = ws.tasks.find((t) => t.id === timer.taskId)
  const aim = task?.questId ? ws.quests.find((q) => q.id === task.questId) : undefined
  const elapsed = now - timer.start
  const estimate = task?.durationMinutes ? task.durationMinutes * 60000 : null
  const left = estimate !== null ? estimate - elapsed : null
  const detail = [
    `since ${clockTime(timer.start)}`,
    left === null ? null : left >= 0 ? `${formatElapsed(left)} left` : `${formatElapsed(-left)} over`,
  ]
    .filter(Boolean)
    .join(" · ")
  return {
    title: aim?.title ?? "Other",
    status: `${task?.title || "Timer"} · ${formatElapsed(elapsed)}`,
    detail,
    ...(estimate !== null ? { progress: Math.min(1, elapsed / estimate), style: "ring" } : {}),
    ...(aim && /^#[0-9a-f]{6}$/i.test(aim.color) ? { accentColor: aim.color.toLowerCase() } : {}),
  }
}

const sameTimer = (a: Timer | null, b: Timer | null) => a?.taskId === b?.taskId && a?.start === b?.start

export const harkBridge = Effect.gen(function* () {
  const config = yield* loadConfig
  if (!config) return yield* Effect.logInfo("Hark: no config, Live Activity off")
  const planner = yield* Planner

  const call = (path: string, method: string, body: unknown) =>
    Effect.tryPromise(async () => {
      const res = await fetch(`${config.apiUrl.replace(/\/$/, "")}${path}`, {
        method,
        headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text().catch(() => "")}`.slice(0, 300))
    }).pipe(Effect.catch((e) => Effect.logWarning(`Hark: ${e.cause instanceof Error ? e.cause.message : String(e)}`)))

  let shown: Timer | null = null
  const lock = yield* Semaphore.make(1)

  /** Bring the phone in line with the workspace. `tick` refreshes the elapsed time. */
  const sync = (ws: Workspace, tick: boolean) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const now = Date.now()
        const timer = ws.timer
        if (!timer) {
          if (shown) {
            shown = null
            yield* call(`/api/agent/activities/${KEY}/end`, "POST", { status: "Stopped", dismissAfterSeconds: 60 })
          }
          return
        }
        const props = timerActivity(ws, timer, now)
        if (!sameTimer(shown, timer)) {
          shown = timer
          yield* call("/api/agent/activities", "POST", { ...props, key: KEY, replace: true, expiresInSeconds: 8 * 3600 })
        } else if (tick) {
          yield* call(`/api/agent/activities/${KEY}`, "PATCH", props)
        }
      }),
    )

  yield* Effect.logInfo("Hark: Live Activity on")
  const sub = yield* planner.changes
  yield* sync(yield* planner.workspace, false)
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      while (true) yield* sync(yield* PubSub.take(sub), false)
    }),
  )
  yield* Effect.forkScoped(
    Effect.flatMap(planner.workspace, (ws) => (ws.timer ? sync(ws, true) : Effect.void)).pipe(
      Effect.delay(TICK),
      Effect.repeat(Schedule.forever),
    ),
  )
})
