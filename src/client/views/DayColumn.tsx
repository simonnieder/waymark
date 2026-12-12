import { Fragment, type CSSProperties, useEffect, useMemo, useState } from "react"
import { label, relativeDay, timeOfDay } from "../../shared/dates.ts"
import type { Entry, Task, Workspace } from "../../shared/domain.ts"
import { AgentLine } from "../components/AgentLine.tsx"
import { DayReflection } from "../components/DayReflection.tsx"
import { useDrop } from "../components/drop.ts"
import { Glyph } from "../components/Glyph.tsx"
import { AimTag } from "../components/AimTag.tsx"
import { NowLine } from "../components/NowLine.tsx"
import { PhoneTools } from "../components/PhoneTools.tsx"
import { tapForScreenInfo } from "../components/ScreenInfo.tsx"
import { QuickAdd } from "../components/QuickAdd.tsx"
import { TaskRow } from "../components/TaskRow.tsx"
import { activity } from "../lib/activity.ts"
import { useStore } from "../lib/createStore.ts"
import { dayDistance, dur } from "../lib/format.ts"
import { dayLog, daySummary, type LogGroup } from "../lib/daylog.ts"
import { activeQuests, dayBounds, groupTasksByAim, msBetween, type QuestMap, taskLoggedMs, tasksOn } from "../lib/derive.ts"
import { patchView, setAimFilter, setGroupByAim, useView } from "../state.ts"
import { AIM, cap, NO_AIM } from "../words.ts"
import { moveTask } from "../lib/actions.ts"
import { openDetail } from "../lib/detail.ts"
import { allDoneOn, laterSuggestions } from "../lib/suggest.ts"

interface Props {
  ws: Workspace
  quests: QuestMap
  entries: readonly Entry[]
  now: number
  today: string
}

/** Open tasks for a day in list order (narrowed by the aim filter); on today the running task sits in the Now line instead. */
export function upNext(ws: Workspace, day: string, today: string, filter: string | null = null, grouped = false): Task[] {
  const open = tasksOn(ws, day).filter((t) => !t.done && !(day === today && ws.timer?.taskId === t.id) && matchesFilter(t.questId, filter))
  return grouped ? groupTasksByAim(open) : open
}

export const matchesFilter = (questId: string | null, filter: string | null) => filter === null || (questId ?? "") === filter

export interface FilterChip {
  key: string | null
  label: string
  count: number
  color?: string
}

/** The aim filter row: All, then aims in the queue (in order), then no aim. Keys 0–9 pick them. */
export function filterChips(ws: Workspace, day: string, today: string, filter: string | null): FilterChip[] {
  const open = upNext(ws, day, today)
  const count = (k: string) => open.filter((t) => (t.questId ?? "") === k).length
  const chips: FilterChip[] = [{ key: null, label: "All", count: open.length }]
  for (const q of activeQuests(ws)) {
    const n = count(q.id)
    if (n > 0 || filter === q.id) chips.push({ key: q.id, label: q.title, count: n, color: q.color })
  }
  const other = count("")
  if (other > 0 || filter === "") chips.push({ key: "", label: NO_AIM, count: other })
  return chips
}

