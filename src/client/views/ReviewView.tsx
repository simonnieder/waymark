import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react"
import { addDays, dayStart, label, startOfWeek, timeOfDay, weekRangeLabel } from "../../shared/dates.ts"
import type { Task, Workspace } from "../../shared/domain.ts"
import { ACTIVE_DAY_MS, hours1, isoWeekKey, MAX_FOCUS_AIMS, reviewHeadline, type WeekStats, weekStats } from "../../shared/review.ts"
import { send } from "../api.ts"
import { Icon } from "../components/Icon.tsx"
import { useSize } from "../hooks/useSize.ts"
import { activeQuests, type QuestMap } from "../lib/derive.ts"
import { dur, listJoin, plural } from "../lib/format.ts"
import { aimGroups, type AimGroup, h1, niceHours, OTHER_COLOR, openReview, pageReviewWeek, planNextWeek, setReviewWeek, useReviewWeek, wireReviewHash } from "../lib/review.ts"
import { view } from "../state.ts"
import { toast } from "../ui.ts"
import { NO_AIM } from "../words.ts"
import { type BindTip, type ColItem, StackCols, Tooltip, useTip } from "./ReviewCharts.tsx"
import "../review.css"

wireReviewHash()

interface Props {
  ws: Workspace
  quests: QuestMap
  now: number
  today: string
}

const HOUR = 3_600_000
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const short = (day: string) => `${label.weekdayShort(day)} ${label.dayMonth(day)}`

export function ReviewView({ ws, quests, now, today }: Props) {
  const week = useReviewWeek()
  const stats = useMemo(() => weekStats(ws, week, now, today), [ws, week, now, today])
  const { groups, groupOf } = useMemo(() => aimGroups(stats), [stats])
  const { tip, bind, clear } = useTip()
  const thisWeek = startOfWeek(today)
  const scroller = useRef<HTMLDivElement>(null)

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

  const colorOf = (key: string) => groups.find((g) => g.key === key)?.color ?? OTHER_COLOR
  const nameOf = (questId: string | null) => (questId ? (quests.get(questId)?.title ?? "(deleted aim)") : NO_AIM)

  return (
    <div className="rv">
      <main className="pane rv-main">
        <div className="scroll" ref={scroller}>
          <div className="rv-col">
            <WeekNav week={week} thisWeek={thisWeek} groups={groups} />
            <h1 className="rv-h1">{headlineParts(stats)}</h1>
            <p className="rv-lede">{lede(stats, nameOf)}</p>
            <Figures stats={stats} nameOf={nameOf} today={today} />
            <section className="rv-card">
              <CardHead title="Hours by day" sub="Stacked by aim. The strip below adds up aim time toward the target." right={dur(stats.totalMs)} />
              <DayChart stats={stats} groups={groups} groupOf={groupOf} today={today} bind={bind} />
              <Pace stats={stats} bind={bind} />
            </section>
            <div className="rv-two">
              <section className="rv-card">
                <CardHead title="Twelve weeks" sub="Logged per week. Click a week to open it." right={`4-week average ${h1(stats.avg4Ms)}`} />
                <Trend stats={stats} week={week} bind={bind} />
              </section>
              <section className="rv-card">
                <CardHead title="Where it went" sub="Hours per aim against last week." />
                <AimShare stats={stats} bind={bind} />
                <AimRows stats={stats} colorOf={(id) => colorOf(groupOf(id))} nameOf={nameOf} bind={bind} />
              </section>
            </div>
            <section className="rv-card">
              <CardHead title="Block by block" sub="Every logged block across the day. The ringed one is the longest." />
              <Blocks stats={stats} groupOf={groupOf} colorOf={colorOf} nameOf={nameOf} today={today} settingsStart={ws.settings.dayStartHour} bind={bind} />
            </section>
            <section className="rv-card">
              <CardHead title="When you work" sub="Time logged in each hour of each weekday." />
              <Heat stats={stats} settingsStart={ws.settings.dayStartHour} bind={bind} />
            </section>
          </div>
        </div>
      </main>
      <Side key={week} ws={ws} quests={quests} stats={stats} today={today} />
      <Tooltip tip={tip} />
    </div>
  )
}

