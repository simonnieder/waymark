import { Clock, Context, Effect, Layer, PubSub, Schedule, Schema, SynchronizedRef } from "effect"
import type * as Scope from "effect/Scope"
import { Command } from "../shared/commands.ts"
import { addDays, diffDays, startOfWeek } from "../shared/dates.ts"
import type { Task, Workspace } from "../shared/domain.ts"
import { DecodeError, NothingToUndo, type PlannerError, StorageError } from "./errors.ts"
import * as Q from "./queries.ts"
import { applyCommand, cloneDraft, defaultWindow, makeCtx, materialize, randomId, rollover, UNDO_LIMIT } from "./reducer.ts"
import { seedWorkspace } from "./seed.ts"
import { WorkspaceStore } from "./store.ts"

export interface CommandOk {
  readonly revision: number
  readonly createdId?: string
}

/** The longest range a single read may materialize, to keep a bad query cheap. */
const MAX_RANGE_DAYS = 400

export interface Interface {
  /** Apply a command; commits, persists and broadcasts on success. */
  readonly execute: (command: Command) => Effect.Effect<CommandOk, PlannerError>
  /** Decode unknown JSON as a Command, then execute it. */
  readonly executeUnknown: (input: unknown) => Effect.Effect<CommandOk, PlannerError | DecodeError>
  /** Current snapshot. */
  readonly workspace: Effect.Effect<Workspace>
  /**
   * Ensure recurring copies exist for [from, to] (plus the default window) and
   * roll unfinished past tasks over to today. Commits only if something changed.
   */
  readonly materialize: (from?: string, to?: string) => Effect.Effect<Workspace, StorageError>
  /** Every committed workspace, in order. Subscribe before reading the snapshot to miss nothing. */
  readonly changes: Effect.Effect<PubSub.Subscription<Workspace>, never, Scope.Scope>
  readonly tasksForDay: (day: string) => Effect.Effect<Task[]>
  readonly tasksInRange: (from: string, to: string) => Effect.Effect<Task[]>
  readonly backlog: Effect.Effect<Task[]>
  readonly filterTasks: (filter: Q.TaskFilter) => Effect.Effect<Task[]>
  readonly hoursSummary: (from: string, to: string) => Effect.Effect<Q.HoursSummary>
  readonly day: (day: string) => Effect.Effect<Q.DayView, StorageError>
  readonly dayReview: (day: string) => Effect.Effect<Q.DayReview, StorageError>
  readonly weekReview: (day: string) => Effect.Effect<Q.WeekReview, StorageError>
  readonly overview: Effect.Effect<Q.Overview, StorageError>
  /** Current time and local day, from the Effect Clock (so tests can control it). */
  readonly now: Effect.Effect<{ now: number; today: string }>
}

interface State {
  readonly ws: Workspace
  /** Previous snapshots, newest last. */
  readonly undo: ReadonlyArray<Workspace>
}

const decodeCommand = Schema.decodeUnknownEffect(Command)

export class Service extends Context.Service<Service, Interface>()("@waymark/Planner") {}

export interface Options {
  readonly newId?: () => string
  /** Re-materialize the default window on this schedule (default hourly; set false in tests). */
  readonly refresh?: boolean
}

