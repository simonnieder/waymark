import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { Effect, PubSub, Schedule, Semaphore } from "effect"
import type { Timer, Workspace } from "../shared/domain.ts"
import { Planner } from "./planner.ts"

/**
 * Mirrors the running timer as a Hark Live Activity on the phone.
 * Opt-in: WAYMARK_HARK=1 (set only by the live service) plus a harkctl config (token).
 * Hark failures are logged and never touch the planner.
 */

const KEY = "waymark-timer"
const TICK = "1 minute"

interface HarkConfig {
  readonly apiUrl: string
  readonly token: string
}

const loadConfig = Effect.tryPromise(async (): Promise<HarkConfig | null> => {
  if (process.env.WAYMARK_HARK !== "1") return null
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

/** The Live Activity props for a running timer: task, hours and minutes, aim and plan. */
export function timerActivity(ws: Workspace, timer: Timer, now: number) {
  const task = ws.tasks.find((t) => t.id === timer.taskId)
  const aim = task?.questId ? ws.quests.find((q) => q.id === task.questId) : undefined
  const elapsed = now - timer.start
  const estimate = task?.durationMinutes ? task.durationMinutes * 60000 : null
  const left = estimate !== null ? estimate - elapsed : null
  const detail = [
    aim?.title ?? "other",
    `since ${clockTime(timer.start)}`,
    left === null ? null : left >= 0 ? `${formatElapsed(left)} left` : `${formatElapsed(-left)} over`,
  ]
    .filter(Boolean)
    .join(" · ")
  return {
    title: task?.title || "Timer",
    status: formatElapsed(elapsed),
    detail,
    style: "standard",
    ...(aim && /^#[0-9a-f]{6}$/i.test(aim.color) ? { accentColor: aim.color.toLowerCase() } : {}),
  }
}

export const harkBridge = Effect.gen(function* () {
  const config = yield* loadConfig
  if (!config) return yield* Effect.logInfo("Hark: no config, Live Activity off")
  const planner = yield* Planner.Service

  /** One Hark API call; true on success. Failures are logged, never raised. */
  const call = (path: string, method: string, body: unknown, quiet = false) =>
    Effect.tryPromise(async () => {
      const res = await fetch(`${config.apiUrl.replace(/\/$/, "")}${path}`, {
        method,
        headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      })
      if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text().catch(() => "")}`.slice(0, 300))
      return true
    }).pipe(
      Effect.catch((e) =>
        quiet ? Effect.succeed(false) : Effect.as(Effect.logWarning(`Hark: ${e.cause instanceof Error ? e.cause.message : String(e)}`), false),
      ),
    )

  /** End and remove from the lock screen right away (a lingering "ended" card looks like a second timer). */
  const remove = call(`/api/agent/activities/${KEY}/end`, "POST", { dismissAfterSeconds: 0 }, true)
  const start = (props: object) =>
    Effect.andThen(remove, call("/api/agent/activities", "POST", { ...props, key: KEY, expiresInSeconds: 8 * 3600 }))

  /** Whether an activity is live on the phone. One card at most: switches update it in place. */
  let live = false
  const lock = yield* Semaphore.make(1)

  const sync = (ws: Workspace) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        if (!ws.timer) {
          if (live) {
            live = false
            yield* remove
          }
          return
        }
        const props = timerActivity(ws, ws.timer, Date.now())
        live = (live && (yield* call(`/api/agent/activities/${KEY}`, "PATCH", props, true))) || (yield* start(props))
      }),
    )

  yield* Effect.logInfo("Hark: Live Activity on")
  const sub = yield* planner.changes
  let lastTimer: string | null = null
  const timerKey = (ws: Workspace) => (ws.timer ? `${ws.timer.taskId}@${ws.timer.start}` : null)
  const first = yield* planner.workspace
  lastTimer = timerKey(first)
  if (first.timer) yield* sync(first)
  else yield* remove
  yield* Effect.forkScoped(
    Effect.gen(function* () {
      while (true) {
        const ws = yield* PubSub.take(sub)
        if (timerKey(ws) === lastTimer) continue
        lastTimer = timerKey(ws)
        yield* sync(ws)
      }
    }),
  )
  yield* Effect.forkScoped(
    Effect.flatMap(planner.workspace, (ws) => (ws.timer ? sync(ws) : Effect.void)).pipe(
      Effect.delay(TICK),
      Effect.repeat(Schedule.forever),
    ),
  )
})
