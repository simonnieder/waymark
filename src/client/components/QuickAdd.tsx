import { type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent, type RefObject, type SyntheticEvent, useEffect, useMemo, useRef, useState } from "react"
import { addDays, label, relativeDay, toDay, weekdayIndex } from "../../shared/dates.ts"
import type { Quest } from "../../shared/domain.ts"
import { data, send } from "../api.ts"
import { quickAdd } from "../lib/actions.ts"
import { dur } from "../lib/format.ts"
import { useStore } from "../lib/createStore.ts"
import { estimateLabel, parseEstimate, parseQuickAdd } from "../lib/quickAdd.ts"
import { patchView } from "../state.ts"
import { registerQuickAdd } from "../ui.ts"
import { AIM } from "../words.ts"
import { Glyph } from "./Glyph.tsx"
import { I } from "./TaskRow.tsx"

interface Props {
  day: string | null
  questId?: string | null
  placeholder: string
  shortcut?: boolean
  className?: string
}

interface Option {
  key: string
  insert: string
  label: string
  hint?: string
  quest?: Quest
  /** Picking this creates a new aim with this title first. */
  create?: string
}

const WEEKDAY_TOKENS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

/** The shortest `#token` the parser maps to exactly this aim. */
function aimToken(q: Quest, all: readonly Quest[]): string {
  const words = q.title.toLowerCase().split(/\s+/).filter(Boolean)
  const flat = q.title.toLowerCase().replace(/\s+/g, "")
  for (const cand of [words[0] ?? flat, flat]) {
    const hit = parseQuickAdd(`x #${cand}`, all).questId
    if (hit === q.id) return cand
  }
  return flat
}

function dayOptions(today: string): Option[] {
  const out: Option[] = [
    { key: "today", insert: "today", label: "Today", hint: label.dayMonth(today) },
    { key: "tomorrow", insert: "tomorrow", label: "Tomorrow", hint: label.dayMonth(addDays(today, 1)) },
  ]
  for (let n = 2; n <= 7; n++) {
    const d = addDays(today, n)
    out.push({ key: d, insert: WEEKDAY_TOKENS[weekdayIndex(d)], label: label.weekdayLong(d), hint: label.dayMonth(d) })
  }
  out.push({ key: "later", insert: "later", label: "Later", hint: `on the ${AIM.one}'s list` })
  return out
}

const ESTIMATES = [15, 30, 45, 60, 90, 120]

/** `~` suggestions: the usual sizes, or exactly what was typed when it already reads as a time. */
function estimateOptions(raw: string): Option[] {
  const typed = parseEstimate(raw)
  const q = raw.toLowerCase()
  const list = ESTIMATES.filter((m) => !q || m === typed || estimateLabel(m).startsWith(q))
  if (typed !== undefined && !list.includes(typed)) list.push(typed)
  return list.map((m) => ({ key: `est${m}`, insert: estimateLabel(m), label: `Estimate ${dur(m * 60000)}`, hint: `~${estimateLabel(m)}` }))
}

