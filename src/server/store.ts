import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { Config, Context, Effect, Layer, Schema } from "effect"
import { Workspace } from "../shared/domain.ts"
import { StorageError } from "./errors.ts"

/** Where the workspace lives. `load` yields null when nothing has been saved yet. */
export interface Interface {
  readonly load: Effect.Effect<Workspace | null, StorageError>
  readonly save: (ws: Workspace) => Effect.Effect<void, StorageError>
}

export class Service extends Context.Service<Service, Interface>()("@waymark/WorkspaceStore") {}

/** The workspace file: $WAYMARK_DATA, else ~/.local/share/waymark/workspace.json. */
export const dataPath = Config.String("WAYMARK_DATA").pipe(
  Config.withDefault(join(homedir(), ".local", "share", "waymark", "workspace.json")),
)

const decodeWorkspace = Schema.decodeUnknownEffect(Workspace)
const encodeWorkspace = Schema.encodeSync(Workspace)

/** JSON file store with atomic writes (write a temp file, then rename over the target). */
export const layerFile = (path: string) =>
  Layer.succeed(Service, {
    load: Effect.gen(function* () {
      const text = yield* Effect.tryPromise({
        try: () => readFile(path, "utf8").catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? null : Promise.reject(e))),
        catch: (cause) => new StorageError({ message: `Could not read ${path}`, cause }),
      })
      if (text === null) return null
      const json = yield* Effect.try({
        try: () => JSON.parse(text) as unknown,
        catch: (cause) => new StorageError({ message: `${path} is not valid JSON`, cause }),
      })
      return yield* decodeWorkspace(json).pipe(
        Effect.mapError((e) => new StorageError({ message: `${path} does not match the workspace schema: ${e.message}`, cause: e })),
      )
    }),
    save: (ws) =>
      Effect.tryPromise({
        try: async () => {
          await mkdir(dirname(path), { recursive: true })
          const tmp = `${path}.${process.pid}.tmp`
          await writeFile(tmp, JSON.stringify(encodeWorkspace(ws), null, 1), { mode: 0o600 })
          await rename(tmp, path)
        },
        catch: (cause) => new StorageError({ message: `Could not write ${path}`, cause }),
      }),
  })

/** The file store at the configured `dataPath`. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    return layerFile(yield* dataPath)
  }),
)

/** In-memory store for tests. `initial` null means "first run" (the planner seeds). */
export const layerMemory = (initial: Workspace | null = null) => {
  let saved = initial
  return Layer.succeed(Service, {
    load: Effect.sync(() => saved),
    save: (ws) => Effect.sync(() => void (saved = ws)),
  })
}

export * as WorkspaceStore from "./store.ts"
