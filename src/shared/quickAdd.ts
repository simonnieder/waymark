import type { Quest, Task } from "./domain.ts"
import { addDays, isDay, toDay, weekdayIndex } from "./dates.ts"
import { ESTIMATE_MINUTES, inRange } from "./limits.ts"

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

export interface Parsed {
  title: string
  /** null: explicitly no aim ("Other"), only ever from an override. */
  questId?: string | null
  day?: string | null
  /** `~45m`: the estimate in minutes. */
  estimate?: number
}

/**
 * One `~time` word: an estimate in minutes. `45m`, `45`, `1h`, `1h30`, `1h30m`, `1.5h`, `90m`.
 * Up to 24 hours; anything else is not an estimate.
 */
export function parseEstimate(tok: string): number | undefined {
  const t = tok.toLowerCase()
  let m: RegExpMatchArray | null
  let min: number | undefined
  if ((m = t.match(/^(\d{1,4})m?$/))) min = Number(m[1])
  else if ((m = t.match(/^(\d{1,2})h(?:(\d{1,2})m?)?$/))) min = Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0)
  else if ((m = t.match(/^(\d{1,2}(?:[.,]\d{1,2})?)h$/))) min = Math.round(Number(m[1].replace(",", ".")) * 60)
  return min !== undefined && inRange(min, ESTIMATE_MINUTES) ? min : undefined
}

/** An estimate as written on a row and in `~` tokens: "45m", "1h", "1h30". */
export function estimateLabel(min: number): string {
  const m = Math.round(min)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h}h${String(r).padStart(2, "0")}` : `${h}h`
}

/** One `@day` word: today/now, tomorrow, a weekday (next one), next week (nextweek/next), YYYY-MM-DD; null = later. */
export function parseDayToken(tok: string, today: string): string | null | undefined {
  const t = tok.toLowerCase()
  if (t === "today" || t === "tod" || t === "now") return today
  if (t === "tomorrow" || t === "tom" || t === "tmr") return addDays(today, 1)
  if (t === "backlog" || t === "someday" || t === "later") return null
  if (t === "nextweek" || t === "next" || t === "nw") return addDays(today, 7 - weekdayIndex(today))
  // Only a real calendar day: "2026-02-30" is not a token (it would file the task under no visible day).
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return isDay(t) ? t : undefined
  const wd = WEEKDAYS.findIndex((w) => t.startsWith(w))
  if (wd >= 0 && t.length >= 3) {
    const diff = (wd - weekdayIndex(today) + 7) % 7 || 7
    return addDays(today, diff)
  }
  return undefined
}

const flat = (s: string) => s.toLowerCase().replace(/\s+/g, "")

/**
 * The aim a `#word` names: an exact title, else the only aim whose title starts with it
 * (two letters or more). Anything else matches nothing and stays in the title as typed;
 * a new aim is only ever made by picking "Create aim" in the dropdown.
 */
export function matchAim(word: string, quests: readonly Quest[]): Quest | undefined {
  const w = word.toLowerCase()
  const exact = quests.find((q) => flat(q.title) === w || q.title.toLowerCase() === w)
  if (exact) return exact
  if (w.length < 2) return undefined
  const hits = quests.filter((q) => flat(q.title).startsWith(w) || q.title.toLowerCase().split(/\s+/).some((x) => x.startsWith(w)))
  return hits.length === 1 ? hits[0] : undefined
}

/** What a token or a picked chip sets. */
export type TokenKind = "aim" | "day" | "estimate"

/**
 * Values picked outside the text (the touch chip row). Each one that is not undefined wins over a
 * typed token of the same kind. `questId: null` is "Other" (no aim), `day: null` is later.
 */
export interface Overrides {
  questId?: string | null
  day?: string | null
  estimate?: number
}

interface Token {
  kind: TokenKind
  /** Span in the trimmed input. */
  from: number
  to: number
}

/**
 * Reads the tokens at either end of the input (`#aim test` and `test #aim` both work): the parsed
 * values, the title left over, and where each token sat. Tokens in the middle stay in the title.
 */
