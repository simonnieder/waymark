import * as Haptics from "expo-haptics"
import { router } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useRef, useState } from "react"
import { Alert, Pressable, Text, TextInput, View } from "react-native"
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable"
import { addDays, formatClock, relativeDay, toDay } from "../../../../src/shared/dates.ts"
import type { Task, Workspace } from "../../../../src/shared/domain.ts"
import { isPendingId } from "../../../../src/shared/optimistic.ts"
import { sortedDay } from "../../../../src/shared/order.ts"
import { estimateLabel, quickAddCommand } from "../../../../src/shared/quickAdd.ts"
import { usePlanner } from "../../../src/planner"
import { useClock } from "../../../src/time"
import { colors, IconButton, RowContextMenu, Screen, styles, type Choice } from "../../../src/ui"

function TimerCard({ task, workspace }: { task: Task; workspace: Workspace }) {
  const now = useClock(1000)
  const { send, stale } = usePlanner()
  const timer = workspace.timer!
  const aim = workspace.quests.find((q) => q.id === task.questId)
  return <View style={[styles.card, { padding: 16, gap: 12, borderLeftWidth: 4, borderLeftColor: aim?.color ?? colors.accent }]}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {aim?.icon
        ? <Text style={{ color: aim.color, fontSize: 19 }} accessibilityElementsHidden>{aim.icon}</Text>
        : <SymbolView name="timer" tintColor={colors.accent} size={19} />}
      <Text style={[styles.label, styles.flex]} numberOfLines={2}>{task.title}</Text>
    </View>
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text style={[styles.label, styles.flex, { fontSize: 44, fontWeight: "600", fontVariant: ["tabular-nums"] }]}>
        {formatClock(now - timer.start)}
      </Text>
      <IconButton icon="stop.circle.fill" label="Stop timer" disabled={stale} onPress={() => void send({ _tag: "StopTimer" })} />
    </View>
  </View>
}

function TaskRow({ task, ws, today }: { task: Task; ws: Workspace; today: string }) {
  const { send, stale } = usePlanner()
  const swipe = useRef<SwipeableMethods>(null)
  const pending = isPendingId(task.id)
  const editable = !stale && !pending
  const running = ws.timer?.taskId === task.id
  const aim = ws.quests.find((q) => q.id === task.questId)
  const list = sortedDay(ws.tasks, task.day)
  const pos = list.findIndex((t) => t.id === task.id)
  const details = [aim?.title, task.day && task.day < today ? relativeDay(task.day, today) : null,
    task.durationMinutes ? estimateLabel(task.durationMinutes) : null].filter(Boolean).join(" · ")
  const open = () => { if (!pending) router.push({ pathname: "/task", params: { id: task.id } }) }
  const done = () => {
    if (!editable) return
    void Haptics.selectionAsync()
    void send({ _tag: "SetTaskDone", id: task.id, done: !task.done })
  }
  const remove = () => Alert.alert("Delete task?", task.title, [
    { text: "Cancel", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => void send({ _tag: "DeleteTask", id: task.id }) },
  ])
  const move = (day: string | null, beforeId?: string) => void send({ _tag: "MoveTask", id: task.id, day, beforeId })
  const tomorrow = () => move(addDays(today, 1))
  const timer = () => void send(running ? { _tag: "StopTimer" } : { _tag: "StartTimer", taskId: task.id })
  const doneLabel = task.done ? "Reopen" : "Complete"
  const choices: Choice[] = [{ title: "Edit task", icon: "pencil", pick: open }]
  if (editable) {
    choices.push(
      { title: doneLabel, icon: task.done ? "arrow.uturn.backward" : "checkmark", pick: done },
      { title: running ? "Stop timer" : "Start timer", icon: running ? "stop" : "play", pick: timer },
      { title: "Move to tomorrow", icon: "calendar.badge.clock", pick: tomorrow },
    )
    if (pos > 0) choices.push({ title: "Move up", icon: "arrow.up", pick: () => move(task.day, list[pos - 1].id) })
    if (pos + 1 < list.length) choices.push({ title: "Move down", icon: "arrow.down", pick: () => move(task.day, list[pos + 2]?.id) })
    choices.push({ title: "Delete", icon: "trash", destructive: true, pick: remove })
  }

  return <ReanimatedSwipeable ref={swipe} enabled={editable} overshootLeft={false} overshootRight={false}
    renderLeftActions={() => <SwipeAction title={doneLabel} color={colors.green} onPress={() => { swipe.current?.close(); done() }} />}
    renderRightActions={() => <View style={{ flexDirection: "row" }}>
      <SwipeAction title="Tomorrow" color={colors.accent} onPress={() => { swipe.current?.close(); tomorrow() }} />
      <SwipeAction title="Delete" color={colors.red} onPress={() => { swipe.current?.close(); remove() }} />
    </View>}>
    <View style={[styles.row, { backgroundColor: colors.grouped, paddingLeft: 5, paddingRight: 4 }]}>
      <IconButton icon={task.done ? "checkmark.circle.fill" : "circle"} label={`${doneLabel} ${task.title}`} disabled={!editable} onPress={done} />
      <RowContextMenu choices={choices}>
        <Pressable onPress={open} accessibilityRole="button" disabled={pending} style={{ justifyContent: "center", minHeight: 44 }}>
          <Text style={[styles.label, task.done && { color: colors.secondary, textDecorationLine: "line-through" }]}>{task.title}</Text>
          {!!details && <Text style={styles.caption}>
            {aim?.icon ? <Text style={{ color: aim.color }}>{aim.icon} </Text> : null}{details}
          </Text>}
        </Pressable>
      </RowContextMenu>
      <IconButton icon={running ? "stop.circle.fill" : "play.circle"} label={running ? "Stop timer" : "Start timer"} disabled={!editable} onPress={timer} />
    </View>
  </ReanimatedSwipeable>
}