// ---- Header ------------------------------------------------------------------------------------

function WeekNav({ week, thisWeek, groups }: { week: string; thisWeek: string; groups: AimGroup[] }) {
  const atNow = week >= thisWeek
  return (
    <div className="rv-top">
      <div className="rv-nav">
        <button className="rv-arrow" aria-label="Previous week" onClick={() => pageReviewWeek(-1)}>
          <Icon name="left" size={14} />
        </button>
        <span className="rv-range">
          {weekRangeLabel(week)}
          <span className="mono">W{isoWeekKey(week).slice(6)}</span>
        </span>
        <button className="rv-arrow" aria-label="Next week" disabled={atNow} onClick={() => pageReviewWeek(1)}>
          <Icon name="right" size={14} />
        </button>
        <button className="chip rv-now" disabled={atNow} onClick={() => setReviewWeek(thisWeek)}>
          This week
        </button>
        <span className="rv-khint khint">
          <kbd>[</kbd> <kbd>]</kbd>
        </span>
      </div>
      <div className="rv-legend" aria-label="Legend">
        {groups.map((g) => (
          <span key={g.key || "other"} data-tip={g.folded.length ? `Also ${g.folded.length} smaller aims` : undefined}>
            <i className="sw" style={{ "--c": g.color } as CSSProperties} />
            {g.name}
          </span>
        ))}
      </div>
    </div>
  )
}

function headlineParts(s: WeekStats) {
  const text = reviewHeadline(s).replace(/ h\b/g, "\u00a0h")
  const i = text.indexOf(", ")
  if (i < 0) return text
  return (
    <>
      {text.slice(0, i + 1)} <span className="dim">{text.slice(i + 2)}</span>
    </>
  )
}

function lede(s: WeekStats, nameOf: (id: string | null) => string): string {
  if (s.totalMs < 60_000) return s.current ? "The week is young. Anything you log shows up here." : "Nothing on the clock. Rest weeks count too."
  const parts: string[] = []
  const top = s.perAim.find((a) => a.questId && a.ms > 0)
  if (top) parts.push(`${top.title} took ${Math.round((top.ms / s.totalMs) * 100)}% of it.`)
  if (s.targetMs > 0) {
    if (s.targetHitDay) parts.push(`Aim time passed the ${h1(s.targetMs)} target on ${label.weekdayLong(s.targetHitDay)}.`)
    else parts.push(`Aim time came to ${h1(s.aimMs)} against a ${h1(s.targetMs)} guide.`)
  }
  if (s.longest) parts.push(`Longest block: ${dur(s.longest.ms)} of ${s.longest.title || nameOf(s.longest.questId)} on ${label.weekdayLong(s.longest.day)}.`)
  return parts.join(" ")
}

function CardHead({ title, sub, right }: { title: string; sub: string; right?: string }) {
  return (
    <div className="rv-ch">
      <h2>{title}.</h2>
      <span className="cs">{sub}</span>
      {right && <span className="r num">{right}</span>}
    </div>
  )
}

// ---- Figures -----------------------------------------------------------------------------------

