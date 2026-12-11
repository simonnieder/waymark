import assert from "node:assert/strict"
import { mkdtemp, readdir, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { Effect, Layer } from "effect"
import { Planner } from "../src/server/planner.ts"
import { WorkspaceStore } from "../src/server/store.ts"

test("first run seeds a demo workspace, persists atomically, and reloads it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "waymark-"))
  const path = join(dir, "nested", "workspace.json")
  const layer = () => Planner.layer({ refresh: false }).pipe(Layer.provide(WorkspaceStore.layerFile(path)))

  const seeded = await Effect.runPromise(
    Effect.gen(function* () {
      const p = yield* Planner.Service
      yield* p.executeUnknown({ _tag: "SetReflection", day: "2026-12-01", text: "Saved" })
      return yield* p.workspace
    }).pipe(Effect.scoped, Effect.provide(layer())),
  )
  assert.equal(seeded.quests.length, 3)
  assert.ok(seeded.tasks.length >= 12)
  assert.ok(seeded.series.some((s) => s.title === "Plan tomorrow"))
  assert.ok(seeded.tasks.some((t) => t.seriesId !== null), "recurring copies materialized")
  assert.deepEqual(await readdir(join(dir, "nested")), ["workspace.json"], "no temp files left behind")

  const reloaded = await Effect.runPromise(Effect.provide(WorkspaceStore.Service.use((s) => s.load), WorkspaceStore.layerFile(path)))
  assert.deepEqual(reloaded, seeded)

  // A corrupt file is a typed StorageError, not a silent reseed.
  await import("node:fs/promises").then((fs) => fs.writeFile(path, '{"version":2}'))
  const err = await Effect.runPromise(Effect.flip(Effect.provide(WorkspaceStore.Service.use((s) => s.load), WorkspaceStore.layerFile(path))))
  assert.equal(err._tag, "WorkspaceStore.StorageError")
  assert.match(await readFile(path, "utf8"), /version/)
})
