import { type CSSProperties, useMemo } from "react"
import { addDays, diffDays, label, startOfWeek } from "../../shared/dates.ts"
import { type AimStats, aimStats } from "../lib/daylog.ts"
import { dur } from "../lib/format.ts"
import { hours1 } from "../../shared/review.ts"
import { HoursInput } from "../components/HoursInput.tsx"
import "../settings.css"
import type { Entry, Quest, Workspace } from "../../shared/domain.ts"
import { send } from "../api.ts"
import { useDrop } from "../components/drop.ts"
import { BackHint } from "../components/BackHint.tsx"
import { Glyph } from "../components/Glyph.tsx"
import { QuickAdd } from "../components/QuickAdd.tsx"
import { TaskRow } from "../components/TaskRow.tsx"
import { activeQuests, type QuestMap } from "../lib/derive.ts"
import { toggleAim, useView } from "../state.ts"
import { AIM, cap, NO_AIM } from "../words.ts"
import { AimEditor, AimTools, CompletedAims, CompletionNote, DeleteAimDialog, Grip, useAimReorder, useAimUi } from "./AimManage.tsx"

interface Props {
  ws: Workspace
  quests: QuestMap
  entries: readonly Entry[]
  today: string
}

/** Your aims, as a view beside the rail: each with its hours, weekly goal and later list. */
export function AimsView(props: Props) {
  const { ws } = props
  const active = activeQuests(ws)
  const aims: Array<Quest | null> = [...active, null]
  const reorder = useAimReorder(active.map((q) => q.id))
  const stats = useMemo(() => aims.map((q) => aimStats(props.entries, q?.id ?? null, props.today)), [props.entries, props.today, ws.quests])
  // One scale for every sparkline, so a tall bar means the same hours on each row.
  const max = Math.max(3600000, ...stats.flatMap((s) => s.weeks))
  return (
    <main className="pane aimsv" aria-label={cap(AIM.many)}>
      <div className="scroll">
        <div className="acol">
          <div className="dh">
            <h2>
              Your {AIM.many}
              <span className="dim">.</span>
            </h2>
            <BackHint />
          </div>
          <p className="dsub">Hours per week over the last two months. Open one to see its later list. Drag the grip to reorder.</p>
          <CompletionNote ws={ws} />
          <div className={`aims-list${reorder.dragging ? " reordering" : ""}`}>
            {aims.map((q, i) => (
              <Aim key={q?.id ?? ""} {...props} quest={q} max={max} st={stats[i]} reorder={reorder} />
            ))}
          </div>
          <NewAim />
          <CompletedAims ws={ws} entries={props.entries} />
        </div>
      </div>
      <DeleteAimDialog ws={ws} entries={props.entries} />
    </main>
  )
}