function Figures({ stats: s, nameOf, today }: { stats: WeekStats; nameOf: (id: string | null) => string; today: string }) {
  const pct = s.targetMs > 0 ? Math.round(s.targetProgress * 100) : null
  return (
    <div className="rv-figs">
      <div className="rv-fig">
        <div className="fl">On aims</div>
        <div className="fv">
          {h1(s.aimMs)}
          {s.current ? <TargetEdit targetMs={s.targetMs} /> : s.targetMs > 0 && <small>of {h1(s.targetMs)}</small>}
        </div>
        {s.targetMs > 0 && (
          <div className="meter" role="img" aria-label={`${pct}% of the weekly target`}>
            <i style={{ width: `${Math.min(100, s.targetProgress * 100)}%` }} />
          </div>
        )}
        <div className="fs" data-tip={s.targetSource === "review" ? "The target in force when this week's review was saved" : "Today's weekly target"}>
          {pct === null ? (s.current ? "Click to set a weekly target" : "No weekly target set") : `${pct}% of the target, a guide`}
        </div>
      </div>
      <div className="rv-fig">
        <div className="fl">Active days</div>
        <div className="fv">
          {s.activeDays}
          <small>of 7 · streak {s.streak}</small>
        </div>
        <div className="dots" aria-hidden="true">
          {s.days.map((d) => (
            <i key={d.day} className={d.ms >= ACTIVE_DAY_MS ? "on" : d.day > today ? "later" : undefined} />
          ))}
        </div>
        <div className="fs">{dur(ACTIVE_DAY_MS)} or more counts</div>
      </div>
      <div className="rv-fig">
        <div className="fl">Longest block</div>
        <div className="fv">{s.longest ? dur(s.longest.ms) : "–"}</div>
        <div className="fs ell">{s.longest ? `${s.longest.title || nameOf(s.longest.questId)}, ${label.weekdayShort(s.longest.day)} from ${timeOfDay(s.longest.start)}` : "No blocks"}</div>
      </div>
      <div className="rv-fig">
        <div className="fl">Tasks done</div>
        <div className="fv">
          {s.done.length}
          <small>{plural(s.blockCount, "block")}</small>
        </div>
        <div className="fs">{s.blockCount ? `Average block ${dur(s.avgBlockMs)}` : "No blocks logged"}</div>
      </div>
    </div>
  )
}

