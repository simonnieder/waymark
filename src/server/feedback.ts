import { appendFile, mkdir, readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Clock, Config, Context, Effect, Layer, Option, Schema } from "effect"
import { dataPath } from "./store.ts"

/**
 * Feedback agents leave about Waymark itself (bugs, missing tools, ideas), one JSON object per
 * line next to the workspace file. Kept out of the workspace so it never touches undo or sync.
 */

export const Kind = Schema.Literals(["bug", "missing", "confusing", "idea"])
export type Kind = typeof Kind.Type

export const Item = Schema.Struct({
  id: Schema.String,
  at: Schema.Number,
  kind: Kind,
  message: Schema.String,
  tool: Schema.optionalKey(Schema.String),
})
export interface Item extends Schema.Schema.Type<typeof Item> {}

export class StorageError extends Schema.TaggedError<StorageError>()("Feedback.StorageError", {
  message: Schema.String,
  cause: Schema.Defect(),
}) {}

export interface Interface {
  readonly add: (input: Omit<Item, "id" | "at">) => Effect.Effect<Item, StorageError>
  /** Newest first. Lines that are torn or not feedback are skipped. */
  readonly list: (limit: number) => Effect.Effect<ReadonlyArray<Item>, StorageError>
}

export class Service extends Context.Service<Service, Interface>()("@waymark/Feedback") {}

/** $WAYMARK_FEEDBACK, else feedback.jsonl next to the workspace file. */
export const path = Config.all({ explicit: Config.option(Config.String("WAYMARK_FEEDBACK")), data: dataPath }).pipe(
  Config.map(({ explicit, data }) => Option.getOrElse(explicit, () => join(dirname(data), "feedback.jsonl"))),
)

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Item))

export const layerFile = (file: string) =>
  Layer.succeed(
    Service,
    Service.of({
      add: Effect.fn("Feedback.add")(function* (input) {
        const item: Item = { id: crypto.randomUUID(), at: yield* Clock.currentTimeMillis, ...input }
        yield* Effect.tryPromise({
          try: async () => {
            await mkdir(dirname(file), { recursive: true })
            await appendFile(file, `${JSON.stringify(item)}\n`, "utf8")
          },
          catch: (cause) => new StorageError({ message: `Could not write ${file}`, cause }),
        })
        return item
      }),
      list: Effect.fn("Feedback.list")(function* (limit) {
        const raw = yield* Effect.tryPromise({
          try: () => readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => (e.code === "ENOENT" ? "" : Promise.reject(e))),
          catch: (cause) => new StorageError({ message: `Could not read ${file}`, cause }),
        })
        const items: Item[] = []
        for (const line of raw.split("\n")) {
          // A blank line, or a torn line from a crash mid-write: skip it.
          if (line.trim()) Option.map(decodeLine(line), (item) => items.push(item))
        }
        return items.reverse().slice(0, limit)
      }),
    }),
  )

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    return layerFile(yield* path)
  }),
)

export * as Feedback from "./feedback.ts"
