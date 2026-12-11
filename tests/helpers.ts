import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import type { Workspace } from "../src/shared/domain.ts"
import { Planner } from "../src/server/planner.ts"
import { emptyWorkspace } from "../src/server/seed.ts"
import { WorkspaceStore } from "../src/server/store.ts"

/** Wed 2 Dec 2026, 10:00 local. */
export const T0 = new Date(2026, 11, 2, 10, 0).getTime()
export const TODAY = "2026-12-02"
export const MIN = 60_000

/** Run `body` against a fresh in-memory Planner on a TestClock set to T0. Ids are t1, t2, … */
export function withPlanner<A, E>(
  body: Effect.Effect<A, E, Planner.Service>,
  initial: Workspace = emptyWorkspace(),
): Promise<A> {
  let n = 0
  const layer = Planner.layer({ refresh: false, newId: () => `t${++n}` }).pipe(Layer.provide(WorkspaceStore.layerMemory(initial)))
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* TestClock.setTime(T0)
      return yield* Effect.provide(body, layer)
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  )
}

export const exec = (command: unknown) => Planner.Service.use((p) => p.executeUnknown(command))
export const ws = Planner.Service.use((p) => p.workspace)
export const flipError = <A, E, R>(eff: Effect.Effect<A, E, R>) => Effect.flip(eff)