/** This week's target, edited in place. Saves to settings; past weeks keep the target they had. */
function TargetEdit({ targetMs }: { targetMs: number }) {
  const [editing, setEditing] = useState(false)
  const hours = Math.round((targetMs / 3_600_000) * 10) / 10
  if (!editing)
    return (
      <button type="button" className="rv-tgt" data-tip="Change the weekly target" onClick={() => setEditing(true)}>
        {targetMs > 0 ? `of ${h1(targetMs)}` : "set a target"}
      </button>
    )
  const commit = (raw: string) => {
    setEditing(false)
    const v = Number(raw.replace(",", "."))
    if (raw.trim() === "" || !Number.isFinite(v) || v < 0 || v > 168) return
    const next = Math.round(v * 10) / 10
    if (next !== hours) void send({ _tag: "UpdateSettings", patch: { weeklyTargetHours: next } })
  }
  return (
    <span className="rv-tgt edit">
      of
      <input
        autoFocus
        type="number"
        inputMode="decimal"
        min={0}
        max={168}
        step={0.5}
        defaultValue={hours || ""}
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

// ---- Hours by day ------------------------------------------------------------------------------

function useWidth() {
  const [ref, size] = useSize<HTMLDivElement>()
  return [ref, Math.floor(size.w)] as const
}

function DayChart({ stats: s, groups, groupOf, today, bind }: { stats: WeekStats; groups: AimGroup[]; groupOf: (id: string | null) => string; today: string; bind: BindTip }) {
  const [ref, w] = useWidth()
  const { max, step } = niceHours(Math.max(...s.days.map((d) => d.ms), HOUR))
  const items: ColItem[] = s.days.map((d, i) => {
    const by = new Map<string, number>()
    for (const [k, v] of Object.entries(d.byAim)) by.set(groupOf(k || null), (by.get(groupOf(k || null)) ?? 0) + v)
    const segs = groups.map((g) => ({ key: g.key || "other", color: g.color, v: by.get(g.key) ?? 0 }))
    return {
      key: d.day,
      label: `${WD[i]} ${label.dayNum(d.day)}`,
      strong: d.day === today,
      segs,
      ariaLabel: `${label.weekdayLong(d.day)}: ${d.ms ? dur(d.ms) : "nothing"} logged`,
      tip: {
        title: `${label.weekdayLong(d.day)} ${label.dayMonth(d.day)}`,
        rows: d.ms
          ? [
              ...groups.filter((g) => by.get(g.key)).map((g) => ({ color: g.color, label: g.name, value: dur(by.get(g.key)!) })),
              { label: "Total", value: dur(d.ms) },
            ]
          : [{ label: d.day > today ? "Still ahead" : "Nothing logged", value: "–" }],
      },
    }
  })
  return (
    <div ref={ref} className="rv-chart">
      <StackCols width={w} height={190} items={items} max={max} step={step} tick={(v) => `${v / HOUR}`} bind={bind} title="Hours by day, stacked by aim" />
    </div>
  )
}

function Pace({ stats: s, bind }: { stats: WeekStats; bind: BindTip }) {
  if (s.targetMs <= 0) return null
  const scale = Math.max(s.aimMs, s.targetMs) * 1.04
  let acc = 0
  return (
    <div className="rv-pace" aria-label={`Aim time ${h1(s.aimMs)} toward a ${h1(s.targetMs)} target`} role="img">
      <div className="trk">
        {s.days.map((d, i) => {
          if (d.aimMs < 60_000) return null
          acc += d.aimMs
          return (
            <i
              key={d.day}
              className={i % 2 ? "odd" : undefined}
              style={{ width: `${(d.aimMs / scale) * 100}%` }}
              {...bind({ title: label.weekdayLong(d.day), rows: [{ label: "On aims", value: dur(d.aimMs) }, { label: "Week so far", value: dur(acc) }] })}
            />
          )
        })}
      </div>
      <div className="tg" style={{ left: `${(s.targetMs / scale) * 100}%` }} />
      <div className="tgl" style={{ left: `${(s.targetMs / scale) * 100}%` }}>
        {h1(s.targetMs)} target
      </div>
    </div>
  )
}

// ---- Twelve weeks ------------------------------------------------------------------------------

function Trend({ stats: s, week, bind }: { stats: WeekStats; week: string; bind: BindTip }) {
  const [ref, w] = useWidth()
  const { max, step } = niceHours(Math.max(...s.trend.map((t) => Math.max(t.ms, t.avg4Ms)), s.targetMs, HOUR))
  const items: ColItem[] = s.trend.map((t, i) => {
    const sel = t.weekStart === week
    return {
      key: t.weekStart,
      label: i % 3 === 2 || sel ? label.dayMonth(t.weekStart) : "",
      strong: sel,
      quiet: !sel,
      segs: [
        { key: "aims", color: "var(--rv-aims)", v: t.aimMs },
        { key: "other", color: OTHER_COLOR, v: t.ms - t.aimMs },
      ],
      onClick: sel ? undefined : () => setReviewWeek(t.weekStart),
      ariaLabel: `Week of ${label.dayMonth(t.weekStart)}: ${dur(t.ms)} logged${sel ? " (shown)" : ", open this week"}`,
      tip: {
        title: `Week of ${label.dayMonth(t.weekStart)}`,
        rows: [
          { label: "Logged", value: dur(t.ms) },
          { color: "var(--rv-aims)", label: "On aims", value: dur(t.aimMs) },
          { color: OTHER_COLOR, label: NO_AIM, value: dur(t.ms - t.aimMs) },
          { color: "var(--rv-avg)", shape: "line", label: "4-week average", value: dur(t.avg4Ms) },
        ],
        foot: sel ? "The week shown" : "Click to open this week",
      },
    }
  })
  return (
    <div ref={ref} className="rv-chart">
      <StackCols
        width={w}
        height={170}
        items={items}
        max={max}
        step={step}
        barMax={14}
        tick={(v) => `${v / HOUR}`}
        target={s.targetMs > 0 ? { v: s.targetMs, label: "" } : undefined}
        line={{ values: s.trend.map((t) => t.avg4Ms), label: "4-week average" }}
        bind={bind}
        title="Logged per week over twelve weeks"
      />
      <div className="rv-key">
        <span>
          <i className="sw" style={{ "--c": "var(--rv-aims)" } as CSSProperties} />
          On aims
        </span>
        <span>
          <i className="sw" style={{ "--c": OTHER_COLOR } as CSSProperties} />
          {NO_AIM}
        </span>
        <span>
          <i className="ln" />
          4-week average
        </span>
        {s.targetMs > 0 && (
          <span>
            <i className="hl" />
            {h1(s.targetMs)} target
          </span>
        )}
      </div>
    </div>
  )
}

// ---- Where it went -----------------------------------------------------------------------------

function AimShare({ stats: s, bind }: { stats: WeekStats; bind: BindTip }) {
  if (s.totalMs < 60_000) return null
  const a = Math.round(s.aimShare * 100)
  return (
    <div className="rv-share">
      <div className="bar" role="img" aria-label={`Aim work ${a}%, ${NO_AIM} ${100 - a}%`}>
        {s.aimMs > 0 && (
          <i style={{ flexGrow: s.aimMs, "--c": "var(--rv-aims)" } as CSSProperties} {...bind({ title: "Aim work", rows: [{ label: "Share", value: `${a}%` }, { label: "Time", value: dur(s.aimMs) }] })} />
        )}
        {s.otherMs > 0 && (
          <i style={{ flexGrow: s.otherMs, "--c": OTHER_COLOR } as CSSProperties} {...bind({ title: NO_AIM, rows: [{ label: "Share", value: `${100 - a}%` }, { label: "Time", value: dur(s.otherMs) }] })} />
        )}
      </div>
      <div className="lab">
        <span>
          Aim work <b className="num">{a}%</b>
        </span>
        <span>
          {NO_AIM} <b className="num">{100 - a}%</b>
        </span>
      </div>
    </div>
  )
}

function AimRows({ stats: s, colorOf, nameOf, bind }: { stats: WeekStats; colorOf: (id: string | null) => string; nameOf: (id: string | null) => string; bind: BindTip }) {
  if (!s.perAim.length) return <div className="rv-empty">Nothing logged this week or last.</div>
  const max = Math.max(...s.perAim.map((a) => Math.max(a.ms, a.prevMs, a.goalMs ?? 0)), 1)
  const goals = s.perAim.some((a) => a.goalMs)
  return (
    <div className={goals ? "rv-aims goals" : "rv-aims"}>
      {s.perAim.map((a) => {
        const d = Math.round((a.ms - a.prevMs) / 360_000) / 10
        const name = nameOf(a.questId)
        return (
          <div
            key={a.questId ?? "other"}
            className="rv-aimrow"
            tabIndex={0}
            aria-label={`${name}: ${dur(a.ms)} this week${a.goalMs ? ` of a ${dur(a.goalMs)} goal` : ""}, ${dur(a.prevMs)} last week`}
            {...bind({
              title: name,
              rows: [
                { label: "This week", value: dur(a.ms) },
                ...(a.goalMs ? [{ label: "Weekly goal, a guide", value: dur(a.goalMs) }] : []),
                { label: "Last week", value: dur(a.prevMs) },
                { label: "Share of the week", value: s.totalMs ? `${Math.round((a.ms / s.totalMs) * 100)}%` : "–" },
              ],
            })}
          >
            <span className="an">
              <i className="sw" style={{ "--c": colorOf(a.questId) } as CSSProperties} />
              <span className="ell">{name}</span>
            </span>
            <span className="bt">
              {a.goalMs ? <u style={{ width: `${(a.goalMs / max) * 100}%` }} /> : null}
              {a.ms > 0 && <i style={{ width: `${(a.ms / max) * 100}%`, "--c": colorOf(a.questId) } as CSSProperties} />}
              {a.prevMs > 0 && <b style={{ left: `calc(${(a.prevMs / max) * 100}% - 1px)` }} />}
              {a.goalMs ? <s style={{ left: `calc(${(a.goalMs / max) * 100}% - 1px)` }} /> : null}
            </span>
            <span className="v num">{a.goalMs ? `${hours1(a.ms)} of ${goalHours(a.goalMs)} h` : h1(a.ms)}</span>
            <span className="dl num">{d === 0 ? "±0" : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}`}</span>
          </div>
        )
      })}
      <div className="rv-key">
        <span>
          <i className="mk" />
          last week
        </span>
        {goals && (
          <span>
            <i className="gk" />
            weekly goal
          </span>
        )}
        <span className="num">± hours vs last week</span>
      </div>
    </div>
  )
}

// ---- Block by block and when you work --------------------------------------------------------

/** Hours to show: from the calendar's start hour (or earlier blocks) to the latest block, at least to 22:00. */
/** A goal in hours, without a trailing ".0": 6, 2.5. */
const goalHours = (ms: number) => String(Math.round(ms / 360_000) / 10)

function hourSpan(s: WeekStats, settingsStart: number): [number, number] {
  let lo = settingsStart
  let hi = 22
  s.heat.forEach((row) =>
    row.forEach((ms, h) => {
      if (ms > 0) {
        lo = Math.min(lo, h)
        hi = Math.max(hi, h + 1)
      }
    }),
  )
  return [lo, Math.min(24, hi)]
}

function Blocks({ stats: s, groupOf, colorOf, nameOf, today, settingsStart, bind }: {
  stats: WeekStats
  groupOf: (id: string | null) => string
  colorOf: (key: string) => string
  nameOf: (id: string | null) => string
  today: string
  settingsStart: number
  bind: BindTip
}) {
  const [h0, h1] = hourSpan(s, settingsStart)
  const pct = (ms: number, day: string) => ((ms - dayStart(day) - h0 * HOUR) / ((h1 - h0) * HOUR)) * 100
  const ticks: number[] = []
  for (let h = h0 + (h0 % 2 ? 1 : 2); h < h1; h += 2) ticks.push(h)
  return (
    <div className="rv-bc">
      {s.days.map((d, i) => (
        <div key={d.day} className="row">
          <span className={`dn${d.day === today ? " today" : ""}`}>{WD[i]}</span>
          <div className="tr">
            {ticks.map((h) => (
              <i key={h} className="hr" style={{ left: `${((h - h0) / (h1 - h0)) * 100}%` }} />
            ))}
            {d.blocks.map((b) => {
              const left = Math.max(0, pct(b.start, d.day))
              const right = Math.min(100, pct(b.end, d.day))
              if (right <= left) return null
              const longest = s.longest?.id === b.id && s.longest.day === b.day
              return (
                <i
                  key={`${b.id}-${b.start}`}
                  className={`blk${longest ? " lg" : ""}`}
                  style={{ left: `${left}%`, width: `${right - left}%`, "--c": colorOf(groupOf(b.questId)) } as CSSProperties}
                  {...bind({
                    title: b.title || nameOf(b.questId),
                    rows: [
                      { label: `${timeOfDay(b.start)}–${timeOfDay(b.end)}`, value: dur(b.ms) },
                      { color: colorOf(groupOf(b.questId)), label: "Aim", value: nameOf(b.questId) },
                    ],
                    foot: longest ? "Longest block this week" : undefined,
                  })}
                />
              )
            })}
          </div>
          <span className="tot num">{d.ms ? dur(d.ms) : "–"}</span>
        </div>
      ))}
      <div className="row ax">
        <span />
        <div>
          {ticks.map((h) => (
            <span key={h} style={{ left: `${((h - h0) / (h1 - h0)) * 100}%` }}>
              {String(h).padStart(2, "0")}
            </span>
          ))}
        </div>
        <span />
      </div>
    </div>
  )
}

const HEAT_BINS = [0, 18, 36, 56, 78, 100]

function Heat({ stats: s, settingsStart, bind }: { stats: WeekStats; settingsStart: number; bind: BindTip }) {
  const [h0, h1] = hourSpan(s, settingsStart)
  const hours = Array.from({ length: h1 - h0 }, (_, i) => h0 + i)
  let max = 0
  let peak: { d: number; h: number; ms: number } | null = null
  s.heat.forEach((row, d) =>
    hours.forEach((h) => {
      max = Math.max(max, row[h])
      if (row[h] > 0 && (!peak || row[h] > peak.ms)) peak = { d, h, ms: row[h] }
    }),
  )
  const bin = (ms: number) => (ms <= 0 ? 0 : Math.min(5, 1 + Math.floor((ms / Math.max(max, 1)) * 4.999)))
  const hh = (h: number) => String(h).padStart(2, "0")
  const p = peak as { d: number; h: number; ms: number } | null
  return (
    <div className="rv-heat-wrap">
      <div className="rv-heat" style={{ gridTemplateColumns: `34px repeat(${hours.length}, minmax(0, 1fr))` }} role="img" aria-label={p ? `Busiest hour: ${label.weekdayLong(s.days[p.d].day)} ${hh(p.h)}:00` : "Nothing logged"}>
        {s.heat.map((row, d) => [
          <span key={`l${d}`} className="hl">
            {WD[d]}
          </span>,
          ...hours.map((h) => (
            <i
              key={`${d}-${h}`}
              className="hc"
              style={{ "--p": `${HEAT_BINS[bin(row[h])]}%` } as CSSProperties}
              {...bind({ title: `${label.weekdayLong(s.days[d].day)} ${hh(h)}:00–${hh(h + 1)}:00`, rows: [{ label: "Logged", value: row[h] ? dur(row[h]) : "–" }] })}
            />
          )),
        ])}
        <span />
        {hours.map((h) => (
          <span key={`x${h}`} className="hx">
            {h % 2 ? "" : hh(h)}
          </span>
        ))}
      </div>
      <div className="rv-scale">
        <span>less</span>
        <span className="ramp">
          {HEAT_BINS.map((b) => (
            <i key={b} style={{ "--p": `${b}%` } as CSSProperties} />
          ))}
        </span>
        <span>more, up to {max ? dur(max) : "0m"} an hour</span>
        <span className="peak">{p ? `Busiest: ${label.weekdayShort(s.days[p.d].day)} ${hh(p.h)}:00` : "Nothing logged"}</span>
      </div>
    </div>
  )
}

// ---- Side: reflect, done, rolling over, next week ---------------------------------------------

function Side({ ws, quests, stats: s, today }: { ws: Workspace; quests: QuestMap; stats: WeekStats; today: string }) {
  const saved = s.review
  const [text, setText] = useState(saved?.text ?? "")
  const [picks, setPicksState] = useState<string[]>(saved?.focusAimIds ? [...saved.focusAimIds] : [])
  // Latest picks, so quick successive clicks build on each other rather than on a stale render.
  const picksRef = useRef(picks)
  const setPicks = (next: string[]) => {
    picksRef.current = next
    setPicksState(next)
  }
  const [busy, setBusy] = useState(false)
  const dirty = text !== (saved?.text ?? "")
  // Saved text arriving from elsewhere (an agent, another tab) replaces the draft unless it has unsaved edits.
  const lastSaved = useRef(saved?.text ?? "")
  useEffect(() => {
    const incoming = saved?.text ?? ""
    setText((cur) => (cur === lastSaved.current ? incoming : cur))
    lastSaved.current = incoming
    setPicks(saved?.focusAimIds ? [...saved.focusAimIds] : [])
  }, [saved?.updatedAt])

  const save = async (nextText = text, nextPicks = picksRef.current) => {
    if (nextText === (saved?.text ?? "") && sameIds(nextPicks, saved?.focusAimIds ?? [])) return
    setBusy(true)
    const r = await send({ _tag: "SetWeekReview", weekStart: s.weekStart, text: nextText, focusAimIds: nextPicks })
    setBusy(false)
    if (!r.ok) setPicks(saved?.focusAimIds ? [...saved.focusAimIds] : [])
  }
  const togglePick = (id: string) => {
    const cur = picksRef.current
    const has = cur.includes(id)
    if (!has && cur.length >= MAX_FOCUS_AIMS) {
      toast(`Pick up to ${MAX_FOCUS_AIMS} aims.`)
      return
    }
    const next = has ? cur.filter((x) => x !== id) : [...cur, id]
    setPicks(next)
    void save(text, next)
  }

  const notes = s.days.filter((d) => ws.reflections[d.day]).map((d) => [d.day, ws.reflections[d.day]] as const)
  const aims = activeQuests(ws)
  const pickable = [...aims, ...picks.map((id) => quests.get(id)).filter((q) => q && q.status !== "active")] as typeof aims
  const lastWeek = addDays(startOfWeek(today), -7)
  const planLabel = s.current ? "Plan next week" : s.weekStart === lastWeek ? "Plan this week" : null
  const status = busy ? "Saving…" : dirty ? "Not saved yet" : saved ? `Saved ${savedWhen(saved.updatedAt, today)}` : s.current ? "Draft" : weekRangeLabel(s.weekStart)

  return (
    <aside className="pane rv-side" aria-label="Reflect">
      <div className="scroll">
        <h3>Reflect.</h3>
        <label className="sl" htmlFor="rv-refl">
          How did the week go?
        </label>
        <textarea
          id="rv-refl"
          className="rv-refl"
          rows={5}
          placeholder="A few honest lines. What worked, what dragged?"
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
        {notes.length > 0 && (
          <>
            <div className="sl">From your days</div>
            {notes.map(([d, t]) => (
              <div key={d} className="rv-note">
                <span className="nd">{short(d)}</span>
                {t}
              </div>
            ))}
          </>
        )}
        <div className="sl">
          Done <span className="num">{s.done.length}</span>
        </div>
        {s.done.length ? <TaskList tasks={s.done} quests={quests} done /> : <div className="rv-empty">Nothing checked off.</div>}
        {s.open.length > 0 && (
          <>
            <div className="sl">
              {s.current ? "Rolls over if left" : "Left open"} <span className="num">{s.open.length}</span>
            </div>
            <TaskList tasks={s.open} quests={quests} />
          </>
        )}
        <div className="sl">
          {s.current ? "Next week, lean into" : "The week after, lean into"}{" "}
          <span className="num">
            {picks.length}/{MAX_FOCUS_AIMS}
          </span>
        </div>
        <div className="rv-picks">
          {pickable.map((q) => (
            <button key={q.id} className={`chip${picks.includes(q.id) ? " on" : ""}`} aria-pressed={picks.includes(q.id)} onClick={() => togglePick(q.id)}>
              <i className="sw" style={{ "--c": q.color } as CSSProperties} />
              {q.title}
            </button>
          ))}
          {!pickable.length && <div className="rv-empty">No active aims.</div>}
        </div>
        {picks.length > 0 && (
          <p className="rv-pickline">
            {s.current ? "Next week" : "Then"} leans into {listJoin(picks.map((id) => quests.get(id)?.title ?? "(deleted aim)"))}.
          </p>
        )}
        {planLabel && (
          <button className="chip rv-plan" onClick={() => planNextWeek()}>
            {planLabel}
            <Icon name="arrowRight" size={13} />
          </button>
        )}
      </div>
      <div className="rv-foot">
        <span className="st">{status}</span>
        <button className="chip solid" disabled={!dirty || busy} onClick={() => void save()}>
          Save review
        </button>
      </div>
    </aside>
  )
}

function TaskList({ tasks, quests, done }: { tasks: readonly Task[]; quests: QuestMap; done?: boolean }) {
  return (
    <div className="rv-tasks">
      {tasks.map((t) => {
        const q = t.questId ? quests.get(t.questId) : undefined
        const when = done && t.doneAt ? label.weekdayShort(dayOf(t.doneAt)) : t.day ? label.weekdayShort(t.day) : ""
        return (
          <div key={t.id} className="rv-task">
            <span className={done ? "ck" : "ro"}>
              {done && (
                <svg viewBox="0 0 8 8" aria-hidden="true">
                  <path d="M1.5 4.2 3.3 6 6.5 2" />
                </svg>
              )}
            </span>
            <span className="t">{t.title}</span>
            {q && <i className="sw" data-tip={q.title} style={{ "--c": q.color } as CSSProperties} />}
            <span className="d">{when}</span>
          </div>
        )
      })}
    </div>
  )
}

const dayOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])
function savedWhen(ms: number, today: string) {
  const d = dayOf(ms)
  return d === today ? `today at ${timeOfDay(ms)}` : `${short(d)}, ${timeOfDay(ms)}`
}

export { openReview }
