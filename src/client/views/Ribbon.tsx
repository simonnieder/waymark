import { type CSSProperties, type DragEvent, useEffect, useRef, useState } from "react"
import { hoursDecimal, label, startOfWeek } from "../../shared/dates.ts"
import { dur } from "../lib/format.ts"
import type { Entry, Workspace } from "../../shared/domain.ts"
import { useDrop } from "../components/drop.ts"
import { dayBounds, msBetween, msByQuest, questMsInDays, type QuestMap } from "../lib/derive.ts"
import { pageWeek, ribbonDays, weekLabel } from "../lib/days.ts"
import { drag, setDay, toggleOverlay, useView } from "../state.ts"
import { AIM, cap, NO_AIM } from "../words.ts"

interface Props {
  ws: Workspace
  quests: QuestMap
  entries: readonly Entry[]
  today: string
}

/** A day's bar is full at the week's busiest day, or at this many hours if every day was light. */
const MIN_SCALE = 3 * 3600000

/** One quiet strip: Monday–Sunday as columns, paged a week at a time. */
export function Ribbon({ ws, quests, entries, today }: Props) {
  const sel = useView((s) => s.day)
  const days = ribbonDays(sel)
  const away = startOfWeek(sel) !== startOfWeek(today)
  const aimMs = questMsInDays(entries, days)
  const scale = Math.max(MIN_SCALE, ...days.map((d) => msBetween(entries, ...dayBounds(d))))
  const target = ws.settings.weeklyTargetHours * 3600000

  return (
    <nav className="ribbon pane" aria-label="Days">
      <WeekArrow dir={-1} sel={sel} />
      <div className="days">
        {days.map((d) => (
          <DayCol key={d} ws={ws} quests={quests} entries={entries} day={d} today={today} selected={d === sel} scale={scale} />
        ))}
      </div>
      <WeekArrow dir={1} sel={sel} />
      <div className="tools">
        <div className="wk">
          <span className="wkname">{weekLabel(sel, today)}</span>
          {away && (
            <button className="linkish back" onClick={() => setDay(today)} data-tip="Back to this week  T">
              Today
            </button>
          )}
          <span className="btns">
            <button className="wkey" onClick={() => toggleOverlay("week")} aria-label="Week overview" data-tip="Week overview">
              W
            </button>
            <button className="wkey" onClick={() => toggleOverlay("aims")} aria-label={cap(AIM.many)} data-tip={cap(AIM.many)}>
              ⇧A
            </button>
          </span>
        </div>
        <div className="hrs" data-tip={`Logged on ${AIM.many} this week, against your weekly target`}>
          <span className="num got">{dur(aimMs)}</span>
          <span className="segs" aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => {
              const f = target ? Math.min(7, (aimMs / target) * 7) - i : 0
              return <i key={i} style={{ "--p": `${Math.max(0, Math.min(1, f)) * 100}%` } as CSSProperties} />
            })}
          </span>
          <span className="of num">{dur(target)}</span>
        </div>
      </div>
    </nav>
  )
}

/** Prev/next week. While a task is dragged over it, it pages after a short hover. */
function WeekArrow({ dir, sel }: { dir: 1 | -1; sel: string }) {
  const [hot, setHot] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearInterval(timer.current), [])
  const stop = () => {
    window.clearInterval(timer.current)
    timer.current = undefined
    setHot(false)
  }
  const selRef = useRef(sel)
  selRef.current = sel
  const page = () => setDay(pageWeek(selRef.current, dir))
  return (
    <button
      className={`wknav${hot ? " hot" : ""}`}
      onClick={page}
      aria-label={dir < 0 ? "Previous week" : "Next week"}
      data-tip={`${dir < 0 ? "Previous" : "Next"} week  ${dir < 0 ? "[" : "]"}`}
      onDragOver={(e: DragEvent) => {
        if (!drag.taskId) return
        e.preventDefault()
        e.dataTransfer.dropEffect = "move"
        if (timer.current === undefined) {
          setHot(true)
          timer.current = window.setInterval(page, 650)
        }
      }}
      onDragLeave={stop}
      onDrop={(e) => {
        e.preventDefault()
        stop()
      }}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d={dir < 0 ? "M10 3.5 5.5 8l4.5 4.5" : "M6 3.5 10.5 8 6 12.5"} />
      </svg>
    </button>
  )
}

function DayCol({ ws, quests, entries, day, today, selected, scale }: Props & { day: string; selected: boolean; scale: number }) {
  const past = day < today
  const { over, props } = useDrop(past ? null : { day })
  const open = ws.tasks.filter((t) => t.day === day && !t.done).length
  const [a, b] = dayBounds(day)
  const by = [...msByQuest(entries, a, b).entries()].sort((x, y) => (x[0] === "") !== (y[0] === "") ? (x[0] === "" ? 1 : -1) : y[1] - x[1])
  const logged = by.reduce((s, [, ms]) => s + ms, 0)
  const running = day === today && !!ws.timer
  const color = (q: string) => (q ? (quests.get(q)?.color ?? "var(--ink-3)") : "var(--ink-3)")
  const cls = ["dcol", past && "past", day === today && "today", selected && "sel", over && "over"].filter(Boolean).join(" ")
  const tip = [
    label.long(day),
    logged >= 30000 ? `${dur(logged)} logged` : null,
    ...by.filter(([, ms]) => ms >= 60000).map(([q, ms]) => `${q ? (quests.get(q)?.title ?? "?") : NO_AIM} ${dur(ms)}`),
    !past && open ? `${open} open` : null,
  ]
    .filter(Boolean)
    .join(" · ")
  const hasTime = logged >= 60000
  const fill = Math.min(1, logged / scale)

  return (
    <button className={cls} onClick={() => setDay(day)} aria-label={tip} aria-pressed={selected} data-tip={tip} {...props}>
      <span className="dl">
        <span className="dn">
          <span className="full">{label.weekdayShort(day)}</span>
          <span className="ini">{label.weekdayShort(day).slice(0, 1)}</span>
        </span>
        <span className="num dnum">{label.dayNum(day)}</span>
        {hasTime ? (
          <span className="hrs-l mono">
            <span className="full">{dur(logged)}</span>
            <span className="ini">{hoursDecimal(logged)}h</span>
          </span>
        ) : (
          !past &&
          open > 0 && (
            <span className="hrs-l open-l">
              {open}
              <span className="full"> open</span>
            </span>
          )
        )}
      </span>
      <span className={`dbar${hasTime ? "" : " empty"}`} aria-hidden="true">
        <span className="dfill" style={{ width: `${fill * 100}%` }}>
          {by.map(([q, ms]) => (
            <i key={q || "other"} style={{ flexGrow: ms, "--c": color(q) } as CSSProperties} />
          ))}
        </span>
        {running && <i className="live" />}
      </span>
    </button>
  )
}
