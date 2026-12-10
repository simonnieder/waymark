import { type CSSProperties, type FocusEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react"
import { label, timeOfDay } from "../../shared/dates.ts"
import type { WeekStats } from "../../shared/review.ts"
import { clockHour, hourSpan } from "../lib/blockAxis.ts"
import { useSize } from "../hooks/useSize.ts"
import { dur } from "../lib/format.ts"

/**
 * Hand-drawn charts for the Review screen, for the viewed week only. Thin marks, 2px surface
 * gaps, 4px rounded data ends, hairline grid, one tooltip that leads with the value.
 */

const HOUR = 3_600_000
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

/** An aim's chart color and name, the same ones the Aims list uses. */
export interface AimLook {
  colorOf: (questId: string | null) => string
  nameOf: (questId: string | null) => string
}

// ---- Tooltip -------------------------------------------------------------------------------

interface TipRow {
  /** Swatch color for the row key, if it names an aim. */
  color?: string
  label: string
  value: string
}
interface TipContent {
  title: string
  rows: TipRow[]
  foot?: string
}
interface TipState {
  x: number
  y: number
  c: TipContent
}

export function useTip() {
  const [tip, setTip] = useState<TipState | null>(null)
  const bind = (c: TipContent) => ({
    onPointerMove: (e: PointerEvent) => setTip({ x: e.clientX, y: e.clientY, c }),
    onPointerLeave: () => setTip(null),
    onFocus: (e: FocusEvent) => {
      const r = (e.currentTarget as Element).getBoundingClientRect()
      setTip({ x: r.left + r.width / 2, y: r.top, c })
    },
    onBlur: () => setTip(null),
  })
  return { tip, bind, clear: () => setTip(null) }
}
export type BindTip = ReturnType<typeof useTip>["bind"]

export function Tooltip({ tip }: { tip: TipState | null }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!tip || !el) return setPos(null)
    const w = el.offsetWidth
    const h = el.offsetHeight
    let left = tip.x + 14
    let top = tip.y + 14
    if (left + w > window.innerWidth - 8) left = tip.x - w - 14
    if (top + h > window.innerHeight - 8) top = tip.y - h - 14
    setPos({ left: Math.max(8, left), top: Math.max(8, top) })
  }, [tip])
  if (!tip) return null
  return (
    <div ref={ref} className="rv-tip" role="status" style={pos ?? { left: -9999, top: -9999 }}>
      <div className="th">{tip.c.title}</div>
      {tip.c.rows.map((r, i) => (
        <div key={i} className="tr">
          {r.value && <span className="v num">{r.value}</span>}
          <span className="k">
            {r.color && <i className="key" style={{ "--c": r.color } as CSSProperties} />}
            {r.label}
          </span>
        </div>
      ))}
      {tip.c.foot && <div className="tf">{tip.c.foot}</div>}
    </div>
  )
}

// ---- Hours by day ------------------------------------------------------------------------------

/** A friendly upper bound for an axis: 1, 2, 4, 5, 10, 15, 20 … hours. */
function niceHours(maxMs: number): { max: number; step: number } {
  const h = Math.max(1, maxMs / HOUR)
  const steps = [0.5, 1, 2, 5, 10, 20, 25, 50]
  const step = steps.find((s) => h / s <= 5) ?? 50
  return { max: Math.ceil(h / step) * step * HOUR, step: step * HOUR }
}

