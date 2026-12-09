import DateTimePicker from "@react-native-community/datetimepicker"
import { router, useLocalSearchParams } from "expo-router"
import { Pressable, StyleSheet, Text, View } from "react-native"
import { Gesture, GestureDetector } from "react-native-gesture-handler"
import { addDays, clipToDay, dayStart, parseDay, timeOfDay, toDay } from "../../../../src/shared/dates.ts"
import type { Workspace } from "../../../../src/shared/domain.ts"
import { liveEntries } from "../../../../src/shared/review.ts"
import { usePlanner } from "../../../src/planner"
import { useClock } from "../../../src/time"
import { colors, IconButton, Screen, styles } from "../../../src/ui"

const HOUR = 3_600_000
const ROW = 64
const GUTTER = 57

function Timeline({ ws, day, now }: { ws: Workspace; day: string; now: number }) {
  const clock24 = ws.settings.clock24
  const start = dayStart(day)
  const end = dayStart(addDays(day, 1))
  const blocks = liveEntries(ws, now).flatMap((entry) => {
    const span = clipToDay(entry.start, entry.end, day)
    return span ? [{ entry, start: span[0], end: span[1] }] : []
  })
  const isToday = toDay(new Date(now)) === day
  const configured = parseDay(day)
  configured.setHours(Math.min(23, Math.max(0, ws.settings.dayStartHour)))
  const earliest = Math.min(configured.getTime(), ...(isToday ? [now] : []), ...blocks.map((b) => b.start))
  const first = start + Math.floor((earliest - start) / HOUR) * HOUR
  const y = (time: number) => (time - first) * ROW / HOUR
  const hours = Array.from({ length: Math.ceil((end - first) / HOUR) }, (_, i) => first + i * HOUR)

  return <View style={[styles.card, { height: y(end) + 18, paddingTop: 10 }]}>
    <View style={{ flex: 1 }}>
      {hours.map((hour) => <View key={hour} style={{ position: "absolute", left: 0, right: 0, top: y(hour), flexDirection: "row", alignItems: "center" }}>
        <Text style={[styles.caption, { width: GUTTER, paddingLeft: 8, fontVariant: ["tabular-nums"] }]}>{timeOfDay(hour, clock24)}</Text>
        <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.separator }} />
      </View>)}
      {blocks.map((b) => {
        const { entry } = b
        const title = ws.tasks.find((t) => t.id === entry.taskId)?.title || entry.title
        const aim = ws.quests.find((q) => q.id === entry.questId)
        const tint = aim?.color ?? "#0a84ff"
        const height = y(b.end) - y(b.start)
        const timer = entry.id === "__timer__"
        const timing = `${timeOfDay(b.start, clock24)} to ${timeOfDay(b.end, clock24)}`
        return <Pressable key={entry.id} accessibilityRole="button" accessibilityLabel={`${title}, ${timer ? "timer running" : timing}`}
          onPress={() => timer ? router.navigate("/today") : router.push({ pathname: "/entry", params: { id: entry.id } })}
          style={{ position: "absolute", top: y(b.start) + 8, left: GUTTER + 4, right: 10, height: Math.max(12, height),
            borderLeftWidth: 3, borderLeftColor: tint, borderRadius: 6, overflow: "hidden", justifyContent: "center", paddingHorizontal: 8 }}>
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: tint, opacity: 0.18 }]} />
          <Text style={[styles.label, { fontSize: height < 23 ? 11 : 15, fontWeight: "600" }]} numberOfLines={1}>{title}</Text>
          {height >= 42 && <Text style={styles.caption}>{timer ? "Running" : timing}</Text>}
        </Pressable>
      })}
      {isToday && <View pointerEvents="none" style={{ position: "absolute", left: GUTTER - 3, right: 0, top: y(now) + 5, flexDirection: "row", alignItems: "center" }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.red }} />
        <View style={{ height: 1, flex: 1, backgroundColor: colors.red }} />
      </View>}
    </View>
  </View>
}

export default function Calendar() {
  const { day: selected } = useLocalSearchParams<{ day?: string }>()
  const { workspace } = usePlanner()
  const now = useClock(30_000)
  const today = toDay(new Date(now))
  const day = selected && /^\d{4}-\d{2}-\d{2}$/.test(selected) && toDay(parseDay(selected)) === selected ? selected : today
  const setDay = (next: string) => router.setParams({ day: next })
  const swipe = Gesture.Pan().activeOffsetX([-24, 24]).failOffsetY([-16, 16]).runOnJS(true)
    .onEnd(({ translationX }) => {
      if (Math.abs(translationX) >= 55) setDay(addDays(day, translationX < 0 ? 1 : -1))
    })

  return <GestureDetector gesture={swipe}>
    <View style={styles.screen}>
      <Screen>
        {workspace && <>
          <View style={[styles.card, styles.row, { justifyContent: "space-between", paddingHorizontal: 4 }]}>
            <IconButton icon="chevron.left" label="Previous day" onPress={() => setDay(addDays(day, -1))} />
            <DateTimePicker accessibilityLabel="Calendar day" value={parseDay(day)} mode="date" onValueChange={(_, date) => setDay(toDay(date))} />
            <IconButton icon="chevron.right" label="Next day" onPress={() => setDay(addDays(day, 1))} />
          </View>
          <Timeline ws={workspace} day={day} now={now} />
        </>}
      </Screen>
    </View>
  </GestureDetector>
}
