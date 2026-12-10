import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react"
import { addDays, label, startOfWeek, weekRangeLabel } from "../../shared/dates.ts"
import type { Task, Workspace } from "../../shared/domain.ts"
import { hours1, MAX_FOCUS_AIMS, type ReviewAim, type WeekStats, weekStats } from "../../shared/review.ts"
import { send } from "../api.ts"
import { AimTag } from "../components/AimTag.tsx"
import { Glyph } from "../components/Glyph.tsx"
import { Icon } from "../components/Icon.tsx"
import { hoursChars } from "../components/HoursInput.tsx"
import { activeQuests, type QuestMap } from "../lib/derive.ts"
import { listJoin } from "../lib/format.ts"
import { openReview, pageReviewWeek, planNextWeek, setReviewWeek, useReviewWeek, wireReviewHash } from "../lib/review.ts"
import { view } from "../state.ts"
import { toast } from "../ui.ts"
import { NO_AIM } from "../words.ts"
import { type AimLook, BlockChart, DayChart, Tooltip, useTip } from "./ReviewCharts.tsx"
import "../review.css"

wireReviewHash()

interface Props {
  ws: Workspace
  quests: QuestMap
  now: number
  today: string
}

/** Hours without a trailing ".0": 6, 2.5. */
const hrs = (ms: number) => String(Math.round(ms / 360_000) / 10)

/**
 * The weekly review: one calm column. Hours on aims against the target, each aim with its
 * time, a reflection, and the rest (tasks, day notes, next week's aims) folded under Details.
 */
export function ReviewView({ ws, quests, now, today }: Props) {
  const week = useReviewWeek()
  const stats = useMemo(() => weekStats(ws, week, now, today), [ws, week, now, today])
  const scroller = useRef<HTMLDivElement>(null)
  const { tip, bind, clear } = useTip()
  // One color and name per aim, shared by both charts and the Aims list.
  const look = useMemo<AimLook>(() => {
    const color = new Map(stats.perAim.map((a) => [a.questId, a.color]))
    return {
      colorOf: (id) => (id ? (quests.get(id)?.color ?? color.get(id) ?? "var(--rv-other)") : "var(--rv-other)"),
      nameOf: (id) => (id ? (quests.get(id)?.title ?? "(deleted aim)") : NO_AIM),
    }
  }, [stats, quests])
  // The Aims list's order; the day columns stack in the same order, biggest at the base.
  const rows = useMemo(() => stats.perAim.filter((a) => a.ms >= 60_000).sort((a, b) => b.ms - a.ms), [stats])
  const stack = useMemo(() => [...stats.perAim].sort((a, b) => b.ms - a.ms).map((a) => a.questId), [stats])

  // A new week starts at the top, without a stale tooltip.
  useEffect(() => {
    clear()
    scroller.current?.scrollTo({ top: 0 })
  }, [week])

  // [ and ] page weeks, like the ribbon. Capture so the day view's handler doesn't also move the day.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (view.get().overlay !== "review" || ev.metaKey || ev.ctrlKey || ev.altKey) return
      const el = ev.target as HTMLElement | null
      if (el?.matches?.("input, textarea, select") || el?.isContentEditable) return
      if (ev.key === "[" || ev.key === "]") {
        ev.preventDefault()
        ev.stopImmediatePropagation()
        pageReviewWeek(ev.key === "]" ? 1 : -1)
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [])

  return (
    <div className="rv">
      <main className="pane rv-main">
        <div className="scroll" ref={scroller}>
          <div className="rv-col">
            <WeekNav week={week} thisWeek={startOfWeek(today)} />
            <Headline stats={stats} />
            <div className="rv-pair">
              <section className="rv-sec">
                <h2 className="rv-h">Hours by day</h2>
                <DayChart stats={stats} order={stack} look={look} today={today} bind={bind} />
              </section>
              <section className="rv-sec">
                <div className="rv-hrow">
                  <h2 className="rv-h">Block by block</h2>
                  <span className="rv-st">Ringed: the longest block.</span>
                </div>
                <BlockChart stats={stats} look={look} today={today} now={now} clock24={ws.settings.clock24} fallbackStart={ws.settings.dayStartHour} bind={bind} />
              </section>
            </div>
            <div className="rv-pair">
              <Aims stats={stats} rows={rows} quests={quests} look={look} />
              <Reflect key={week} stats={stats} />
            </div>
            <Details key={`d${week}`} ws={ws} quests={quests} stats={stats} today={today} />
          </div>
        </div>
      </main>
      <Tooltip tip={tip} />
    </div>
  )
}

function WeekNav({ week, thisWeek }: { week: string; thisWeek: string }) {
  const atNow = week >= thisWeek
  return (
    <div className="rv-nav">
      <button className="rv-arrow" aria-label="Previous week" data-tip="Previous week  [" onClick={() => pageReviewWeek(-1)}>
        <Icon name="left" size={14} />
      </button>
      <span className="rv-range">{weekRangeLabel(week)}</span>
      <button className="rv-arrow" aria-label="Next week" data-tip="Next week  ]" disabled={atNow} onClick={() => pageReviewWeek(1)}>
        <Icon name="right" size={14} />
      </button>
      {!atNow && (
        <button className="chip rv-now" onClick={() => setReviewWeek(thisWeek)}>
          This week
        </button>
      )}
    </div>
  )
}

