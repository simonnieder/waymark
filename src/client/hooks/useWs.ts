import { useMemo } from "react"
import type { Workspace } from "../../shared/domain.ts"
import { useWorkspace } from "../api.ts"
import { allEntries, questMap, type QuestMap } from "../lib/derive.ts"
import { useNow } from "./useNow.ts"

/** The loaded workspace. Views only render once it exists. */
export function useWs(): Workspace {
  const ws = useWorkspace()
  if (!ws) throw new Error("Workspace not loaded")
  return ws
}

export function useQuestMap(): QuestMap {
  const ws = useWs()
  return useMemo(() => questMap(ws), [ws.quests])
}

/** Entries including the running timer; ticks every second while a timer runs. */
export function useEntries() {
  const ws = useWs()
  const now = useNow(ws.timer ? 1000 : 60000)
  return { entries: useMemo(() => allEntries(ws, now), [ws.entries, ws.timer, ws.tasks, now]), now }
}
