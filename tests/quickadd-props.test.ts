import assert from "node:assert/strict"
import { gen, property } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/node"
import { addDays, parseDay, toDay } from "../src/shared/dates.ts"
import type { Quest } from "../src/shared/domain.ts"
import { dropToken, estimateLabel, parseDayToken, parseEstimate, parseQuickAdd, type TokenKind, typedKinds } from "../src/shared/quickAdd.ts"

const TODAY = "2026-12-02"

const quest = (id: string, title: string): Quest => ({
  id,
  title,
  description: "",
  color: "#000000",
  icon: "◆",
  status: "active",
  order: 0,
  createdAt: 0,
  completedAt: null,
})
const QUESTS = [quest("q1", "Work"), quest("q2", "Health"), quest("q3", "Side Project")]

propTest(
  "parseEstimate reads back every estimateLabel",
  property(gen.int({ min: 1, max: 1440 }), (m) => {
    assert.equal(parseEstimate(estimateLabel(m)), m, "estimate-round-trip")
  }),
)

/** Title words: no sigils, so they can never be read as a token. */
const word = gen.stringOf(gen.constantFrom("a", "b", "x", "1", "-", "."), { minLength: 1, maxLength: 5 })
const aimTok = gen.constantFrom(["#work", "q1"], ["#health", "q2"], ["#sideproject", "q3"], ["#side", "q3"], ["#Health", "q2"])
const dayTok = gen.constantFrom("today", "tom", "mon", "friday", "later", "next", "2026-12-25", "next week")
const estTok = gen.int({ min: 1, max: 1440 }).map(estimateLabel)

propTest(
  "quick-add reads #aim, @day and ~estimate off either end and leaves the title",
  property(
    gen.array(word, { maxLength: 4 }),
    gen.option(aimTok),
    gen.option(dayTok),
    gen.option(estTok),
    gen.array(gen.bool(), { minLength: 3, maxLength: 3 }),
    gen.int({ min: 0, max: 5 }),
    (words, aim, dayWord, est, front, rot, cx) => {
      const title = words.join(" ")
      const toks: { kind: TokenKind; text: string }[] = []
      if (aim) toks.push({ kind: "aim", text: aim[0] })
      if (dayWord) toks.push({ kind: "day", text: `@${dayWord}` })
      if (est) toks.push({ kind: "estimate", text: `~${est}` })
      for (let i = 0; i < rot % (toks.length || 1); i++) toks.push(toks.shift()!)
      // With no title, every token sits at the end.
      const atFront = toks.filter((_, i) => title && front[i])
      const atEnd = toks.filter((t) => !atFront.includes(t))
      const input = [...atFront.map((t) => t.text), title, ...atEnd.map((t) => t.text)].filter(Boolean).join(" ")
      cx.collect(`${toks.length} tokens`)

      const p = parseQuickAdd(input, QUESTS, TODAY)
      assert.equal(p.title, title, "title")
      assert.equal(p.questId, aim ? aim[1] : undefined, "aim")
      assert.equal(p.day, dayWord ? parseDayToken(dayWord.replace(" ", ""), TODAY) : undefined, "day")
      assert.equal(p.estimate, est ? parseEstimate(est) : undefined, "estimate")
      assert.deepEqual([...typedKinds(input, QUESTS, TODAY)].sort(), toks.map((t) => t.kind).sort(), "typed-kinds")

      for (const t of toks) {
        const rest = parseQuickAdd(dropToken(input, t.kind, QUESTS, TODAY), QUESTS, TODAY)
        const want = { ...p }
        delete want[t.kind === "aim" ? "questId" : t.kind]
        assert.deepEqual(rest, want, "drop-token-removes-only-that-kind")
      }
    },
  ),
)

propTest(
  "an @day token names a real calendar day on or after today, or later",
  property(
    gen.oneOf(
      gen.constantFrom("today", "tod", "now", "tomorrow", "tom", "tmr", "later", "next", "nw", "mon", "tues", "wednesday", "sun", "xyz"),
      gen.tuple(gen.int({ min: 2026, max: 2028 }), gen.int({ min: 0, max: 13 }), gen.int({ min: 0, max: 32 })).map(
        ([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      ),
    ),
    (tok) => {
      const d = parseDayToken(tok, TODAY)
      if (d === undefined || d === null) return
      assert.equal(toDay(parseDay(d)), d, "real-day")
      if (!/^\d/.test(tok)) assert.ok(d >= TODAY && d <= addDays(TODAY, 7), "relative-day-within-a-week")
    },
  )
    // Found by this property: "@2026-00-00" and "@2026-02-30" used to file the task under that string.
    .example(["2026-00-00"])
    .example(["2026-02-30"]),
)
