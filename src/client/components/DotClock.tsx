import { barRow, dotGeometry, layoutText, ledClockText, ledIdleText, LOGO, type Rows } from "../lib/dotmatrix.ts"

/**
 * Dot-matrix drawing, for time readouts and the logo only (never icons or buttons).
 * Dots sit on a whole-pixel pitch; unlit dots stay faintly visible. Colours come from CSS
 * (`currentColor`), see `.led` in styles.css.
 */
export function DotMatrix({
  rows,
  pitch,
  className = "",
  label,
  dotClass,
}: {
  rows: Rows
  pitch: number
  className?: string
  /** Accessible text; omitted = decorative. */
  label?: string
  /** Extra class for the dot at column x, row y (lit or not). */
  dotClass?: (x: number, y: number, on: boolean) => string | undefined
}) {
  // Dots sit on the device-pixel grid (whole-pixel cells and dots), so small readouts stay crisp on 1x/2x/3x screens.
  const { pitch: p, size, inset } = dotGeometry(pitch, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1)
  const h = rows.length
  const w = rows[0]?.length ?? 0
  const dots = []
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const on = rows[y][x] === "1"
      const extra = dotClass?.(x, y, on)
      dots.push(
        <rect
          key={y * w + x}
          x={x * p + inset}
          y={y * p + inset}
          width={size}
          height={size}
          rx={size / 2}
          className={`${on ? "on" : "off"}${extra ? ` ${extra}` : ""}`}
        />,
      )
    }
  return (
    <svg
      className={`led ${className}`.trim()}
      width={w * p}
      height={h * p}
      viewBox={`0 0 ${w * p} ${h * p}`}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {dots}
    </svg>
  )
}

/** The running clock: MM:SS, H:MM:SS past an hour. The colon blinks with the seconds. */
export function DotClock({ ms, pitch = 4, className = "", label }: { ms: number; pitch?: number; className?: string; label?: string }) {
  const text = ledClockText(ms)
  const { rows, colons } = layoutText(text)
  const odd = Math.floor(Math.max(0, ms) / 1000) % 2 === 1
  return (
    <DotMatrix
      rows={rows}
      pitch={pitch}
      className={`clock${odd ? " tick" : ""} ${className}`}
      label={label ?? text}
      dotClass={(x, _y, on) => (on && colons.includes(x) ? "colon" : undefined)}
    />
  )
}

/** The idle counter: same font at minute resolution (H:MM), drawn dim. */
export function DotIdle({ ms, pitch = 3, label }: { ms: number; pitch?: number; label?: string }) {
  const text = ledIdleText(ms)
  return <DotMatrix rows={layoutText(text).rows} pitch={pitch} className="clock idle" label={label ?? `Idle ${text}`} />
}

/** Progress toward an estimate: a row of dots filling up; the next one breathes. */
export function DotBar({ frac, n, pitch = 4 }: { frac: number; n: number; pitch?: number }) {
  const row = barRow(frac, n)
  const next = row.indexOf("0")
  return <DotMatrix rows={[row]} pitch={pitch} className="bar" dotClass={(x) => (x === next ? "next" : undefined)} />
}

export function DotLogo({ pitch = 4 }: { pitch?: number }) {
  return <DotMatrix rows={LOGO} pitch={pitch} className="logo-dots" label="Waymark" />
}
