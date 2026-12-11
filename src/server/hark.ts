import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { Clock, Config, Effect, Layer, Option, Redacted, Schedule, Schema, Semaphore, Stream } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import type { Timer, Workspace } from "../shared/domain.ts"
import { Planner } from "./planner.ts"

/**
 * Mirrors the running timer as a Hark Live Activity on the phone.
 * Opt-in: WAYMARK_HARK=1 (set only by the live service) plus a harkctl config (token).
 * Hark failures are logged and never touch the planner.
 */

const KEY = "waymark-timer"
const TICK = "1 minute"

/** The harkctl config file. Other keys are ignored. */
const HarkConfig = Schema.Struct({ apiUrl: Schema.String, token: Schema.String })
const decodeConfig = Schema.decodeUnknownEffect(Schema.fromJsonString(HarkConfig))

const enabled = Config.String("WAYMARK_HARK").pipe(
  Config.withDefault("0"),
  Config.map((v) => v === "1"),
)

/** $HARK_CONFIG, else $XDG_CONFIG_HOME/hark/config.json (XDG_CONFIG_HOME defaults to ~/.config). */
const configPath = Config.all({
  explicit: Config.option(Config.String("HARK_CONFIG")),
  xdg: Config.String("XDG_CONFIG_HOME").pipe(Config.withDefault(join(homedir(), ".config"))),
}).pipe(Config.map(({ explicit, xdg }) => Option.getOrElse(explicit, () => join(xdg, "hark", "config.json"))))

/** The Hark credentials, or why the bridge stays off. */
const loadConfig = Effect.gen(function* () {
  if (!(yield* enabled)) return { off: "disabled" } as const
  const path = yield* configPath
  const text = yield* Effect.tryPromise(() => readFile(path, "utf8")).pipe(Effect.option)
  if (Option.isNone(text)) return { off: `cannot read ${path}` } as const
  return yield* decodeConfig(text.value).pipe(
    Effect.map(({ apiUrl, token }) => ({ apiUrl: apiUrl.replace(/\/$/, ""), token: Redacted.make(token) })),
    Effect.catchTag("SchemaError", (e) => Effect.succeed({ off: `${path} is not a Hark config: ${e.message}` } as const)),
  )
})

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

const bridge = Effect.gen(function* () {
  const config = yield* loadConfig
  if ("off" in config) return yield* Effect.logInfo("hark.off").pipe(Effect.annotateLogs({ reason: config.off }))
  const planner = yield* Planner.Service
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.mapRequest((req) =>
      req.pipe(HttpClientRequest.prependUrl(config.apiUrl), HttpClientRequest.bearerToken(config.token)),
    ),
  )

  /** One Hark API call; true on success. Failures are logged, never raised. */
  const call = (path: string, method: "POST" | "PATCH", body: unknown, quiet = false) =>
    Effect.gen(function* () {
      const req = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.bodyJsonUnsafe(body))
      const res = yield* client.execute(req)
      if (res.status < 200 || res.status >= 300) {
        const text = yield* res.text.pipe(Effect.orElseSucceed(() => ""))
        return yield* Effect.fail(`${method} ${path}: ${res.status} ${text}`.slice(0, 300))
      }
      return true
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((e) =>
        quiet
          ? Effect.succeed(false)
          : Effect.as(
              Effect.logWarning("hark.call_failed").pipe(
                Effect.annotateLogs({ error: typeof e === "string" ? e : e.message }),
              ),
              false,
            ),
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
        const props = timerActivity(ws, ws.timer, yield* Clock.currentTimeMillis)
        live = (live && (yield* call(`/api/agent/activities/${KEY}`, "PATCH", props, true))) || (yield* start(props))
      }),
    )

  yield* Effect.logInfo("hark.on")
  const sub = yield* planner.changes
  const first = yield* planner.workspace
  if (first.timer) yield* sync(first)
  else yield* remove
  const timerKey = (ws: Workspace) => (ws.timer ? `${ws.timer.taskId}@${ws.timer.start}` : null)
  // Only a timer start, stop or switch needs a sync; the tick below keeps the minutes current.
  yield* Stream.concat(Stream.make(first), Stream.fromSubscription(sub)).pipe(
    Stream.changesWith((a, b) => timerKey(a) === timerKey(b)),
    Stream.drop(1),
    Stream.runForEach(sync),
    Effect.forkScoped,
  )
  yield* Effect.flatMap(planner.workspace, (ws) => (ws.timer ? sync(ws) : Effect.void)).pipe(
    Effect.repeat(Schedule.spaced(TICK)),
    Effect.delay(TICK),
    Effect.forkScoped,
  )
})

/** Runs the bridge in the background for the life of the layer. Needs a Planner and an HttpClient. */
export const layer = Layer.effectDiscard(bridge)

export * as Hark from "./hark.ts"