/** Path for a bar with a 4px rounded top and a square base. */
const topRound = (x: number, y: number, w: number, h: number, r = 4) => {
  r = Math.min(r, w / 2, h)
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

/** One column per weekday, stacked by aim in the order of the Aims list. */
export function DayChart({ stats: s, order, look, today, bind }: { stats: WeekStats; order: (string | null)[]; look: AimLook; today: string; bind: BindTip }) {
  const [ref, size] = useSize<HTMLDivElement>()
  const width = Math.floor(size.w)
  const height = 180
  const { max, step } = niceHours(Math.max(...s.days.map((d) => d.ms), HOUR))
  const padL = 26
  const padB = 22
  const padT = 8
  const iw = width - padL
  const ih = height - padB - padT
  const band = iw / 7
  const bw = Math.min(28, band * 0.6)
  const y = (v: number) => padT + ih - (Math.min(v, max) / max) * ih
  const ticks: number[] = []
  for (let t = 0; t <= max + 1; t += step) ticks.push(t)

  return (
    <div ref={ref} className="rv-chart">
      {width < 80 ? (
        <svg width="100%" height={height} aria-hidden="true" />
      ) : (
        <svg className="rv-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Hours by day, stacked by aim">
          {ticks.map((t) => (
            <g key={t}>
              <line className={t ? "gl" : "base"} x1={padL} x2={width} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} />
              <text x={padL - 8} y={y(t) + 3.5} textAnchor="end">
                {t / HOUR}
              </text>
            </g>
          ))}
          {s.days.map((d, i) => {
            const cx = padL + band * i + band / 2
            const x = cx - bw / 2
            const segs = order.map((id) => ({ id, v: d.byAim[id ?? ""] ?? 0 })).filter((g) => g.v > 0)
            const name = `${label.weekdayLong(d.day)} ${label.dayMonth(d.day)}`
            let acc = 0
            return (
              <g key={d.day}>
                {segs.map((g, j) => {
                  const y0 = y(acc)
                  acc += g.v
                  const y1 = y(acc)
                  const h = y0 - y1 - (j ? 2 : 0)
                  if (h <= 0.3) return null
                  const fill = look.colorOf(g.id)
                  return j === segs.length - 1 ? (
                    <path key={g.id ?? ""} d={topRound(x, y1, bw, h)} fill={fill} />
                  ) : (
                    <rect key={g.id ?? ""} x={x} y={y1} width={bw} height={h} fill={fill} />
                  )
                })}
                {!segs.length && <rect x={x} y={y(0) - 2} width={bw} height={2} rx={1} className="nil" />}
                <text x={cx} y={height - 6} textAnchor="middle" className={d.day === today ? "strong" : undefined}>
                  {band < 40 ? WD[i].slice(0, 2) : `${WD[i]} ${label.dayNum(d.day)}`}
                </text>
                <rect
                  className="hit"
                  x={padL + band * i + 1}
                  y={padT}
                  width={Math.max(1, band - 2)}
                  height={ih}
                  rx={4}
                  tabIndex={0}
                  role="img"
                  aria-label={`${label.weekdayLong(d.day)}: ${d.ms ? dur(d.ms) : "nothing"} logged`}
                  {...bind({
                    title: name,
                    rows: d.ms
                      ? [...segs.map((g) => ({ color: look.colorOf(g.id), label: look.nameOf(g.id), value: dur(g.v) })), { label: "Total", value: dur(d.ms) }]
                      : [{ label: d.day > today ? "Still ahead" : "Nothing logged", value: "–" }],
                  })}
                />
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

// ---- Block by block ----------------------------------------------------------------------------

const hh = (h: number) => String(h).padStart(2, "0")

/** Each day's logged blocks on one shared time axis. The ringed block is the week's longest. */
export function BlockChart({ stats: s, look, today, now, clock24, fallbackStart, bind }: {
  stats: WeekStats
  look: AimLook
  today: string
  now: number
  clock24: boolean
  fallbackStart: number
  bind: BindTip
}) {
  const all = s.days.flatMap((d) => d.blocks)
  const [h0, h1] = hourSpan(all, fallbackStart)
  const span = h1 - h0
  const at = (h: number) => ((h - h0) / span) * 100
  const tick = span <= 8 ? 1 : span <= 16 ? 2 : 3
  const ticks: number[] = []
  for (let h = Math.ceil((h0 + 0.01) / tick) * tick; h < h1; h += tick) ticks.push(h)
  const t = (ms: number) => timeOfDay(ms, clock24)

  return (
    <div className="rv-bc">
      {s.days.map((d, i) => {
        const next = s.days[i + 1]
        const prev = s.days[i - 1]
        return (
          <div key={d.day} className="row">
            <span className={`dn${d.day === today ? " today" : ""}`}>{WD[i]}</span>
            <div className="trk">
              {ticks.map((h) => (
                <i key={h} className="hr" style={{ left: `${at(h)}%` }} />
              ))}
              {d.blocks.map((b) => {
                const left = at(clockHour(b.start, d.day))
                const right = at(clockHour(b.end, d.day))
                const running = b.id === "__timer__"
                const longest = s.longest?.id === b.id && s.longest.day === b.day
                const fromYesterday = !!prev?.blocks.some((p) => p.id === b.id && p.end === b.start)
                const pastMidnight = !!next?.blocks.some((n) => n.id === b.id && n.start === b.end) || (running && b.end < now)
                const color = look.colorOf(b.questId)
                const name = b.title || look.nameOf(b.questId)
                const range = `${t(b.start)}–${running && !pastMidnight ? "now" : t(b.end)}`
                return (
                  <i
                    key={`${b.id}-${b.start}`}
                    className={`blk${longest ? " lg" : ""}${running ? " run" : ""}`}
                    style={{ left: `${left}%`, width: `${Math.max(0, right - left)}%`, "--c": color } as CSSProperties}
                    tabIndex={0}
                    role="img"
                    aria-label={`${name}, ${range}, ${dur(b.ms)}${running ? ", running" : ""}`}
                    {...bind({
                      title: name,
                      rows: [
                        { label: range, value: dur(b.ms) },
                        { color, label: look.nameOf(b.questId), value: "" },
                      ],
                      foot:
                        [
                          running ? "Timer still running" : null,
                          fromYesterday ? "Carried over from the day before" : null,
                          pastMidnight && !running ? "Runs past midnight" : null,
                          longest ? "Longest block this week" : null,
                        ]
                          .filter(Boolean)
                          .join(". ") || undefined,
                    })}
                  />
                )
              })}
            </div>
            <span className="tot num">{d.ms ? dur(d.ms) : "–"}</span>
          </div>
        )
      })}
      <div className="row ax" aria-hidden="true">
        <span />
        <div>
          {ticks.map((h) => (
            <span key={h} style={{ left: `${at(h)}%` }}>
              {clock24 ? hh(h % 24) : String(h % 12 || 12)}
            </span>
          ))}
        </div>
        <span />
      </div>
    </div>
  )
}
