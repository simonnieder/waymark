import DateTimePicker from "@react-native-community/datetimepicker"
import { router, useLocalSearchParams } from "expo-router"
import { useState } from "react"
import { ScrollView, Text, TextInput, View } from "react-native"
import type { Entry, Workspace } from "../../src/shared/domain.ts"
import { findOverlap, overlapMessage } from "../../src/shared/entries.ts"
import { usePlanner } from "../src/planner"
import { useClock } from "../src/time"
import { colors, SelectMenu, SheetHeader, styles } from "../src/ui"

function EntryForm({ entry, ws }: { entry: Entry; ws: Workspace }) {
  const { send, stale } = usePlanner()
  const [original] = useState(entry)
  const [start, setStart] = useState(() => new Date(entry.start))
  const [end, setEnd] = useState(() => new Date(entry.end))
  const [taskId, setTask] = useState(entry.taskId)
  const [query, setQuery] = useState("")
  const [saving, setSaving] = useState(false)
  const title = ws.tasks.find((t) => t.id === taskId)?.title
  const timesChanged = start.getTime() !== original.start || end.getTime() !== original.end
  const overlap = timesChanged ? findOverlap(ws.entries, start.getTime(), end.getTime(), entry.id) : null
  const now = useClock(1000)
  const error = end <= start ? "End must be after start." : end.getTime() > now ? "End must be in the past." : overlap ? overlapMessage(overlap) : null
  const matches = ws.tasks.filter((t) => t.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (b.day ?? "").localeCompare(a.day ?? "") || a.order - b.order)
  const choices = [
    { title: "No task", pick: () => setTask(null) },
    ...matches.slice(0, 20).map((t) => ({ title: t.title, detail: t.day ?? undefined, id: t.id, pick: () => setTask(t.id) })),
  ]

  async function save() {
    setSaving(true)
    const changedTask = taskId !== original.taskId
    const ok = (!changedTask && !timesChanged) || await send({
      _tag: "UpdateEntry", id: entry.id,
      ...(changedTask ? { taskId } : {}),
      ...(timesChanged ? { start: start.getTime(), end: end.getTime() } : {}),
    })
    setSaving(false)
    if (ok) router.back()
  }

  return <ScrollView style={styles.screen} contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
    <SheetHeader title="Time block" save={() => void save()} disabled={saving || stale || !!error} />
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={[styles.label, styles.flex]}>Task</Text>
        <SelectMenu title={title ?? "No task"} choices={choices} />
      </View>
      <View style={styles.line} />
      <TextInput accessibilityLabel="Find a task" placeholder="Find a task" placeholderTextColor={colors.secondary} value={query} onChangeText={setQuery} style={styles.field} />
    </View>
    <View style={styles.card}>
      <TimeRow label="Start" value={start} onChange={setStart} />
      <View style={styles.line} />
      <TimeRow label="End" value={end} onChange={setEnd} />
    </View>
    {error && <Text style={[styles.caption, { color: colors.red }]}>{error}</Text>}
  </ScrollView>
}

function TimeRow({ label, value, onChange }: { label: string; value: Date; onChange: (value: Date) => void }) {
  return <View style={[styles.row, { flexWrap: "wrap" }]}>
    <Text style={[styles.label, styles.flex, { minWidth: 42 }]}>{label}</Text>
    <DateTimePicker accessibilityLabel={`${label} date`} mode="date" value={value} onValueChange={(_, picked) => {
      const next = new Date(value)
      next.setFullYear(picked.getFullYear(), picked.getMonth(), picked.getDate())
      onChange(next)
    }} />
    <DateTimePicker accessibilityLabel={`${label} time`} mode="time" value={value} onValueChange={(_, picked) => {
      if (picked.getHours() === value.getHours() && picked.getMinutes() === value.getMinutes()) return
      const next = new Date(value)
      next.setHours(picked.getHours(), picked.getMinutes(), 0, 0)
      onChange(next)
    }} />
  </View>
}

export default function EntrySheet() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { workspace: ws } = usePlanner()
  const entry = ws?.entries.find((e) => e.id === id)
  return ws && entry ? <EntryForm key={entry.id} entry={entry} ws={ws} />
    : <View style={styles.sheet}><Text style={styles.label}>Time block unavailable.</Text></View>
}
