import type { Quest } from "../../shared/domain.ts"
import { addDays, toDay, weekdayIndex } from "../../shared/dates.ts"

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

export interface Parsed {
  title: string
  questId?: string
  day?: string | null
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

/** Parse trailing `#quest` and `@day` tokens off a quick-add title. */
export function parseQuickAdd(input: string, quests: readonly Quest[], today = toDay()): Parsed {
  let title = input.trim()
  const out: Parsed = { title }
  for (let i = 0; i < 3; i++) {
    const m = title.match(/\s(#|@)([^\s#@]+)$/) ?? title.match(/^(#|@)([^\s#@]+)$/)
    if (!m) break
    const [whole, sigil, word] = m
    if (sigil === "#") {
      const q = matchAim(word, quests)
      if (!q || out.questId) break
      out.questId = q.id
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
