import { addDays, dayStart, startOfWeek } from "../shared/dates.ts"
import type { Settings, Workspace } from "../shared/domain.ts"
import { type Ctx, type Draft, defaultWindow, materialize } from "./reducer.ts"

export const defaultSettings: Settings = {
  theme: "system",
  weeklyTargetHours: 15,
  hideOther: false,
  clock24: true,
  newTaskPosition: "bottom",
  dayStartHour: 7,
}

export const emptyWorkspace = (): Workspace => ({
  version: 1,
  revision: 0,
  quests: [],
  tasks: [],
  series: [],
  entries: [],
  timer: null,
  reflections: {},
  settings: defaultSettings,
})

/**
 * A small, believable demo workspace for first run: three quests, a dozen
 * tasks spread over the current week, some logged time, and a weekday
 * "Plan tomorrow" routine.
 */
export function seedWorkspace(ctx: Ctx): Workspace {
  const { now, today } = ctx
  const mon = startOfWeek(today)
  const day = (offset: number) => addDays(mon, offset)
  const at = (d: string, h: number, m = 0) => dayStart(d) + (h * 60 + m) * 60_000

  const d: Draft = { ...emptyWorkspace(), quests: [], tasks: [], series: [], entries: [], reflections: {}, reviews: {}, settings: { ...defaultSettings } }

  const quest = (title: string, description: string, color: string, icon: string) => {
    const id = ctx.newId()
    d.quests.push({ id, title, description, color, icon, status: "active", order: d.quests.length + 1, createdAt: now, completedAt: null })
    return id
  }
  const ship = quest("Ship Waymark 1.0", "Get the planner to a state I use every day, then share it.", "#d9643a", "⚑")
  const run = quest("Run a half marathon", "Spring race. Three runs a week, long run on the weekend.", "#2f9e6e", "◎")
  const spanish = quest("Conversational Spanish", "Hold a 20-minute conversation by summer.", "#3a7bd9", "✦")

  const task = (
    title: string,
    questId: string | null,
    dayOffset: number | null,
    opts: { start?: [number, number]; duration?: number; notes?: string } = {},
  ) => {
    const taskDay = dayOffset === null ? null : day(dayOffset)
    const id = ctx.newId()
    const done = taskDay !== null && taskDay < today
    d.tasks.push({
      id,
      title,
      notes: opts.notes ?? "",
      questId,
      day: taskDay,
      startMinute: opts.start ? opts.start[0] * 60 + opts.start[1] : null,
      durationMinutes: opts.duration ?? null,
      done,
      doneAt: done && taskDay ? at(taskDay, 18) : null,
      order: d.tasks.filter((t) => t.day === taskDay).length + 1,
      createdAt: now,
      seriesId: null,
    })
    return { id, day: taskDay, questId, title }
  }

  const sketch = task("Sketch the week view", ship, 0, { start: [9, 0], duration: 90 })
  const easyRun = task("Easy run, 6 km", run, 1, { start: [7, 15], duration: 40 })
  const vocab = task("Anki: 50 new words", spanish, 1)
  const api = task("Wire the command API", ship, 2, { start: [9, 30], duration: 120, notes: "One POST endpoint, typed commands, undo." })
  task("Tempo run, 8 km", run, 3, { start: [7, 0], duration: 50 })
  const podcast = task("Listen: Coffee Break Spanish ep. 12", spanish, 4)
  task("Long run, 14 km", run, 6, { start: [8, 30], duration: 90 })
  task("Write the README", ship, 6, { notes: "Install, env vars, MCP setup." })
  task("Book physio appointment", null, 6)
  task("Italki lesson", spanish, 7, { start: [18, 0], duration: 60 })
  task("Polish timer interactions", ship, 8, { start: [10, 0], duration: 90 })
  task("Buy new running shoes", run, null)
  task("Try the Duolingo stories", spanish, null)

  const entry = (t: { id: string; questId: string | null; title: string }, d0: string, h: number, m: number, minutes: number) => {
    const start = at(d0, h, m)
    const end = start + minutes * 60_000
    if (end <= now) d.entries.push({ id: ctx.newId(), taskId: t.id, questId: t.questId, title: t.title, start, end })
  }
  entry(sketch, day(0), 9, 5, 95)
  entry(easyRun, day(1), 7, 20, 38)
  entry(vocab, day(1), 21, 0, 25)
  entry(api, day(2), 9, 30, 135)
  entry(api, day(2), 14, 0, 70)
  entry(podcast, day(4), 12, 30, 30)
  d.entries.push({ id: ctx.newId(), taskId: null, questId: null, title: "Inbox zero", start: at(day(3), 16, 0), end: at(day(3), 16, 45) })

  d.series.push({
    id: ctx.newId(),
    title: "Plan tomorrow",
    notes: "Pick tomorrow's three most important tasks.",
    questId: null,
    rule: { freq: "weekly", interval: 1, weekdays: [0, 1, 2, 3, 4], start: mon, until: null },
    startMinute: 17 * 60 + 30,
    durationMinutes: 15,
    skipped: [],
  })
  const [from, to] = defaultWindow(today)
  materialize(d, from, to, ctx)
  for (const t of d.tasks) {
    if (t.seriesId && t.day && t.day < today) {
      t.done = true
      t.doneAt = at(t.day, 17, 45)
    }
  }

  d.reflections[day(2)] = "Good deep-work morning on the API. Afternoon got fragmented by email."
  return d
}
