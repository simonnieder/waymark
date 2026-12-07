import { type CSSProperties, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { addDays, dayStart, diffDays, label, startOfWeek, weekDays } from "../../shared/dates.ts"
import { dur } from "../lib/format.ts"
import type { Entry, Workspace } from "../../shared/domain.ts"
import { ensureRange } from "../api.ts"
import { useDrop } from "../components/drop.ts"
import { GhostColumn, sharedRange } from "../components/Ghost.tsx"
import { QuickAdd } from "../components/QuickAdd.tsx"
import { TaskRow } from "../components/TaskRow.tsx"
import { weekLabel } from "../lib/days.ts"
import { dayBounds, msByQuest, questMsInDays, type QuestMap, tasksOn } from "../lib/derive.ts"
import { monthSpanLabel, mountWindow, scrollFor, STRIP_AHEAD, STRIP_BACK, STRIP_GAP, stripLayout, visibleSpan } from "../lib/strip.ts"
import { setDay, setOverlay, useView } from "../state.ts"
import { AIM, NO_AIM } from "../words.ts"

interface Props {
  ws: Workspace
  quests: QuestMap
  entries: readonly Entry[]
  now: number
  today: string
}

/** What the strip shows: first and last (partly) visible day, and the day it is focused on. */
interface Visible {
  first: string
  last: string
  focus: string
}

export function WeekOverview(props: Props) {
  const { ws, entries, today } = props
  const show = useView((s) => s.overlay === "week")
  const sel = useView((s) => s.day)
  const [vis, setVis] = useState<Visible | null>(null)
  // Bumped by the Today button: scroll back even when today is already in view.
  const [jump, setJump] = useState(0)
  const focus = vis?.focus ?? sel
  const week = weekDays(focus)
  const aimMs = questMsInDays(entries, week)
  const target = ws.settings.weeklyTargetHours * 3600000
  const future = week[0] > today
  const atToday = !!vis && vis.first <= today && today <= vis.last
  return (
    <div className={`wov${show ? " show" : ""}`} role="dialog" aria-label="Week overview" aria-hidden={!show}>
      <div className="wh">
        <h2>
          {vis ? monthSpanLabel(vis.first, vis.last) : label.monthYear(sel)}
          <span className="dim">.</span>
        </h2>
        <span className="wsub">
          {weekLabel(focus, today)}
          {!future && (
            <>
              {" · "}
              <span className="num">{dur(aimMs)}</span> on {AIM.many}, target <span className="num">{dur(target)}</span>
            </>
          )}
        </span>
        <span className="wact">
          <button
            className={`chip${atToday ? "" : " on"}`}
            onClick={() => {
              setDay(today)
              setJump((n) => n + 1)
            }}
          >
            Today
          </button>
          <button className="wesc" onClick={() => setOverlay(null)}>
            <span className="khint">
              <kbd>W</kbd> or <kbd>Esc</kbd> close
            </span>
            <span className="thint">Close</span>
          </button>
        </span>
      </div>
      {show && <Strip {...props} sel={sel} jump={jump} onVisible={setVis} />}
    </div>
  )
}

const TOTAL = STRIP_BACK + STRIP_AHEAD + 1

/**
 * Day columns side by side in one sideways-scrolling row, from years back to years ahead.
 * Only the columns near the viewport are mounted; days coming into view get their tasks
 * loaded (recurring copies materialized) as they approach.
 */
function Strip(props: Props & { sel: string; jump: number; onVisible: (v: Visible) => void }) {
  const { ws, entries, now, today, sel, jump, onVisible } = props
  // Fixed while open, so a day rollover does not shift every column.
  const [base] = useState(() => addDays(today, -STRIP_BACK))
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const { colW, stride, lead } = stripLayout(width)
  const [win, setWin] = useState<{ from: number; to: number } | null>(null)
  const index = (day: string) => Math.max(0, Math.min(TOTAL - 1, diffDays(base, day)))

  useLayoutEffect(() => {
    const el = ref.current!
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const shown = useRef<Visible | null>(null)
  // Read what is in view; mount columns and report the visible days.
  const sync = () => {
    const el = ref.current
    if (!el || !width) return
    const { first, last } = visibleSpan(el.scrollLeft, width, stride, TOTAL)
    const w = mountWindow(first, last, TOTAL)
    setWin((cur) => (cur && cur.from === w.from && cur.to === w.to ? cur : w))
    const slot = Math.min(TOTAL - 1, Math.round(el.scrollLeft / stride) + lead)
    const v = { first: addDays(base, first), last: addDays(base, last), focus: addDays(base, slot) }
    const p = shown.current
    if (p && p.first === v.first && p.last === v.last && p.focus === v.focus) return
    shown.current = v
    onVisible(v)
  }

  // First layout: open with the selected day (usually today) near the left edge. After that, a
  // width change keeps the same day at the left edge.
  const laid = useRef(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !width) return
    el.scrollLeft = laid.current ? (el.scrollLeft / laid.current) * stride : scrollFor(index(sel), stride, lead)
    laid.current = stride
    sync()
  }, [stride])

  // h/l, [ ] and the Today button move the selected day: bring it into view.
  const seen = useRef({ sel, jump })
  useEffect(() => {
    const el = ref.current
    const prev = seen.current
    seen.current = { sel, jump }
    if (!el || !laid.current || (prev.sel === sel && prev.jump === jump)) return
    const left = index(sel) * stride
    const inView = left >= el.scrollLeft - 1 && left + colW <= el.scrollLeft + width + 1
    if (inView && prev.jump === jump) return
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    el.scrollTo({ left: scrollFor(index(sel), stride, lead), behavior: smooth ? "smooth" : "auto" })
  }, [sel, jump])

  // A mouse wheel scrolls the strip sideways, unless the day list under it can scroll that way.
  useEffect(() => {
    const el = ref.current!
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return
      const list = (e.target as Element).closest?.(".wl")
      if (list && (e.deltaY > 0 ? list.scrollTop + list.clientHeight < list.scrollHeight - 1 : list.scrollTop > 0)) return
      e.preventDefault()
      el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  // Recurring copies exist only for loaded days: load the future part of what is near view.
  useEffect(() => {
    if (!win) return
    const last = addDays(base, win.to)
    if (last < today) return
    const first = addDays(base, win.from)
    const t = window.setTimeout(() => ensureRange(first > today ? first : today, last), 150)
    return () => window.clearTimeout(t)
  }, [win?.from, win?.to])

  // The past days of one week share a ghost-calendar scale, as when the overview showed one week.
  const spans = useMemo(() => new Map<string, [number, number]>(), [entries, now, today, ws.settings.dayStartHour])
  const spanFor = (day: string) => {
    const mon = startOfWeek(day)
    let s = spans.get(mon)
    if (!s) {
      const lived = weekDays(day).filter((d) => d <= today)
      s = sharedRange(entries, lived, ws.settings.dayStartHour, lived.includes(today) ? (now - dayStart(today)) / 60000 : null)
      spans.set(mon, s)
    }
    return s
  }

  const cols = []
  if (win && width) {
    for (let i = win.from; i <= win.to; i++) {
      const day = addDays(base, i)
      cols.push(
        <WeekCol
          key={day}
          ws={ws}
          quests={props.quests}
          entries={entries}
          now={now}
          today={today}
          day={day}
          sel={day === sel}
          span={day <= today ? spanFor(day) : null}
          left={i * stride}
          width={colW}
        />,
      )
    }
  }
  return (
    <div className="wgrid" ref={ref} onScroll={sync}>
      <div className="wtrack" style={{ width: TOTAL * stride - STRIP_GAP }}>
        {cols}
      </div>
    </div>
  )
}

type ColProps = Props & { day: string; sel: boolean; span: [number, number] | null; left: number; width: number }

const WeekCol = memo(function WeekCol({ ws, quests, entries, now, today, day, sel, span, left, width }: ColProps) {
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
  const cls = ["wcol", "pane", past && "past", isToday && "today", sel && "sel", over && "over"].filter(Boolean).join(" ")
  return (
    <section className={cls} style={{ left, width }} {...props}>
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
      {day <= today && span ? (
        <div className="wg">
          <GhostColumn ws={ws} quests={quests} entries={entries} day={day} now={now} today={today} span={span} />
        </div>
      ) : (
        <div className="wg" />
      )}
    </section>
  )
})