/** The #/@/~ token being typed at the caret, if any. */
function activeToken(value: string, caret: number) {
  const m = /(^|\s)([#@~])([^\s#@~]*)$/.exec(value.slice(0, caret))
  if (!m) return null
  return { sigil: m[2] as "#" | "@" | "~", raw: m[3], query: m[3].toLowerCase(), from: caret - m[3].length - 1, to: caret }
}

/**
 * The `#aim` / `@day` machinery shared by quick add and the task title editor: caret
 * tracking, the suggestion list (with an explicit "Create aim" row), and parsed chips.
 */
export function useTagField(ref: RefObject<HTMLInputElement | null>, initial = "") {
  const ws = useStore(data, (s) => s.view)
  const [value, setValue] = useState(initial)
  const [caret, setCaret] = useState(initial.length)
  const [hi, setHi] = useState(0)
  // An editor opened on an existing title starting with a token should not pop suggestions until you type.
  const [closed, setClosed] = useState(initial.length > 0)
  const today = toDay()
  const quests = useMemo(() => (ws?.quests ?? []).filter((q) => q.status === "active").sort((a, b) => a.order - b.order), [ws?.quests])
  const tok = activeToken(value, caret)
  const options: Option[] = useMemo(() => {
    if (!tok) return []
    if (tok.sigil === "#") {
      const hits: Option[] = quests
        .filter((q) => !tok.query || q.title.toLowerCase().replace(/\s+/g, "").includes(tok.query) || q.title.toLowerCase().split(/\s+/).some((w) => w.startsWith(tok.query)))
        .slice(0, 8)
        .map((q) => ({ key: q.id, insert: aimToken(q, quests), label: q.title, quest: q }))
      const exists = quests.some((q) => q.title.toLowerCase() === tok.query || q.title.toLowerCase().replace(/\s+/g, "") === tok.query)
      if (tok.raw && !exists) hits.push({ key: "__create__", insert: tok.raw, label: `Create ${AIM.one} “${tok.raw}”`, create: tok.raw })
      return hits
    }
    if (tok.sigil === "~") return estimateOptions(tok.raw)
    return dayOptions(today).filter((o) => !tok.query || o.insert.startsWith(tok.query) || o.label.toLowerCase().startsWith(tok.query))
  }, [tok?.sigil, tok?.query, tok?.raw, quests, today])
  const open = !!tok && !closed && options.length > 0
  const parsed = useMemo(() => parseQuickAdd(value, quests, today), [value, quests, today])
  const chipQuest = parsed.questId ? quests.find((q) => q.id === parsed.questId) : undefined

  const sync = (el: HTMLInputElement) => {
    setValue(el.value)
    setCaret(el.selectionStart ?? el.value.length)
  }
  const reset = () => {
    setValue("")
    setCaret(0)
  }
  async function pick(o: Option) {
    const el = ref.current
    if (!el || !tok) return
    if (o.create) {
      const r = await send({ _tag: "AddQuest", title: o.create })
      if (!r.ok) return
    }
    const next = `${value.slice(0, tok.from)}${tok.sigil}${o.insert} ${value.slice(tok.to).trimStart()}`
    const pos = tok.from + o.insert.length + 2
    el.value = next
    setValue(next)
    setCaret(pos)
    setHi(0)
    requestAnimationFrame(() => el.setSelectionRange(pos, pos))
  }

  /** Handles the list keys; returns true when it consumed the key. */
  function onKey(e: ReactKeyboardEvent<HTMLInputElement>): boolean {
    if (e.nativeEvent.isComposing) return true
    if (!open) return false
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      setHi((h) => (h + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length)
      return true
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault()
      void pick(options[Math.min(hi, options.length - 1)])
      return true
    }
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      setClosed(true)
      return true
    }
    return false
  }

  const inputProps = {
    role: "combobox" as const,
    "aria-expanded": open,
    "aria-autocomplete": "list" as const,
    autoComplete: "off",
    spellCheck: false,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      sync(e.currentTarget)
      setClosed(false)
      setHi(0)
    },
    onSelect: (e: SyntheticEvent<HTMLInputElement>) => setCaret(e.currentTarget.selectionStart ?? 0),
    onFocus: () => (initial === "" || value !== initial) && setClosed(false),
  }
  const closeSoon = () => window.setTimeout(() => setClosed(true), 120)

  const chips =
    chipQuest || parsed.day !== undefined || parsed.estimate !== undefined ? (
      <span className="qchips" aria-label="Parsed">
        {chipQuest && (
          <span className="qchip">
            <Glyph quest={chipQuest} size={9} />
            {chipQuest.title}
          </span>
        )}
        {parsed.day !== undefined && <span className="qchip">{parsed.day === null ? "Later" : relativeDay(parsed.day, today)}</span>}
        {parsed.estimate !== undefined && <span className="qchip mono">~{estimateLabel(parsed.estimate)}</span>}
      </span>
    ) : null

  const list = open ? (
    <div className="qsug" role="listbox">
      {options.map((o, i) => (
        <button
          key={o.key}
          role="option"
          aria-selected={i === hi}
          className={`${i === hi ? "hi" : ""}${o.create ? " create" : ""}`}
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setHi(i)}
          onClick={(e) => {
            e.stopPropagation()
            void pick(o)
          }}
        >
          {o.quest ? <Glyph quest={o.quest} size={10} /> : <span className="sig mono">{o.create ? "+" : tok?.sigil === "~" ? "~" : "@"}</span>}
          <span className="t">{o.label}</span>
          <span className="r mono">{o.quest ? `#${o.insert}` : o.create ? "new" : o.hint}</span>
        </button>
      ))}
    </div>
  ) : null

  return { value, open, onKey, inputProps, closeSoon, chips, list, sync, reset, quests }
}

/** A one-line add field. Enter adds; `#aim`, `@day` and `~45m` autocomplete and show as chips. */
export function QuickAdd({ day, questId, placeholder, shortcut, className = "" }: Props) {
  const ref = useRef<HTMLInputElement>(null)
  const f = useTagField(ref)
  useEffect(() => (shortcut && ref.current ? registerQuickAdd(ref.current) : undefined), [shortcut])

  async function submit(el: HTMLInputElement) {
    const v = el.value
    if (!v.trim()) return
    el.value = ""
    f.reset()
    const id = await quickAdd(v, { day, questId })
    if (id) {
      patchView({ flashId: id })
      window.setTimeout(() => patchView({ flashId: null }), 1700)
    } else if (!el.value) {
      el.value = v
      f.sync(el)
    }
  }

  return (
    <div className={`add ${className}${f.open ? " open" : ""}`}>
      <span className="plus">{I.plus}</span>
      <input
        ref={ref}
        placeholder={placeholder}
        aria-label={placeholder}
        {...f.inputProps}
        onBlur={f.closeSoon}
        onKeyDown={(e) => {
          if (f.onKey(e)) return
          if (e.key === "Enter") void submit(e.currentTarget)
        }}
      />
      {f.chips}
      {shortcut && !f.value && <kbd>N</kbd>}
      {f.list}
    </div>
  )
}
