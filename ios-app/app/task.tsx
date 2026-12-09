import DateTimePicker from "@react-native-community/datetimepicker"
import { router, useLocalSearchParams } from "expo-router"
import { useState } from "react"
import { Pressable, ScrollView, Text, TextInput, View } from "react-native"
import type { Workspace, Task } from "../../src/shared/domain.ts"
import type { Command } from "../../src/shared/commands.ts"
import { parseDay, toDay } from "../../src/shared/dates.ts"
import { usePlanner } from "../src/planner"
import { colors, SelectMenu, SheetHeader, styles } from "../src/ui"

function TaskForm({ task, workspace }: { task: Task; workspace: Workspace }) {
  const { send, stale } = usePlanner()
  const [original] = useState(task)
  const [title, setTitle] = useState(task.title)
  const [notes, setNotes] = useState(task.notes)
  const [day, setDay] = useState(task.day)
  const [questId, setQuest] = useState(task.questId)
  const [estimate, setEstimate] = useState(task.durationMinutes?.toString() ?? "")
  const [saving, setSaving] = useState(false)
  const duration = estimate.trim() ? Number(estimate) : null
  const invalidDuration = duration !== null && (!Number.isInteger(duration) || duration < 1 || duration > 1440)
  const aim = workspace.quests.find((q) => q.id === questId)

  async function save() {
    setSaving(true)
    const changes: Extract<Command, { _tag: "UpdateTask" }> = {
      _tag: "UpdateTask",
      id: task.id,
      ...(title.trim() === original.title ? {} : { title: title.trim() }),
      ...(notes === original.notes ? {} : { notes }),
      ...(day === original.day ? {} : { day }),
      ...(questId === original.questId ? {} : { questId }),
      ...(duration === original.durationMinutes ? {} : { durationMinutes: duration }),
    }
    const ok = Object.keys(changes).length === 2 || await send(changes)
    setSaving(false)
    if (ok) router.back()
  }

  return <ScrollView style={styles.screen} contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
    <SheetHeader title="Task" save={() => void save()} disabled={saving || stale || !title.trim() || invalidDuration} />
    <View style={styles.card}>
      <TextInput accessibilityLabel="Task title" placeholder="Title" style={styles.field} value={title} onChangeText={setTitle} />
      <View style={styles.line} />
      <TextInput accessibilityLabel="Notes" placeholder="Notes" placeholderTextColor={colors.secondary}
        multiline value={notes} onChangeText={setNotes} style={[styles.field, { minHeight: 100 }]} />
    </View>
    <View style={styles.card}>
      <View style={styles.row}>
        <Text style={[styles.label, styles.flex]}>Aim</Text>
        <SelectMenu title={aim ? aim.title : "None"} choices={[
          { title: "None", pick: () => setQuest(null) },
          ...workspace.quests.filter((q) => q.status === "active" || q.id === questId).map((q) => ({ title: q.title, id: q.id, pick: () => setQuest(q.id) })),
        ]} />
      </View>
      <View style={styles.line} />
      <View style={styles.row}>
        <Text style={[styles.label, styles.flex]}>Day</Text>
        {day
          ? <><DateTimePicker value={parseDay(day)} mode="date" onValueChange={(_, date) => setDay(toDay(date))} />
            <Pressable accessibilityRole="button" onPress={() => setDay(null)}><Text style={styles.buttonText}>Clear</Text></Pressable></>
          : <Pressable accessibilityRole="button" onPress={() => setDay(toDay())}><Text style={styles.buttonText}>Schedule</Text></Pressable>}
      </View>
      <View style={styles.line} />
      <View style={styles.row}>
        <Text style={[styles.label, styles.flex]}>Estimate (min)</Text>
        <TextInput accessibilityLabel="Estimate in minutes" keyboardType="number-pad" value={estimate} onChangeText={setEstimate}
          placeholder="None" placeholderTextColor={colors.secondary} style={[styles.field, { textAlign: "right", minWidth: 90 }]} />
      </View>
      {invalidDuration && <Text style={[styles.caption, { padding: 12, color: colors.red }]}>Enter 1 to 1440 minutes.</Text>}
    </View>
  </ScrollView>
}

export default function TaskSheet() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { workspace } = usePlanner()
  const task = workspace?.tasks.find((t) => t.id === id)
  return workspace && task ? <TaskForm key={task.id} task={task} workspace={workspace} />
    : <View style={styles.sheet}><Text style={styles.label}>Task unavailable.</Text></View>
}