// ---- Headline: hours on aims against the weekly target --------------------------------------

function Headline({ stats: s }: { stats: WeekStats }) {
  const pct = s.targetMs > 0 ? Math.round(s.targetProgress * 100) : null
  const diff = Math.round((s.aimMs - s.prevAimMs) / 360_000) / 10
  const vs = s.prevAimMs < 60_000 ? null : diff === 0 ? "Same as last week." : `${Math.abs(diff).toFixed(1)} h ${diff > 0 ? "more" : "less"} than last week.`
  return (
    <section className="rv-head">
      <div className="rv-big">
        <span className="num">{hours1(s.aimMs)}</span>
        <span className="u">h on aims</span>
        {s.current ? <TargetEdit targetMs={s.targetMs} /> : s.targetMs > 0 && <span className="of">of {hrs(s.targetMs)} h</span>}
      </div>
      {pct !== null && (
        <div className="rv-meter" role="img" aria-label={`${pct}% of the weekly target`}>
          <i style={{ width: `${Math.min(100, s.targetProgress * 100)}%` }} />
        </div>
      )}
      <p className="rv-sub">{[pct !== null ? `${pct}% of your target.` : null, vs].filter(Boolean).join(" ") || " "}</p>
    </section>
  )
}

/** This week's target, edited in place. Saves to settings; past weeks keep the target they had. */
function TargetEdit({ targetMs }: { targetMs: number }) {
  const [editing, setEditing] = useState(false)
  const hours = Math.round((targetMs / 3_600_000) * 10) / 10
  if (!editing)
    return (
      <button type="button" className="rv-tgt" data-tip="Change the weekly target" onClick={() => setEditing(true)}>
        {targetMs > 0 ? `of ${hrs(targetMs)} h` : "set a target"}
      </button>
    )
  const commit = (raw: string) => {
    setEditing(false)
    const v = Number(raw.replace(",", "."))
    if (raw.trim() === "") return
    if (!Number.isFinite(v) || v < 0 || v > 168) return void toast("Hours must be between 0 and 168.", { tone: "error" })
    const next = Math.round(v * 10) / 10
    if (next !== hours) void send({ _tag: "UpdateSettings", patch: { weeklyTargetHours: next } })
  }
  return (
    <span className="rv-tgt edit">
      of
      <input
        autoFocus
        type="text"
        inputMode="decimal"
        defaultValue={hours || ""}
        onInput={(e) => {
          const el = e.currentTarget
          const clean = hoursChars(el.value)
          if (clean !== el.value) el.value = clean
        }}
        aria-label="Weekly target in hours"
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => commit(e.currentTarget.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === "Enter") e.currentTarget.blur()
          if (e.key === "Escape") {
            e.currentTarget.value = String(hours)
            setEditing(false)
          }
        }}
      />
      h
    </span>
  )
}

// ---- Aims: icon, name, hours, a thin bar ------------------------------------------------------