function scan(input: string, quests: readonly Quest[], today: string): { parsed: Parsed; tokens: Token[]; text: string } {
  const text = input.trim()
  const out: Parsed = { title: text }
  const tokens: Token[] = []
  /** The title is text[lo, hi). */
  let lo = 0
  let hi = text.length

  /** Apply one token; false when it is not a token or its kind is already set. */
  const take = (sigil: string, word: string): TokenKind | null => {
    if (sigil === "#") {
      const q = matchAim(word, quests)
      if (!q || out.questId) return null
      out.questId = q.id
      return "aim"
    }
    if (sigil === "~") {
      const e = parseEstimate(word)
      if (e === undefined || out.estimate !== undefined) return null
      out.estimate = e
      return "estimate"
    }
    const d = parseDayToken(word, today)
    if (d === undefined || out.day !== undefined) return null
    out.day = d
    return "day"
  }

  for (let i = 0; i < 4; i++) {
    const title = text.slice(lo, hi)
    // "@next week" is the one two-word token.
    const nw = title.match(/(?:^|\s)@next\s+week$/i)
    const m = nw ? [nw[0], "@", "nextweek"] : title.match(/(?:^|\s)(#|@|~)([^\s#@~]+)$/)
    if (!m) break
    const kind = take(m[1], m[2])
    if (!kind) break
    const from = hi - m[0].length
    tokens.push({ kind, from, to: hi })
    hi = from
    while (hi > lo && /\s/.test(text[hi - 1])) hi--
  }
  for (let i = 0; i < 4 && lo < hi; i++) {
    const title = text.slice(lo, hi)
    const nw = title.match(/^@next\s+week(?:\s+|$)/i)
    const m = nw ? [nw[0], "@", "nextweek"] : title.match(/^(#|@|~)([^\s#@~]+)(?:\s+|$)/)
    if (!m) break
    const kind = take(m[1], m[2])
    if (!kind) break
    tokens.push({ kind, from: lo, to: lo + m[0].length })
    lo += m[0].length
  }
  out.title = text.slice(lo, hi).trim()
  return { parsed: out, tokens, text }
}

/**
 * Parse `#quest`, `@day` and `~estimate` tokens off either end of a quick-add title, then apply any
 * picked overrides on top. Both the typed tokens and the touch chips end up here.
 */
export function parseQuickAdd(input: string, quests: readonly Quest[], today = toDay(), overrides: Overrides = {}): Parsed {
  const out = scan(input, quests, today).parsed
  if (overrides.questId !== undefined) out.questId = overrides.questId
  if (overrides.day !== undefined) out.day = overrides.day
  if (overrides.estimate !== undefined) out.estimate = overrides.estimate
  return out
}

/** Build the same command for quick-add in the planner and over MCP. */
export function quickAddCommand(
  input: string,
  quests: readonly Quest[],
  today: string,
  target: { day: string | null; questId?: string | null },
  overrides: Overrides = {},
) {
  const parsed = parseQuickAdd(input, quests.filter((q) => q.status === "active"), today, overrides)
  const title = parsed.title || quests.find((q) => q.id === parsed.questId)?.title
  if (!title) return null
  const day = parsed.day !== undefined ? parsed.day : target.day
  return {
    _tag: "AddTask" as const,
    title,
    day: day !== null && day < today ? today : day,
    questId: parsed.questId !== undefined ? parsed.questId : (target.questId ?? null),
    ...(parsed.estimate !== undefined ? { durationMinutes: parsed.estimate } : {}),
  }
}

/** Which kinds the typed text (not the overrides) sets. */
export function typedKinds(input: string, quests: readonly Quest[], today = toDay()): Set<TokenKind> {
  return new Set(scan(input, quests, today).tokens.map((t) => t.kind))
}

/**
 * The input without its typed token of this kind, so a picked chip or a cleared one does not
 * leave a stale `#aim` behind. Returns the input unchanged when there is no such token.
 */
export function dropToken(input: string, kind: TokenKind, quests: readonly Quest[], today = toDay()): string {
  const { tokens, text } = scan(input, quests, today)
  const t = tokens.find((x) => x.kind === kind)
  if (!t) return input
  return `${text.slice(0, t.from)}${text.slice(t.to)}`.replace(/\s+$/, "")
}

/** Overrides with the one for this kind removed. */
export function clearOverride(o: Overrides, kind: TokenKind): Overrides {
  const next = { ...o }
  if (kind === "aim") delete next.questId
  else if (kind === "day") delete next.day
  else delete next.estimate
  return next
}

/**
 * Active aims for the chip row: most used lately first (tasks created in the last `days`, the most
 * recent breaking ties), then the rest in their own order.
 */
export function rankAims(quests: readonly Quest[], tasks: readonly Pick<Task, "questId" | "createdAt">[], now = Date.now(), days = 21): Quest[] {
  const since = now - days * 86400000
  const use = new Map<string, { n: number; last: number }>()
  for (const t of tasks) {
    if (!t.questId) continue
    const u = use.get(t.questId) ?? { n: 0, last: 0 }
    if (t.createdAt >= since) u.n++
    u.last = Math.max(u.last, t.createdAt)
    use.set(t.questId, u)
  }
  return quests
    .filter((q) => q.status === "active")
    .map((q, i) => ({ q, i, u: use.get(q.id) ?? { n: 0, last: 0 } }))
    .sort((a, b) => b.u.n - a.u.n || (b.u.n > 0 ? b.u.last - a.u.last : 0) || a.q.order - b.q.order || a.i - b.i)
    .map((x) => x.q)
}
