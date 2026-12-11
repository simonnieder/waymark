/**
 * Child process for tests/store-props.test.ts: saves two workspaces in turn to argv[2] through
 * the file store, forever, and says "ready" after the first save. The test kills it mid-write.
 */
import { Effect } from "effect"
import { WorkspaceStore } from "../../src/server/store.ts"
import { bigWorkspace } from "./big-workspace.ts"

const path = process.argv[2]!
const ws = [bigWorkspace("a"), bigWorkspace("b")]
const save = (i: number) => Effect.runPromise(Effect.provide(WorkspaceStore.Service.use((s) => s.save(ws[i % 2]!)), WorkspaceStore.layerFile(path)))

await save(0)
process.stdout.write("ready\n")
for (let i = 1; ; i++) await save(i)