function Aims({ stats: s, rows, quests, look }: { stats: WeekStats; rows: readonly ReviewAim[]; quests: QuestMap; look: AimLook }) {
  // One scale for every bar: the biggest hours or goal, so 7.6 of 15 h reads as half full.
  const max = Math.max(1, ...rows.map((a) => Math.max(a.ms, a.goalMs ?? 0)))
  return (
    <section className="rv-sec">
      <h2 className="rv-h">Aims</h2>
      {!rows.length && <p className="rv-empty">{s.current ? "Nothing logged yet this week." : "Nothing logged that week."}</p>}
      <ul className="rv-aims">
        {rows.map((a) => {
          const q = a.questId ? quests.get(a.questId) : undefined
          const name = look.nameOf(a.questId)
          const color = look.colorOf(a.questId)
          return (
            <li key={a.questId ?? "other"} className="rv-aim">
              <Glyph quest={q} size={13} />
              <span className="n">{name}</span>
              <span className="v num">
                {hours1(a.ms)}
                {a.goalMs ? <span className="g"> / {hrs(a.goalMs)}</span> : null} h
              </span>
              <span className="bar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (a.ms / max) * 100)}%`, "--c": color } as CSSProperties} />
                {a.goalMs ? <b style={{ left: `${(a.goalMs / max) * 100}%` }} /> : null}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// ---- Reflect -----------------------------------------------------------------------------------

function Reflect({ stats: s }: { stats: WeekStats }) {
  const saved = s.review
  const savedText = saved?.text ?? ""
  const [text, setText] = useState(savedText)
  const [busy, setBusy] = useState(false)
  // Saved text arriving from elsewhere (an agent, another tab) replaces the draft unless it has unsaved edits.
  const lastSaved = useRef(savedText)
  useEffect(() => {
    setText((cur) => (cur === lastSaved.current ? savedText : cur))
    lastSaved.current = savedText
  }, [saved?.updatedAt])

  const save = async () => {
    if (text === savedText) return
    setBusy(true)
    await send({ _tag: "SetWeekReview", weekStart: s.weekStart, text, focusAimIds: [...(saved?.focusAimIds ?? [])] })
    setBusy(false)
  }
  const status = busy ? "Saving…" : text !== savedText ? "Not saved" : saved?.text ? "Saved" : ""

  return (
    <section className="rv-sec">
      <div className="rv-hrow">
        <label className="rv-h" htmlFor="rv-refl">
          How did it go?
        </label>
        <span className="rv-st">{status}</span>
      </div>
      <textarea
        id="rv-refl"
        className="rv-refl"
        rows={3}
        placeholder="A few honest lines."
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void save()
          }
        }}
      />
    </section>
  )
}

// ---- Details: tasks, day notes, next week's aims ------------------------------------------------

function Details({ ws, quests, stats: s, today }: { ws: Workspace; quests: QuestMap; stats: WeekStats; today: string }) {
  const saved = s.review
  const [picks, setPicksState] = useState<string[]>(saved?.focusAimIds ? [...saved.focusAimIds] : [])
  // Latest picks, so quick successive clicks build on each other rather than on a stale render.
  const picksRef = useRef(picks)
  const setPicks = (next: string[]) => {
    picksRef.current = next
    setPicksState(next)
  }
  useEffect(() => setPicks(saved?.focusAimIds ? [...saved.focusAimIds] : []), [saved?.updatedAt])

  const togglePick = async (id: string) => {
    const cur = picksRef.current
    const has = cur.includes(id)
    if (!has && cur.length >= MAX_FOCUS_AIMS) return toast(`Pick up to ${MAX_FOCUS_AIMS} aims.`)
    const next = has ? cur.filter((x) => x !== id) : [...cur, id]
    setPicks(next)
    const r = await send({ _tag: "SetWeekReview", weekStart: s.weekStart, text: saved?.text ?? "", focusAimIds: next })
    if (!r.ok) setPicks(saved?.focusAimIds ? [...saved.focusAimIds] : [])
  }

  const notes = s.days.filter((d) => ws.reflections[d.day]).map((d) => [d.day, ws.reflections[d.day]] as const)
  const aims = activeQuests(ws)
  const pickable = [...aims, ...picks.map((id) => quests.get(id)).filter((q) => q && q.status !== "active")] as typeof aims
  const lastWeek = addDays(startOfWeek(today), -7)
  const planLabel = s.current ? "Plan next week" : s.weekStart === lastWeek ? "Plan this week" : null
  const summary = [`${s.done.length} done`, s.open.length ? `${s.open.length} open` : null].filter(Boolean).join(", ")

  return (
    <details className="rv-details">
      <summary>
        <Icon name="right" size={12} />
        Details
        <span className="rv-st">{summary}</span>
      </summary>
      <div className="rv-dbody">
        <h3 className="rv-h3">Done</h3>
        {s.done.length ? <TaskList tasks={s.done} quests={quests} done /> : <p className="rv-empty">Nothing checked off.</p>}
        {s.open.length > 0 && (
          <>
            <h3 className="rv-h3">{s.current ? "Rolls over if left" : "Left open"}</h3>
            <TaskList tasks={s.open} quests={quests} />
          </>
        )}
        {notes.length > 0 && (
          <>
            <h3 className="rv-h3">From your days</h3>
            {notes.map(([d, t]) => (
              <p key={d} className="rv-note">
                <span className="nd">{label.weekdayShort(d)}</span>
                {t}
              </p>
            ))}
          </>
        )}
        <h3 className="rv-h3">{s.current ? "Next week, lean into" : "The week after, lean into"}</h3>
        <div className="rv-picks">
          {pickable.map((q) => (
            <button key={q.id} className={`chip${picks.includes(q.id) ? " on" : ""}`} aria-pressed={picks.includes(q.id)} onClick={() => void togglePick(q.id)}>
              <Glyph quest={q} size={11} />
              {q.title}
            </button>
          ))}
          {!pickable.length && <p className="rv-empty">No active aims.</p>}
        </div>
        {picks.length > 0 && <p className="rv-pickline">Leaning into {listJoin(picks.map((id) => quests.get(id)?.title ?? "(deleted aim)"))}.</p>}
        {planLabel && (
          <button className="chip rv-plan" onClick={() => planNextWeek()}>
            {planLabel}
            <Icon name="arrowRight" size={13} />
          </button>
        )}
      </div>
    </details>
  )
}

function TaskList({ tasks, quests, done }: { tasks: readonly Task[]; quests: QuestMap; done?: boolean }) {
  return (
    <ul className="rv-tasks">
      {tasks.map((t) => {
        const q = t.questId ? quests.get(t.questId) : undefined
        const when = done && t.doneAt ? label.weekdayShort(dayOf(t.doneAt)) : t.day ? label.weekdayShort(t.day) : ""
        return (
          <li key={t.id} className="rv-task">
            <span className="t">{t.title}</span>
            {q && <AimTag quest={q} />}
            <span className="d">{when}</span>
          </li>
        )
      })}
    </ul>
  )
}

const dayOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

export { openReview }