export const make = (options: Options = {}) =>
  Effect.gen(function* () {
    const store = yield* WorkspaceStore.Service
    const newId = options.newId ?? randomId
    const ctxNow = Effect.map(Clock.currentTimeMillis, (now) => makeCtx(now, newId))

    const initial = yield* Effect.gen(function* () {
      const loaded = yield* store.load
      if (loaded) return loaded
      const seeded = seedWorkspace(yield* ctxNow)
      yield* store.save(seeded)
      return seeded
    })

    const ref = yield* SynchronizedRef.make<State>({ ws: initial, undo: [] })
    const pubsub = yield* PubSub.sliding<Workspace>(64)
    yield* Effect.addFinalizer(() => PubSub.shutdown(pubsub))

    /** Persist and broadcast a new workspace while holding the lock. */
    const commit = (next: Workspace) => Effect.andThen(store.save(next), PubSub.publish(pubsub, next))

    const execute = Effect.fn("Planner.execute")(function* (command: Command): Effect.fn.Return<CommandOk, PlannerError> {
      return yield* SynchronizedRef.modifyEffect(ref, (state) =>
        Effect.gen(function* () {
          if (command._tag === "Undo") {
            const prev = state.undo[state.undo.length - 1]
            if (!prev) return yield* Effect.fail(NothingToUndo.make())
            // The snapshot may predate a day change: roll it forward too.
            const ctx = yield* ctxNow
            const draft = cloneDraft(prev)
            rollover(draft, ctx)
            draft.revision = state.ws.revision + 1
            const restored = draft as Workspace
            yield* commit(restored)
            return [{ revision: restored.revision }, { ws: restored, undo: state.undo.slice(0, -1) }] as const
          }
          const ctx = yield* ctxNow
          const draft = cloneDraft(state.ws)
          const createdId = yield* Effect.fromResult(applyCommand(draft, command, ctx))
          const [from, to] = defaultWindow(ctx.today)
          materialize(draft, from, to, ctx)
          rollover(draft, ctx)
          draft.revision = state.ws.revision + 1
          const next = draft as Workspace
          yield* commit(next)
          const result: CommandOk = createdId === undefined ? { revision: next.revision } : { revision: next.revision, createdId }
          return [result, { ws: next, undo: [...state.undo, state.ws].slice(-UNDO_LIMIT) }] as const
        }),
      )
    })

    /** Materialize and roll over under the lock; yields the workspace and the one `now` it used. */
    const refreshAt = Effect.fn("Planner.materialize")(function* (from?: string, to?: string) {
      return yield* SynchronizedRef.modifyEffect(ref, (state) =>
        Effect.gen(function* () {
          const ctx = yield* ctxNow
          const draft = cloneDraft(state.ws)
          const [wFrom, wTo] = defaultWindow(ctx.today)
          let created = materialize(draft, wFrom, wTo, ctx)
          if (from && to && from <= to) {
            const capped = capRange(from, to)
            created += materialize(draft, capped[0], capped[1], ctx)
          }
          const moved = rollover(draft, ctx)
          if (created === 0 && moved === 0) return [{ ws: state.ws, now: ctx.now }, state] as const
          draft.revision = state.ws.revision + 1
          const next = draft as Workspace
          yield* commit(next)
          return [{ ws: next, now: ctx.now }, { ...state, ws: next }] as const
        }),
      )
    })

    const materializeRange = (from?: string, to?: string) => Effect.map(refreshAt(from, to), ({ ws }) => ws)

    /** Rollover without materializing (startup when refresh is disabled, e.g. in tests). */
    const rolloverOnly = SynchronizedRef.modifyEffect(ref, (state) =>
      Effect.gen(function* () {
        const draft = cloneDraft(state.ws)
        if (rollover(draft, yield* ctxNow) === 0) return [undefined, state] as const
        draft.revision = state.ws.revision + 1
        const next = draft as Workspace
        yield* commit(next)
        return [undefined, { ...state, ws: next }] as const
      }),
    )

    const read = <A>(f: (ws: Workspace, now: number) => A) =>
      Effect.gen(function* () {
        const { ws } = yield* SynchronizedRef.get(ref)
        return f(ws, yield* Clock.currentTimeMillis)
      })

    /** Read after making sure recurring copies in [from, to] exist, at the same `now`. */
    const readFresh = <A>(from: string | undefined, to: string | undefined, f: (ws: Workspace, now: number) => A) =>
      Effect.map(refreshAt(from, to), ({ ws, now }) => f(ws, now))

    // Startup: roll unfinished past tasks over to today (and materialize, unless disabled).
    if (options.refresh !== false) yield* materializeRange()
    else yield* rolloverOnly

    if (options.refresh !== false) {
      const tick = materializeRange().pipe(
        Effect.catchTag("WorkspaceStore.StorageError", (e) =>
          Effect.logWarning("planner.refresh_failed").pipe(Effect.annotateLogs({ error: e.message })),
        ),
      )
      yield* tick.pipe(Effect.repeat(Schedule.spaced("1 hour")), Effect.forkScoped)
      // Day change: run the same step within a minute of midnight.
      let lastDay = (yield* ctxNow).today
      yield* Effect.gen(function* () {
        const { today } = yield* ctxNow
        if (today !== lastDay) {
          lastDay = today
          yield* tick
        }
      }).pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.forkScoped)
    }

    return Service.of({
      execute,
      executeUnknown: (input: unknown) =>
        decodeCommand(input).pipe(
          Effect.mapError((e) => new DecodeError({ message: e.message })),
          Effect.flatMap(execute),
        ),
      workspace: Effect.map(SynchronizedRef.get(ref), (s) => s.ws),
      materialize: materializeRange,
      changes: PubSub.subscribe(pubsub),
      tasksForDay: (day) => read((ws) => Q.tasksOn(ws, day)),
      tasksInRange: (from, to) => read((ws) => Q.tasksBetween(ws, from, to)),
      backlog: read((ws) => Q.backlog(ws)),
      filterTasks: (filter) => read((ws) => Q.filterTasks(ws, filter)),
      hoursSummary: (from, to) => read((ws, now) => Q.hoursSummary(ws, from, to, now)),
      day: (day) => readFresh(day, day, (ws, now) => Q.dayView(ws, day, now)),
      dayReview: (day) => readFresh(day, day, (ws, now) => Q.dayReview(ws, day, now)),
      weekReview: (day) =>
        readFresh(startOfWeek(day), addDays(startOfWeek(day), 6), (ws, now) => Q.weekReview(ws, day, now)),
      overview: readFresh(undefined, undefined, (ws, now) => Q.overview(ws, now)),
      now: Effect.map(ctxNow, ({ now, today }) => ({ now, today })),
    })
  })

const capRange = (from: string, to: string): [string, string] =>
  diffDays(from, to) <= MAX_RANGE_DAYS ? [from, to] : [from, addDays(from, MAX_RANGE_DAYS)]

export const layer = (options?: Options) => Layer.effect(Service, make(options))

export * as Planner from "./planner.ts"
