import AsyncStorage from "@react-native-async-storage/async-storage"
import { requireOptionalNativeModule } from "expo"
import * as BackgroundTask from "expo-background-task"
import * as Notifications from "expo-notifications"
import { IosAuthorizationStatus } from "expo-notifications"
import * as TaskManager from "expo-task-manager"
import { addDays, toDay } from "../../src/shared/dates.ts"
import type { Workspace } from "../../src/shared/domain.ts"
import { defaultServer, fetchWorkspace, SERVER_KEY } from "./workspace"

type Preferences = { estimate: boolean; morning: boolean }
export const PREFERENCES_KEY = "waymark.notifications"
export const notificationDefaults: Preferences = { estimate: false, morning: false }
const ESTIMATE_RECORD = "waymark.estimate-notification"
const MORNING_RECORD = "waymark.morning-notification"
const TASK = "waymark.background-sync"

const activity = requireOptionalNativeModule<{
  sync(key: string | null, start: number, title: string, icon: string, color: string): Promise<void>
}>("WaymarkActivityModule")

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
})

export async function notificationPreferences(): Promise<Preferences> {
  const value = await AsyncStorage.getItem(PREFERENCES_KEY)
  return value ? { ...notificationDefaults, ...JSON.parse(value) } : notificationDefaults
}

async function replaceAlert(storageKey: string, alert: { key: string; title: string; body: string; at: number } | null) {
  const previous = await AsyncStorage.getItem(storageKey)
  const record = previous ? JSON.parse(previous) as { key: string; id: string } : null
  if (record?.key === alert?.key) return
  if (record) await Notifications.cancelScheduledNotificationAsync(record.id)
  await AsyncStorage.removeItem(storageKey)
  if (!alert) return
  const id = await Notifications.scheduleNotificationAsync({
    content: { title: alert.title, body: alert.body },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: Math.max(Date.now() + 1_000, alert.at) },
  })
  await AsyncStorage.setItem(storageKey, JSON.stringify({ key: alert.key, id }))
}

let effects = Promise.resolve()
export function syncTimerEffects(url: string, ws: Workspace | null, syncActivity = true) {
  effects = effects.catch(console.warn).then(async () => {
    const timer = ws?.timer
    const task = ws?.tasks.find((t) => t.id === timer?.taskId)
    const aim = ws?.quests.find((q) => q.id === task?.questId)
    const timerKey = timer && task ? JSON.stringify([url, timer.taskId, timer.start]) : null
    if (syncActivity) await activity?.sync(timerKey, timer?.start ?? 0, task?.title ?? "", aim?.icon ?? "", aim?.color ?? "")
    const prefs = await notificationPreferences()
    const permission = await Notifications.getPermissionsAsync()
    const allow = permission.granted || permission.ios?.status === IosAuthorizationStatus.PROVISIONAL
    const estimateAt = timer && task?.durationMinutes ? timer.start + task.durationMinutes * 60_000 : null
    await replaceAlert(ESTIMATE_RECORD, allow && prefs.estimate && timerKey && estimateAt && task ? {
      key: JSON.stringify([timerKey, estimateAt]),
      at: estimateAt,
      title: "Estimate reached",
      body: task.title,
    } : null)

    const now = new Date()
    const morning = new Date(now)
    morning.setHours(8, 0, 0, 0)
    if (morning <= now) morning.setDate(morning.getDate() + 1)
    const day = toDay(morning)
    const count = ws?.tasks.filter((t) => !t.done && t.day !== null && t.day <= day).length ?? 0
    await replaceAlert(MORNING_RECORD, allow && prefs.morning && ws ? {
      key: JSON.stringify([url, day, count]),
      at: morning.getTime(),
      title: "Today in Waymark",
      body: count === 1 ? "1 open task" : `${count} open tasks`,
    } : null)
  })
  return effects
}

TaskManager.defineTask(TASK, async () => {
  try {
    const url = await AsyncStorage.getItem(SERVER_KEY) ?? defaultServer
    if (!url) return BackgroundTask.BackgroundTaskResult.Success
    const today = toDay()
    const ws = await fetchWorkspace(url, `?from=${today}&to=${addDays(today, 1)}`)
    await syncTimerEffects(url, ws)
    return BackgroundTask.BackgroundTaskResult.Success
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed
  }
})

export async function registerBackgroundSync() {
  if (!await TaskManager.isTaskRegisteredAsync(TASK)) {
    await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 })
  }
}
