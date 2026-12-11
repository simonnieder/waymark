import type { Workspace } from "../../src/shared/domain.ts"
import { emptyWorkspace } from "../../src/server/seed.ts"

/** A workspace of a few MB, so a save takes long enough to be killed halfway. */
export function bigWorkspace(tag: string): Workspace {
  const ws = emptyWorkspace()
  return {
    ...ws,
    reflections: { "2026-12-01": tag },
    entries: Array.from({ length: 20_000 }, (_, i) => ({
      id: `${tag}${i}`,
      taskId: null,
      questId: null,
      title: `block ${tag} ${i}`,
      start: i * 60_000,
      end: i * 60_000 + 30_000,
    })),
  }
}