export function DayColumn({ ws, quests, entries, now, today }: Props) {
  const day = useView((s) => s.day)
  const showDone = useView((s) => s.showDone)
  const flashId = useView((s) => s.flashId)
  const filter = useView((s) => s.aimFilter)
  const act = useStore(activity)
  const [swap, setSwap] = useState(false)
  const [shown, setShown] = useState(day)
  useEffect(() => {
    if (day === shown) return
    setSwap(true)
    const id = window.setTimeout(() => {
      setShown(day)
      setSwap(false)
    }, 140)
    return () => window.clearTimeout(id)
  }, [day, shown])

  const d = shown
  const past = d < today
  const isToday = d === today
  const grouped = useView((s) => s.groupByAim)
  const open = upNext(ws, d, today, filter, grouped)
  const chips = filterChips(ws, d, today, filter)
  // Rows rise in only on the column's first render, never when one is added or swaps its id.
  const born = useMemo(() => performance.now(), [d])
  const animate = performance.now() - born < 900
  const done = tasksOn(ws, d).filter((t) => t.done)
  const [a, b] = dayBounds(d)
  const logged = msBetween(entries, a, b)
  const running = ws.timer ? ws.tasks.find((t) => t.id === ws.timer!.taskId) : undefined
  const listDrop = useDrop(past ? null : { day: d, end: true })
  const recent = act && now - act.at < 2500 ? new Set(act.taskIds) : null

  const kind = past ? "past" : isToday ? "today" : "future"
  const names = {
    quest: (id: string) => quests.get(id)?.title,
    task: (id: string) => ws.tasks.find((t) => t.id === id)?.title,
  }
  const groups = dayLog(entries, d, names)
  const summary = daySummary({ kind, groups, aimName: names.quest, done: done.length, open: upNext(ws, d, today).length + (isToday && running && !running.done ? 1 : 0) })

  const addWord = isToday ? "today" : relativeDay(d, today) === "Tomorrow" ? "tomorrow" : label.weekdayLong(d)
  const doneList = done.length > 0 && (
    <>
      <div className="lbl">
        Done
        <span className="r">
          {isToday ? (
            <button className="linkish" onClick={() => patchView({ showDone: !showDone })} aria-expanded={showDone}>
              {showDone ? "Hide" : `Show ${done.length}`}
            </button>
          ) : (
            done.length
          )}
        </span>
      </div>
      {(past || showDone) && (
        <div className="list donelist">
          {done.map((t) => (
            <TaskRow key={t.id} task={t} quest={quests.get(t.questId ?? "")} loggedMs={taskLoggedMs(entries, t.id)} showPlay={false} droppable={false} />
          ))}
        </div>
      )}
    </>
  )
  const loggedList = groups.length > 0 && (
    <>
      <div className="lbl">
        {isToday ? "Logged today" : "Logged"}
        {groups.length > 1 && <span className="r">{dur(logged)}</span>}
      </div>
      <LogList groups={groups} quests={quests} total={logged} clock24={ws.settings.clock24} />
    </>
  )

  return (
    <div className={`col${swap ? " swap" : ""}`} key={d}>
      <div className="eyebrow rise" style={{ "--i": 0 } as CSSProperties}>
        {dayDistance(d, today)}
        <PhoneTools />
      </div>
      {/* Five quick taps on the date open the screen info overlay (for the iPhone app, which has no URL bar). */}
      <h1 className="rise" style={{ "--i": 0 } as CSSProperties} onClick={tapForScreenInfo}>
        {label.long(d)}
        <span className="dim">.</span>
      </h1>
      <p className="summary rise" style={{ "--i": 1 } as CSSProperties}>
        {summary}
      </p>
      {isToday && <NowLine ws={ws} quests={quests} next={open[0]} today={today} />}
      {!past && (
        <>
          <div className="queue-head">
            <div className="lbl">
              {isToday ? "Up next" : "Planned"}
              {open.length > 0 && <span className="r">{open.length}</span>}
            </div>
            {(chips[0].count > 0 || filter !== null) && (
              <div className={`afilter rise${chips.length <= 2 && filter === null ? " few" : ""}`} style={{ "--i": 1.5 } as CSSProperties} role="radiogroup" aria-label={`Filter by ${AIM.one}`}>
                {chips.map((c, i) => (
                  <button
                    key={c.key ?? "all"}
                    role="radio"
                    aria-checked={filter === c.key}
                    className={`fchip${filter === c.key ? " on" : ""}${c.count ? "" : " zero"}`}
                    onClick={() => setAimFilter(filter === c.key ? null : c.key)}
                    data-tip={i < 10 ? `${c.key === null ? "Show all" : c.key === "" ? `Tasks without an ${AIM.one}` : c.label}  ${i}` : undefined}
                  >
                    {c.key !== null && <Glyph quest={c.key === "" ? null : quests.get(c.key)} size={11} />}
                    <span className="fl">{c.key === null ? "All" : c.label}</span>
                    <span className="mono fc">{c.count}</span>
                  </button>
                ))}
              </div>
            )}
            {(chips[0].count > 0 || grouped) && (
              <button className={`fchip group-aim${grouped ? " on" : ""}`} aria-pressed={grouped} onClick={() => setGroupByAim(!grouped)}>
                Group by {AIM.one}
              </button>
            )}
          </div>
          <div className={`list${listDrop.over ? " over" : ""}`} {...listDrop.props}>
            {open.map((t, i) => (
              <Fragment key={t.id}>
                {grouped && (i === 0 || open[i - 1].questId !== t.questId) && (
                  <div className="queue-aim"><AimTag quest={quests.get(t.questId ?? "")} /></div>
                )}
                <TaskRow
                  showAim={!grouped}
                  task={t}
                  quest={quests.get(t.questId ?? "")}
                  loggedMs={taskLoggedMs(entries, t.id)}
                  running={ws.timer?.taskId === t.id}
                  flash={t.id === flashId || !!recent?.has(t.id)}
                  i={animate && i < 12 ? 2 + i * 0.5 : undefined}
                />
              </Fragment>
            ))}
          </div>
          <QuickAdd day={d} shortcut placeholder={`Add to ${addWord} · #${AIM.one} @day`} />
          {allDoneOn(ws, d, today, filter) && <LaterPicks tasks={laterSuggestions(ws, d, today, filter)} quests={quests} day={d} today={today} addWord={addWord} />}
        </>
      )}

      {isToday ? (
        <>
          {loggedList}
          {doneList}
        </>
      ) : past ? (
        <>
          {loggedList}
          {doneList}
          {!groups.length && !done.length && (
            <p className="empty">
              Forgot to track it? <span className="wide-only">Drag on the calendar</span>
              <span className="phone-only">Open Logged time</span> to add time after the fact.
            </p>
          )}
        </>
      ) : (
        doneList
      )}

      <DayReflection key={d} ws={ws} day={d} today={today} />

      <AgentLine />
    </div>
  )
}

