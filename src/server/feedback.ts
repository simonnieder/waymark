import { appendFile, mkdir, readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Effect } from "effect"
import { defaultDataPath } from "./store.ts"

/**
 * Feedback agents leave about Waymark itself (bugs, missing tools, ideas), one JSON object per
 * line next to the workspace file. Kept out of the workspace so it never touches undo or sync.
 */

export interface Feedback {
  readonly id: string
  readonly at: number
  readonly kind: "bug" | "missing" | "confusing" | "idea"
  readonly message: string
  readonly tool?: string
}

export const feedbackPath = () => process.env.WAYMARK_FEEDBACK || join(dirname(defaultDataPath()), "feedback.jsonl")

export const addFeedback = (input: Omit<Feedback, "id" | "at">) =>
  Effect.promise(async () => {
    const f: Feedback = { id: crypto.randomUUID(), at: Date.now(), ...input }
    const path = feedbackPath()
    await mkdir(dirname(path), { recursive: true })
    await appendFile(path, `${JSON.stringify(f)}\n`, "utf8")
    return f
  })

export const readFeedback = (limit: number) =>
  Effect.promise(async () => {
    const raw = await readFile(feedbackPath(), "utf8").catch(() => "")
    const items: Feedback[] = []
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue
      try {
        items.push(JSON.parse(line) as Feedback)
      } catch {
        // A torn line from a crash mid-write: skip it.
      }
    }
    return items.reverse().slice(0, limit)
  })
