import * as Notifications from "expo-notifications"
import { IosAuthorizationStatus } from "expo-notifications"
import AsyncStorage from "@react-native-async-storage/async-storage"
import { router } from "expo-router"
import { useEffect, useState } from "react"
import { Alert, ScrollView, Switch, Text, TextInput, View } from "react-native"
import { usePlanner } from "../src/planner"
import { serverAddress } from "../src/protocol"
import { notificationDefaults, notificationPreferences, PREFERENCES_KEY, syncTimerEffects } from "../src/timer-effects"
import { colors, SheetHeader, styles } from "../src/ui"

export default function Settings() {
  const { url, confirmed, saveUrl, refreshEffects } = usePlanner()
  const [input, setInput] = useState(url)
  const [preferences, setPreferences] = useState(notificationDefaults)
  const [saving, setSaving] = useState(false)
  useEffect(() => { void notificationPreferences().then(setPreferences).catch(console.warn) }, [])

  async function save() {
    setSaving(true)
    try {
      const next = serverAddress(input)
      await saveUrl(next)
      router.back()
    } catch (error) {
      Alert.alert("Server settings", error instanceof Error ? error.message : "Couldn't save the server URL.")
    } finally {
      setSaving(false)
    }
  }

  async function toggle(key: keyof typeof preferences, enabled: boolean) {
    try {
      if (enabled) {
        const permission = await Notifications.requestPermissionsAsync()
        if (!permission.granted && permission.ios?.status !== IosAuthorizationStatus.PROVISIONAL) {
          Alert.alert("Notifications are off", "Allow notifications for Waymark in iOS Settings.")
          return
        }
      }
      const next = { ...preferences, [key]: enabled }
      await AsyncStorage.setItem(PREFERENCES_KEY, JSON.stringify(next))
      setPreferences(next)
      await syncTimerEffects(url, confirmed, false)
      refreshEffects()
    } catch {
      Alert.alert("Couldn't update notifications")
    }
  }

  return <ScrollView style={styles.screen} contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
    <SheetHeader title="Settings" save={() => void save()} disabled={saving} />
    <View style={styles.card}>
      <TextInput value={input} onChangeText={setInput} placeholder="https://your-server" placeholderTextColor={colors.secondary}
        accessibilityLabel="Server URL" autoCapitalize="none" autoCorrect={false} keyboardType="url" style={styles.field}
        returnKeyType="done" onSubmitEditing={() => void save()} />
    </View>
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={[styles.label, styles.flex]}>Timer estimate alerts</Text>
        <Switch accessibilityLabel="Timer estimate alerts" value={preferences.estimate} onValueChange={(v) => void toggle("estimate", v)} />
      </View>
      <View style={styles.line} />
      <View style={styles.row}>
        <Text style={[styles.label, styles.flex]}>Today summary at 8 AM</Text>
        <Switch accessibilityLabel="Today summary at 8 AM" value={preferences.morning} onValueChange={(v) => void toggle("morning", v)} />
      </View>
    </View>
  </ScrollView>
}