function SwipeAction({ title, color, onPress }: { title: string; color: typeof colors.accent; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={{ backgroundColor: color, justifyContent: "center", paddingHorizontal: 12 }}>
    <Text style={{ color: "white", fontWeight: "600" }}>{title}</Text>
  </Pressable>
}

export default function Today() {
  const { workspace: ws, send, stale } = usePlanner()
  const today = toDay(new Date(useClock(30_000)))
  const [input, setInput] = useState("")
  const [adding, setAdding] = useState(false)
  const command = ws ? quickAddCommand(input, ws.quests, today, { day: today }) : null
  const tasks = ws ? sortedDay(ws.tasks, today) : []
  const overdue = ws?.tasks.filter((t) => !t.done && t.day !== null && t.day < today)
    .sort((a, b) => a.day!.localeCompare(b.day!) || a.order - b.order) ?? []
  const running = ws?.timer && ws.tasks.find((t) => t.id === ws.timer!.taskId)

  async function add() {
    if (!command || adding || stale) return
    setAdding(true)
    if (await send(command)) setInput((value) => value === input ? "" : value)
    setAdding(false)
  }

  return <Screen>
    {ws && <>
      {running && <TimerCard task={running} workspace={ws} />}
      <View style={[styles.card, styles.row, { paddingLeft: 0, paddingRight: 5 }]}>
        <TextInput value={input} onChangeText={setInput} placeholder="New task  #aim @day ~30m" placeholderTextColor={colors.secondary}
          accessibilityLabel="Quick add task" style={[styles.field, styles.flex]} onSubmitEditing={() => void add()}
          returnKeyType="done" submitBehavior="submit" />
        <IconButton icon="plus.circle.fill" label="Add task" disabled={!command || adding || stale} onPress={() => void add()} />
      </View>
      {!!overdue.length && <View>
        <Text style={styles.heading}>Overdue</Text>
        <View style={styles.card}>
          {overdue.map((task, i) => <View key={task.id}>
            {i > 0 && <View style={styles.line} />}
            <TaskRow task={task} ws={ws} today={today} />
          </View>)}
        </View>
      </View>}
      {!!tasks.length && <View style={styles.card}>
        {tasks.map((task, i) => <View key={task.id}>
          {i > 0 && <View style={styles.line} />}
          <TaskRow task={task} ws={ws} today={today} />
        </View>)}
      </View>}
      {!tasks.length && <Text style={[styles.caption, { padding: 8 }]}>No tasks scheduled for today.</Text>}
    </>}
  </Screen>
}
