import { fileURLToPath } from "node:url"
import { NodeRuntime } from "@effect/platform-node"
import { Config, Effect, Layer } from "effect"
import { Feedback } from "./feedback.ts"
import { harkBridge } from "./hark.ts"
import { serveHttp } from "./http.ts"
import { Planner } from "./planner.ts"
import { WorkspaceStore } from "./store.ts"

/** Waymark server: REST + SSE for the UI and MCP for agents, all over one Planner. */

const ServerConfig = Config.all({
  host: Config.String("WAYMARK_HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.Port("WAYMARK_PORT").pipe(Config.withDefault(5180)),
})
const staticDir = fileURLToPath(new URL("../../dist", import.meta.url))

const AppLayer = Layer.mergeAll(Planner.layer().pipe(Layer.provide(WorkspaceStore.layer)), Feedback.layer)

const program = Effect.gen(function* () {
  const { host, port } = yield* ServerConfig
  const dataPath = yield* WorkspaceStore.dataPath
  yield* serveHttp({ host, port, staticDir })
  yield* harkBridge
  yield* Effect.logInfo(`Waymark listening on http://${host}:${port} (data: ${dataPath}; MCP at /mcp)`)
  return yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(AppLayer))

NodeRuntime.runMain(program)
