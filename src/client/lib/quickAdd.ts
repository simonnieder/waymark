import type { Quest } from "../../shared/domain.ts"
import { addDays, toDay, weekdayIndex } from "../../shared/dates.ts"

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

export interface Parsed {
  title: string
  questId?: string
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
  return min !== undefined && min >= 1 && min <= 1440 ? min : undefined
}

/** An estimate as written on a row and in `~` tokens: "45m", "1h", "1h30". */
export function estimateLabel(min: number): string {
  const m = Math.round(min)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h}h${String(r).padStart(2, "0")}` : `${h}h`
}

/** One `@day` word: today, tomorrow, a weekday (next one), nextweek, YYYY-MM-DD; null = later. */
export function parseDayToken(tok: string, today: string): string | null | undefined {
  const t = tok.toLowerCase()
  if (t === "today" || t === "tod") return today
  if (t === "tomorrow" || t === "tom" || t === "tmr") return addDays(today, 1)
  if (t === "backlog" || t === "someday" || t === "later") return null
  if (t === "nextweek") return addDays(today, 7 - weekdayIndex(today))
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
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

/** Parse trailing `#quest`, `@day` and `~estimate` tokens off a quick-add title. */
export function parseQuickAdd(input: string, quests: readonly Quest[], today = toDay()): Parsed {
  let title = input.trim()
  const out: Parsed = { title }
  for (let i = 0; i < 4; i++) {
    const m = title.match(/\s(#|@|~)([^\s#@~]+)$/) ?? title.match(/^(#|@|~)([^\s#@~]+)$/)
    if (!m) break
    const [whole, sigil, word] = m
    if (sigil === "#") {
      const q = matchAim(word, quests)
      if (!q || out.questId) break
      out.questId = q.id
    } else if (sigil === "~") {
      const e = parseEstimate(word)
      if (e === undefined || out.estimate !== undefined) break
      out.estimate = e
    } else {
      const d = parseDayToken(word, today)
      if (d === undefined || out.day !== undefined) break
      out.day = d
    }
    title = title.slice(0, title.length - whole.length).trim()
  }
  out.title = title
  return out
}
