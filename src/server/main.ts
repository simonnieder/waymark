import { fileURLToPath } from "node:url"
import { NodeRuntime } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { harkBridge } from "./hark.ts"
import { serveHttp } from "./http.ts"
import { Planner } from "./planner.ts"
import { defaultDataPath, WorkspaceStore } from "./store.ts"

/** Waymark server: REST + SSE for the UI and MCP for agents, all over one Planner. */

const host = process.env.WAYMARK_HOST || "127.0.0.1"
const port = Number(process.env.WAYMARK_PORT || 5180)
const dataPath = defaultDataPath()
const staticDir = fileURLToPath(new URL("../../dist", import.meta.url))

const AppLayer = Planner.layer().pipe(Layer.provide(WorkspaceStore.layerFile(dataPath)))

const program = Effect.gen(function* () {
  yield* serveHttp({ host, port, staticDir })
  yield* harkBridge
  yield* Effect.logInfo(`Waymark listening on http://${host}:${port} (data: ${dataPath}; MCP at /mcp)`)
  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(AppLayer))

NodeRuntime.runMain(program)
