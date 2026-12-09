import AsyncStorage from "@react-native-async-storage/async-storage"
import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import { Alert } from "react-native"
import type { Command } from "../../src/shared/commands.ts"
import { registerBackgroundSync, syncTimerEffects } from "./timer-effects"
import { defaultServer, SERVER_KEY, useWorkspaceClient } from "./workspace"

function usePlannerState() {
  const [url, setUrl] = useState("")
  const [ready, setReady] = useState(false)
  const [effectsVersion, updateEffects] = useState(0)
  const clientView = useWorkspaceClient(url)
  const { client, confirmed, stale } = clientView

  useEffect(() => {
    void AsyncStorage.getItem(SERVER_KEY).then((saved) => setUrl(saved ?? defaultServer))
      .catch(console.warn).finally(() => setReady(true))
  }, [])

  useEffect(() => {
    if (url) void registerBackgroundSync().catch(console.warn)
  }, [url])

  useEffect(() => {
    if (!stale && confirmed) void syncTimerEffects(url, confirmed).catch(console.warn)
  }, [url, confirmed, stale, effectsVersion])

  async function saveUrl(next: string) {
    if (url === next) return
    await AsyncStorage.setItem(SERVER_KEY, next)
    void syncTimerEffects("", null).catch(console.warn)
    setUrl(next)
  }

  async function send(command: Command) {
    const result = await client.send(command)
    if (!result.ok) Alert.alert("Change could not be saved", result.error.message)
    return result.ok
  }

  return { ...clientView, url, ready, saveUrl, send, refreshEffects: () => updateEffects((n) => n + 1) }
}

const Planner = createContext<ReturnType<typeof usePlannerState> | null>(null)

export function PlannerProvider({ children }: { children: ReactNode }) {
  const value = usePlannerState()
  return <Planner.Provider value={value}>{children}</Planner.Provider>
}

export function usePlanner() {
  const value = useContext(Planner)
  if (!value) throw new Error("Missing PlannerProvider")
  return value
}