/** Once a day is all done: a few tasks from later and the coming days, each one tap from joining the day. */
function LaterPicks({ tasks, quests, day, today, addWord }: { tasks: Task[]; quests: QuestMap; day: string; today: string; addWord: string }) {
  if (!tasks.length) return null
  return (
    <div className="laterpicks rise">
      <p className="lp-head">All done. Pick something from later?</p>
      {tasks.map((t) => {
        const q = quests.get(t.questId ?? "")
        return (
          <div key={t.id} className="lp-row" style={{ "--c": q?.color ?? "var(--ink-3)" } as CSSProperties}>
            <button className="lp-t linkish" onClick={() => openDetail(t.id)} data-tip="Open details">
              {t.title}
            </button>
            <AimTag quest={q} />
            {t.day && <span className="lp-when">{relativeDay(t.day, today)}</span>}
            <button className="chip lp-add" onClick={() => void moveTask(t.id, day, { toEnd: true, undoToast: true })} data-tip={`Move to ${addWord}`} aria-label={`Move ${t.title} to ${addWord}`}>
              {cap(addWord)}
            </button>
          </div>
        )
      })}
    </div>
  )
}

/** Logged time grouped by aim: share bar, sessions and span, and any titles that say more than the aim's name. */
function LogList({ groups, quests, total, clock24 }: { groups: LogGroup[]; quests: QuestMap; total: number; clock24: boolean }) {
  return (
    <div className="loglist">
      {groups.map((g) => {
        const q = quests.get(g.key)
        const span = `${timeOfDay(g.from, clock24)}–${timeOfDay(g.to, clock24)}`
        return (
          <div key={g.key || "other"} className="lg-group" style={{ "--c": q?.color ?? "var(--ink-3)" } as CSSProperties}>
            <div className="lg-head">
              <Glyph quest={q} size={12} />
              <span className="lg-name">{q ? q.title : NO_AIM}</span>
              <span className="lg-meta">
                {g.sessions > 1 ? `${g.sessions} sessions, ` : ""}
                {span}
              </span>
              <span className="lg-bar" aria-hidden="true">
                <i style={{ width: `${Math.max(3, (g.ms / Math.max(1, total)) * 100)}%` }} />
              </span>
              <span className="lg-dur num">{dur(g.ms)}</span>
            </div>
            {g.items.map((it) => (
              <div key={it.title} className="lg-item">
                <span className="lg-t">{it.title}</span>
                {it.count > 1 && <span className="lg-meta">×{it.count}</span>}
                <span className="lg-dur num">{dur(it.ms)}</span>
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}
