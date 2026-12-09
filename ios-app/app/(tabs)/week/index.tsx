import { useFocusEffect, router } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useCallback, useState } from "react"
import { Pressable, Text, View } from "react-native"
import { addDays, formatDuration, label, startOfWeek, toDay, weekRangeLabel } from "../../../../src/shared/dates.ts"
import { sortedDay } from "../../../../src/shared/order.ts"
import { weekStats } from "../../../../src/shared/review.ts"
import { usePlanner } from "../../../src/planner"
import { useClock } from "../../../src/time"
import { colors, IconButton, Screen, styles } from "../../../src/ui"

export default function Week() {
  const { client, workspace } = usePlanner()
  const [selected, setSelected] = useState<string>()
  const now = useClock(60_000)
  const today = toDay(new Date(now))
  const week = startOfWeek(selected ?? today)
  const stats = workspace && weekStats(workspace, week, now, today)

  useFocusEffect(useCallback(() => {
    client.showWeek(week, addDays(week, 6))
  }, [client, week]))

  return <Screen>
    {workspace && stats && <>
      <View style={[styles.card, styles.row, { justifyContent: "space-between", paddingHorizontal: 4 }]}>
        <IconButton icon="chevron.left" label="Previous week" onPress={() => setSelected(addDays(week, -7))} />
        <Pressable accessibilityRole="button" accessibilityHint="Go to this week" onPress={() => setSelected(undefined)}>
          <Text style={styles.label}>{weekRangeLabel(week)}</Text>
        </Pressable>
        <IconButton icon="chevron.right" label="Next week" onPress={() => setSelected(addDays(week, 7))} />
      </View>
      <View style={styles.card}>
        {stats.days.map(({ day, ms }, i) => {
          const tasks = sortedDay(workspace.tasks, day)
          const open = tasks.filter((t) => !t.done)
          return <View key={day}>
            {i > 0 && <View style={styles.line} />}
            <Pressable accessibilityRole="button" onPress={() => router.navigate({ pathname: "/calendar", params: { day } })} style={styles.row}>
              <View style={styles.flex}>
                <Text style={[styles.label, day === today && { color: colors.accent, fontWeight: "600" }]}>{label.long(day)}</Text>
                {!!tasks.length && <Text style={styles.caption} numberOfLines={2}>
                  {open.length ? open.map((t) => t.title).join(" · ") : `${tasks.length} done`}
                </Text>}
              </View>
              <Text style={styles.caption}>{formatDuration(ms)}</Text>
              <SymbolView name="chevron.right" tintColor={colors.secondary} size={11} />
            </Pressable>
          </View>
        })}
      </View>
      <View style={styles.card}>
        <View style={[styles.row, { flexDirection: "column", alignItems: "stretch" }]}>
          <View style={{ flexDirection: "row", gap: 12 }}>
            <Text style={[styles.label, styles.flex]}>Aim hours</Text>
            <Text style={styles.label}>{formatDuration(stats.aimMs)}{stats.targetMs > 0 ? ` / ${formatDuration(stats.targetMs)}` : ""}</Text>
          </View>
          {stats.targetMs > 0 && <Progress value={stats.targetProgress} color={colors.accent} />}
        </View>
        {stats.perAim.filter((a) => a.ms || a.goalMs).map((a) => <View key={a.questId ?? ""}>
          <View style={styles.line} />
          <View style={[styles.row, { flexDirection: "column", alignItems: "stretch" }]}>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <Text style={[styles.label, styles.flex]}>{a.title || "Other"}</Text>
              <Text style={styles.caption}>{formatDuration(a.ms)}{a.goalMs ? ` / ${formatDuration(a.goalMs)}` : ""}</Text>
            </View>
            {!!a.goalMs && <Progress value={a.ms / a.goalMs} color={a.color || colors.accent} />}
          </View>
        </View>)}
      </View>
    </>}
  </Screen>
}

function Progress({ value, color }: { value: number; color: string | typeof colors.accent }) {
  const percent = Math.max(0, Math.min(100, Math.round(value * 100)))
  return <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent }}
    style={{ height: 5, borderRadius: 4, backgroundColor: colors.fill, overflow: "hidden" }}>
    <View style={{ height: 5, width: `${percent}%`, backgroundColor: color }} />
  </View>
}
