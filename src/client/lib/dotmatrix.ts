/**
 * Dot-matrix (LED) layout for time readouts and the logo. Pure: strings in, rows of
 * "0"/"1" out, so the drawing component stays dumb and the layout is testable.
 *
 * Digits are 5×7; the colon is one column wide. Characters sit one blank column apart.
 */

export type Rows = readonly string[]

export const FONT: Readonly<Record<string, Rows>> = {
  "0": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  ":": ["0", "0", "1", "0", "1", "0", "0"],
}

/** The waymark: a fork in the path, 5×5. */
export const LOGO: Rows = ["10001", "01010", "00100", "00100", "00100"]

const pad = (n: number) => String(n).padStart(2, "0")

/** Stopwatch text for the LED clock: MM:SS under an hour, H:MM:SS after. */
export function ledClockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`
}

/** Minute-resolution text for the idle counter: H:MM. */
export function ledIdleText(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000))
  return `${Math.floor(m / 60)}:${pad(m % 60)}`
}

export interface TextLayout {
  rows: Rows
  /** Column indexes that belong to a colon (so they can blink). */
  colons: number[]
}

/** Lay a string of digits and colons out as 7 rows, one blank column between characters. */
export function layoutText(text: string): TextLayout {
  const rows = Array.from({ length: 7 }, () => "")
  const colons: number[] = []
  let col = 0
  ;[...text].forEach((ch, i) => {
    const g = FONT[ch]
    if (!g) throw new Error(`No dot-matrix glyph for "${ch}"`)
    if (i) {
      for (let y = 0; y < 7; y++) rows[y] += "0"
      col++
    }
    if (ch === ":") colons.push(col)
    for (let y = 0; y < 7; y++) rows[y] += g[y]
    col += g[0].length
  })
  return { rows, colons }
}

/** One row of `n` dots, the first `floor(frac·n)` lit. */
export function barRow(frac: number, n: number): string {
  const lit = Math.max(0, Math.min(n, Math.floor((Number.isFinite(frac) ? frac : 0) * n)))
  return "1".repeat(lit) + "0".repeat(n - lit)
}

export interface DotGeometry {
  /** Cell size in CSS pixels (a whole number of device pixels). */
  pitch: number
  /** Dot size in CSS pixels (a whole number of device pixels, at least one smaller than the cell). */
  size: number
  /** Offset of the dot inside its cell in CSS pixels, on the device-pixel grid. */
  inset: number
}

/**
 * Snap a dot grid to device pixels so small readouts stay crisp: the cell is at least 3 device
 * pixels, the dot a whole number of device pixels with at least one pixel of gap, and every dot
 * edge lands on a pixel boundary (no anti-aliased smear between neighbours).
 */
export function dotGeometry(pitch: number, dpr: number): DotGeometry {
  const d = dpr > 0 && Number.isFinite(dpr) ? dpr : 1
  const cell = Math.max(3, Math.round(pitch * d))
  const dot = Math.min(cell - 1, Math.max(1, Math.round(cell * 0.76)))
  const inset = Math.floor((cell - dot) / 2)
  return { pitch: cell / d, size: dot / d, inset: inset / d }
}
