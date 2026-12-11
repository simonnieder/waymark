import type { Command, CommandResult } from "../../shared/commands.ts"
import type { Workspace } from "../../shared/domain.ts"
import { applyOptimistic, isOptimistic } from "../../shared/optimistic.ts"
import { landedAdds } from "../../shared/order.ts"

/**
 * The client's copy of the workspace, without I/O. `server` is the newest snapshot seen (SSE or
 * GET). Commands we can predict wait in `pending` and are replayed on top of it, so toggles and
 * drags feel instant; each one is dropped once a snapshot at or past the revision the server
 * answered with arrives, or when the server rejects it. The server snapshot is always the truth.
 */

export interface Pending {
  readonly seq: number
  readonly cmd: Command
  rev: number | null
}

export interface Sync {
  readonly server: Workspace | null
  readonly pending: readonly Pending[]
  /** The snapshot with every pending command applied. */
  view(): Workspace | null
  /** Take a snapshot. Returns the one it replaces, or false when it is older and ignored. */
  accept(ws: Workspace): Workspace | null | false
  /** A command is being sent: pending if it can be predicted, else null. */
  begin(cmd: Command): Pending | null
  /** The server answered `p`'s command. */
  settle(p: Pending | null, result: CommandResult): void
}

export function makeSync(): Sync {
  let server: Workspace | null = null
  let pending: Pending[] = []
  let seq = 0
  return {
    get server() {
      return server
    },
    get pending() {
      return pending
    },
    view: () => (server ? pending.reduce((ws, p) => applyOptimistic(ws, p.cmd, p.seq), server) : null),
    accept(ws) {
      if (server && ws.revision < server.revision) return false
      const prev = server
      server = ws
      // An add whose answer hasn't come back yet may already be in this snapshot: stop drawing its
      // optimistic copy, or the list briefly shows the task twice.
      const waiting = pending.map((p) => (p.rev === null ? p.cmd : null))
      for (const i of landedAdds(prev?.tasks ?? null, ws.tasks, waiting)) pending[i].rev = ws.revision
      pending = pending.filter((p) => p.rev === null || p.rev > ws.revision)
      return prev
    },
    begin(cmd) {
      if (!isOptimistic(cmd)) return null
      const p: Pending = { seq: ++seq, cmd, rev: null }
      pending.push(p)
      return p
    },
    settle(p, result) {
      if (!p) return
      if (result.ok) {
        p.rev = result.revision
        if (!server || server.revision < result.revision) return
      }
      pending = pending.filter((x) => x !== p)
    },
  }
}