function Aim({ ws, quests, entries, today, quest, max, st, reorder }: Props & { quest: Quest | null; max: number; st: AimStats; reorder: ReturnType<typeof useAimReorder> }) {
  const key = quest?.id ?? ""
  const open = useView((s) => s.openAims.includes(key))
  const flash = useAimUi((s) => s.flashId === key)
  const { over, props } = useDrop({ later: quest?.id ?? null })
  const qid = quest?.id ?? null
  const later = ws.tasks.filter((t) => t.day === null && t.questId === qid && !t.done).sort((a, b) => a.order - b.order)
  const planned = ws.tasks.filter((t) => t.questId === qid && t.day !== null && t.day >= today && !t.done).length
  const idle = !st.last || diffDays(st.last, today) > 28
  const goal = quest?.weeklyGoalHours ?? null
  const meta = goal ? `${hours1(st.week)} of ${goal} h` : st.week >= 60000 ? `${dur(st.week)} this week` : st.last ? `last ${st.last === today ? "today" : diffDays(st.last, today) === 1 ? "yesterday" : label.dayMonth(st.last)}` : "no time yet"
  if (!quest && !st.total && !later.length) return null
  return (
    <div
      className={`aim${open ? " open" : ""}${over ? " over" : ""}${idle ? " idle" : ""}${quest && reorder.dragging === quest.id ? " dragging" : ""}${flash ? " flash" : ""}`}
      data-aim={key}
      style={quest ? reorder.style(quest.id) : undefined}
      {...props}
    >
      <div className="aim-top">
      {quest ? <Grip quest={quest} onPointerDown={reorder.onGripDown(quest.id)} /> : <span className="aim-grip none" aria-hidden="true" />}
      <button className="aim-head" onClick={() => toggleAim(key)} onKeyDown={quest ? reorder.onKey(quest.id) : undefined} aria-expanded={open} aria-keyshortcuts={quest ? "Alt+ArrowUp Alt+ArrowDown" : undefined}>
        <svg className="car" viewBox="0 0 10 10">
          <path d="M3.5 2 6.8 5 3.5 8" />
        </svg>
        <Glyph quest={quest} size={14} />
        <span className="nm">{quest ? quest.title : NO_AIM}</span>
        {later.length > 0 && <span className="later-n">{later.length} later</span>}
        <span className="spark" style={{ "--c": quest?.color ?? "var(--ink-3)" } as CSSProperties} data-tip={sparkTip(st.weeks, today)} aria-hidden="true">
          {st.weeks.map((ms, i) => (
            <i key={i} className={ms ? "" : "z"} style={{ height: `${ms ? Math.max(12, (ms / max) * 100) : 0}%` }} />
          ))}
        </span>
        <span className="cnt num" data-tip={goal ? "This week, against the weekly goal" : undefined}>{meta}</span>
      </button>
      </div>
      <div className="aim-body">
        <div>
          <div className="inner">
            {quest && <AimEditor quest={quest} />}
            {quest && (
              <div className="aim-goal">
                <span className="gp">
                  Weekly goal
                  {goal ? (
                    <span className="gbar" style={{ "--c": quest.color } as CSSProperties} aria-hidden="true">
                      <i style={{ width: `${Math.min(100, (st.week / (goal * 3_600_000)) * 100)}%` }} />
                    </span>
                  ) : null}
                </span>
                <HoursInput
                  value={goal}
                  label={`Weekly goal for ${quest.title}, in hours`}
                  allowEmpty
                  onSave={(h) => void send({ _tag: "UpdateQuest", id: quest.id, weeklyGoalHours: h })}
                />
              </div>
            )}
            <div className="sect">
              <span>Later</span>
              <span className="num">
                {[st.total ? `${dur(st.total)} logged in all` : "", planned ? `${planned} planned` : ""].filter(Boolean).join(" · ")}
              </span>
            </div>
            {later.length ? (
              later.map((t) => <TaskRow key={t.id} task={t} quest={quests.get(t.questId ?? "")} showAim={false} showPlay={false} />)
            ) : (
              <div className="sect quiet">Nothing waiting. Add something below, or drag a task here.</div>
            )}
            <QuickAdd day={null} questId={qid} placeholder="Add to later" />
            {quest && <AimTools quest={quest} entries={entries} />}
          </div>
        </div>
      </div>
    </div>
  )
}

function sparkTip(weeks: number[], today: string) {
  const start = startOfWeek(today)
  return weeks
    .map((ms, i) => `${label.dayMonth(addDays(start, 7 * (i - weeks.length + 1)))}: ${ms ? dur(ms) : "–"}`)
    .join("\n")
}

function NewAim() {
  return (
    <div className="add newaim">
      <span className="plus">+</span>
      <input
        placeholder={`New ${AIM.one}`}
        aria-label={`New ${AIM.one}`}
        autoComplete="off"
        onKeyDown={(e) => {
          const v = e.currentTarget.value.trim()
          if (e.key === "Enter" && v) {
            e.currentTarget.value = ""
            void send({ _tag: "AddQuest", title: v })
          }
        }}
      />
    </div>
  )
}
