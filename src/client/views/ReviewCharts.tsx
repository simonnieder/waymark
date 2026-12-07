import { type CSSProperties, type FocusEvent, type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react"

/**
 * Hand-drawn SVG and HTML charts for the Review screen. Thin marks, 2px surface gaps,
 * 4px rounded data ends, hairline grid, one tooltip that leads with the value.
 */

// ---- Tooltip -------------------------------------------------------------------------------

export interface TipRow {
  /** Swatch color for the row key, if it names a series. */
  color?: string
  /** "line" keys a line series; default is a short bar. */
  shape?: "line" | "bar"
  label: string
  value: string
}
export interface TipContent {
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
          <span className="v num">{r.value}</span>
          <span className="k">
            {r.color && <i className={r.shape === "line" ? "key line" : "key"} style={{ "--c": r.color } as CSSProperties} />}
            {r.label}
          </span>
        </div>
      ))}
      {tip.c.foot && <div className="tf">{tip.c.foot}</div>}
    </div>
  )
}

// ---- Stacked columns ---------------------------------------------------------------------------

export interface ColSeg {
  key: string
  color: string
  v: number
}
export interface ColItem {
  key: string
  label: string
  /** Bold the label (today, the reviewed week). */
  strong?: boolean
  segs: ColSeg[]
  tip: TipContent
  ariaLabel: string
  onClick?: () => void
  /** Fade this column (e.g. a week other than the reviewed one). */
  quiet?: boolean
}

/** Path for a bar with a 4px rounded top and a square base. */
const topRound = (x: number, y: number, w: number, h: number, r = 4) => {
  r = Math.min(r, w / 2, h)
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

export function StackCols(props: {
  width: number
  height: number
  items: ColItem[]
  max: number
  step: number
  tick: (v: number) => string
  barMax?: number
  target?: { v: number; label: string }
  line?: { values: number[]; label: string }
  bind: BindTip
  title: string
}) {
  const { width, height, items, max, step, tick, bind } = props
  if (width < 40) return <svg width="100%" height={height} aria-hidden="true" />
  const padL = 30
  const padB = 22
  const padT = 10
  const iw = width - padL
  const ih = height - padB - padT
  const band = iw / Math.max(1, items.length)
  const bw = Math.min(props.barMax ?? 24, band * 0.62)
  const y = (v: number) => padT + ih - (Math.min(v, max) / max) * ih
  const ticks: number[] = []
  for (let t = 0; t <= max + 1; t += step) ticks.push(t)
  const labelEvery = band < 30 ? Math.ceil(30 / band) : 1
  const line = props.line
  const pts = line?.values.map((v, i) => [padL + band * i + band / 2, y(v)] as const)
  return (
    <svg className="rv-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={props.title}>
      {ticks.map((t) => (
        <g key={t}>
          <line className={t ? "gl" : "base"} x1={padL} x2={width} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} />
          <text x={padL - 8} y={y(t) + 3.5} textAnchor="end">
            {tick(t)}
          </text>
        </g>
      ))}
      {items.map((it, i) => {
        const cx = padL + band * i + band / 2
        const x = cx - bw / 2
        const segs = it.segs.filter((s) => s.v > 0)
        let acc = 0
        return (
          <g key={it.key} className={it.quiet ? "quiet" : undefined}>
            {segs.map((s, j) => {
              const y0 = y(acc)
              acc += s.v
              const y1 = y(acc)
              const gap = j ? 2 : 0
              const h = y0 - y1 - gap
              if (h <= 0.3) return null
              const top = j === segs.length - 1
              return top ? (
                <path key={s.key} className="seg" d={topRound(x, y1, bw, h)} fill={s.color} />
              ) : (
                <rect key={s.key} className="seg" x={x} y={y1} width={bw} height={h} fill={s.color} />
              )
            })}
            {!segs.length && <rect x={x} y={y(0) - 2} width={bw} height={2} rx={1} className="nil" />}
            {i % labelEvery === 0 || it.strong ? (
              <text x={cx} y={height - 6} textAnchor="middle" className={it.strong ? "strong" : undefined}>
                {it.label}
              </text>
            ) : null}
            <rect
              className={`hit${it.onClick ? " click" : ""}`}
              x={padL + band * i + 1}
              y={padT}
              width={Math.max(1, band - 2)}
              height={ih}
              rx={4}
              tabIndex={0}
              role={it.onClick ? "button" : "img"}
              aria-label={it.ariaLabel}
              onClick={it.onClick}
              onKeyDown={(e) => {
                if (it.onClick && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault()
                  it.onClick()
                }
              }}
              {...bind(it.tip)}
            />
          </g>
        )
      })}
      {props.target && props.target.v > 0 && props.target.v <= max && (
        <g className="tgt">
          <line x1={padL} x2={width} y1={Math.round(y(props.target.v)) + 0.5} y2={Math.round(y(props.target.v)) + 0.5} />
          <text x={width - 2} y={y(props.target.v) - 5} textAnchor="end">
            {props.target.label}
          </text>
        </g>
      )}
      {pts && pts.length > 1 && (
        <g className="avg" pointerEvents="none">
          <polyline points={pts.map((p) => p.join(",")).join(" ")} />
          <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={4} />
        </g>
      )}
    </svg>
  )
}
