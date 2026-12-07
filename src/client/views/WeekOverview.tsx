import { type CSSProperties } from "react"
import { dayStart, label, weekRangeLabel } from "../../shared/dates.ts"
import { dur } from "../lib/format.ts"
import type { Entry, Workspace } from "../../shared/domain.ts"
import { useDrop } from "../components/drop.ts"
import { GhostColumn, sharedRange } from "../components/Ghost.tsx"
import { QuickAdd } from "../components/QuickAdd.tsx"
import { TaskRow } from "../components/TaskRow.tsx"
import { ribbonDays, weekLabel } from "../lib/days.ts"
import { dayBounds, msByQuest, questMsInDays, type QuestMap, tasksOn } from "../lib/derive.ts"
import { setDay, setOverlay, useView } from "../state.ts"
import { AIM, NO_AIM } from "../words.ts"

interface Props {
  ws: Workspace
  quests: QuestMap
  entries: readonly Entry[]
  now: number
  today: string
}

export function WeekOverview(props: Props) {
  const { ws, entries, today, now } = props
  const show = useView((s) => s.overlay === "week")
  const sel = useView((s) => s.day)
  const days = ribbonDays(sel)
  const aimMs = questMsInDays(entries, days)
  const target = ws.settings.weeklyTargetHours * 3600000
  const lived = days.filter((d) => d <= today)
  const span = sharedRange(entries, lived, ws.settings.dayStartHour, lived.includes(today) ? (now - dayStart(today)) / 60000 : null)
  const future = days[0] > today
  return (
    <div className={`wov${show ? " show" : ""}`} role="dialog" aria-label="Week overview" aria-hidden={!show}>
      <div className="wh">
        <h2>
          {weekLabel(sel, today)}
          <span className="dim">.</span>
        </h2>
        <span className="wsub">
          {weekRangeLabel(sel)}
          {!future && (
            <>
              {" · "}
              <span className="num">{dur(aimMs)}</span> on {AIM.many}, target <span className="num">{dur(target)}</span>
            </>
          )}
        </span>
        <button className="wesc" onClick={() => setOverlay(null)}>
          <span className="khint">
            <kbd>W</kbd> or <kbd>Esc</kbd> close
          </span>
          <span className="thint">Close</span>
        </button>
      </div>
      {show && (
        <div className="wgrid">
          {days.map((d) => (
            <WeekCol key={d} {...props} day={d} span={span} />
          ))}
        </div>
      )}
    </div>
  )
}

function WeekCol({ ws, quests, entries, now, today, day, span }: Props & { day: string; span: [number, number] }) {
  const past = day < today
  const isToday = day === today
  const { over, props } = useDrop(past ? null : { day, end: true })
  const all = tasksOn(ws, day)
  const open = all.filter((t) => !t.done)
  const done = all.length - open.length
  const [a, b] = dayBounds(day)
  const by = [...msByQuest(entries, a, b).entries()].sort((x, y) => (x[0] === "") !== (y[0] === "") ? (x[0] === "" ? 1 : -1) : y[1] - x[1])
  const logged = by.reduce((s, [, ms]) => s + ms, 0)
  const cap = isToday ? 4 : 6
  const color = (q: string) => (q ? (quests.get(q)?.color ?? "var(--ink-3)") : "var(--ink-3)")
  const cls = ["wcol", "pane", past && "past", isToday && "today", over && "over"].filter(Boolean).join(" ")
  return (
    <section className={cls} {...props}>
      <button
        className="wch"
        onClick={() => {
          setDay(day)
          setOverlay(null)
        }}
      >
        <b>
          {label.weekdayShort(day)} {label.dayNum(day)}
        </b>
        {isToday && <span className="today-tag">today</span>}
        <span className="m num">{day <= today ? (logged >= 60000 ? dur(logged) : "") : open.length ? `${open.length} open` : ""}</span>
      </button>
      {day <= today && (
        <div className="wsum">
          <span className={`wbar${logged >= 60000 ? "" : " empty"}`} aria-hidden="true">
            {by.map(([q, ms]) => (
              <i key={q || "other"} style={{ flexGrow: ms, "--c": color(q) } as CSSProperties} />
            ))}
          </span>
          {logged < 60000 && <div className="wa more">Nothing logged</div>}
          {by.slice(0, 3).map(([q, ms]) => (
            <div key={q || "other"} className="wa" style={{ "--c": color(q) } as CSSProperties}>
              <i />
              <span className="wn">{q ? (quests.get(q)?.title ?? "?") : NO_AIM}</span>
              <span className="num">{dur(ms)}</span>
            </div>
          ))}
          {by.length > 3 && <div className="wa more">and {by.length - 3} more</div>}
        </div>
      )}
      <div className="wl cmp">
        {open.slice(0, cap).map((t) => (
          <TaskRow key={t.id} task={t} quest={quests.get(t.questId ?? "")} running={ws.timer?.taskId === t.id} showPlay={false} />
        ))}
        {open.length > cap && <div className="wsep">and {open.length - cap} more</div>}
        {past && done > 0 && <div className="wsep">{done} done</div>}
        {!past && <QuickAdd day={day} placeholder="Add" />}
      </div>
      {day <= today ? (
        <div className="wg">
          <GhostColumn ws={ws} quests={quests} entries={entries} day={day} now={now} today={today} span={span} />
        </div>
      ) : (
        <div className="wg" />
      )}
    </section>
  )
}
