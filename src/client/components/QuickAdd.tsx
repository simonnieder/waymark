import {
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { addDays, label, relativeDay, toDay, weekdayIndex } from "../../shared/dates.ts"
import type { Quest } from "../../shared/domain.ts"
import { data, send } from "../api.ts"
import { quickAdd } from "../lib/actions.ts"
import { dur } from "../lib/format.ts"
import { useStore } from "../lib/createStore.ts"
import {
  type Overrides,
  type Parsed,
  type TokenKind,
  clearOverride,
  dropToken,
  estimateLabel,
  parseEstimate,
  parseQuickAdd,
  rankAims,
  typedKinds,
} from "../lib/quickAdd.ts"
import { patchView } from "../state.ts"
import { registerQuickAdd } from "../ui.ts"
import { AIM, cap, NO_AIM } from "../words.ts"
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
  const nextMonday = addDays(today, 7 - weekdayIndex(today))
  out.push({ key: "nextweek", insert: "nextweek", label: "Next week", hint: label.dayMonth(nextMonday) })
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

/** Touch layout: a phone-width window or a finger for a pointer, where `#`, `@` and `~` are a keyboard layer away. */
const touchQuery = typeof window !== "undefined" ? window.matchMedia("(max-width: 700px), (pointer: coarse)") : null
export const useTouch = () =>
  useSyncExternalStore(
    (cb) => {
      touchQuery?.addEventListener("change", cb)
      return () => touchQuery?.removeEventListener("change", cb)
    },
    () => !!touchQuery?.matches,
  )

/** Keeps the input focused (and the keyboard up) when a chip is tapped. */
const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault()

/**
 * The `#aim` / `@day` machinery shared by quick add and the task title editor: caret
 * tracking, the suggestion list (with an explicit "Create aim" row), and parsed chips.
 * With `tray`, touch screens also get a chip row to pick the aim, day and estimate without typing
 * a sigil; those picks are `overrides` and merge with typed tokens in `parseQuickAdd`.
 */
export function useTagField(ref: RefObject<HTMLInputElement | null>, initial = "", opts: { tray?: boolean } = {}) {
  const ws = useStore(data, (s) => s.view)
  const touch = useTouch()
  const trayOn = !!opts.tray && touch
  const [overrides, setOverrides] = useState<Overrides>({})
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
  const parsed = useMemo(() => parseQuickAdd(value, quests, today, overrides), [value, quests, today, overrides])
  const chipQuest = parsed.questId ? quests.find((q) => q.id === parsed.questId) : undefined
  const ranked = useMemo(() => (trayOn ? rankAims(quests, ws?.tasks ?? []) : quests), [trayOn, quests, ws?.tasks])
  const hasOverrides = Object.keys(overrides).length > 0

  const sync = (el: HTMLInputElement) => {
    setValue(el.value)
    setCaret(el.selectionStart ?? el.value.length)
  }
  const reset = () => {
    setValue("")
    setCaret(0)
    setOverrides({})
  }
  /** Drops a typed token of this kind from the field, so the text never disagrees with a pick. */
  const dropTyped = (kind: TokenKind) => {
    const el = ref.current
    if (!el) return
    const next = dropToken(el.value, kind, quests, today)
    if (next === el.value) return
    el.value = next
    sync(el)
  }
  /** Picks (or, with `undefined`, clears) a value from the tray. Keeps the field focused. */
  const setPick = (kind: TokenKind, v: string | null | number | undefined) => {
    dropTyped(kind)
    setOverrides((o) => {
      const rest = clearOverride(o, kind)
      if (v === undefined) return rest
      if (kind === "aim") return { ...rest, questId: v as string | null }
      if (kind === "day") return { ...rest, day: v as string | null }
      return { ...rest, estimate: v as number }
    })
    setClosed(true)
    const el = ref.current
    // Fallback for a browser that blurred on the tap anyway: focus() inside the tap keeps the keyboard up.
    if (el && document.activeElement !== el) el.focus({ preventScroll: true })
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
      // The last word wins: a token typed now replaces an earlier pick of the same kind.
      if (hasOverrides) {
        const typed = typedKinds(e.currentTarget.value, quests, today)
        if (typed.size) setOverrides((o) => [...typed].reduce(clearOverride, o))
      }
    },
    onSelect: (e: SyntheticEvent<HTMLInputElement>) => setCaret(e.currentTarget.selectionStart ?? 0),
    onFocus: () => (initial === "" || value !== initial) && setClosed(false),
  }
  const closeSoon = () => window.setTimeout(() => setClosed(true), 120)

  /** On touch with the tray, each parsed chip is a button with an × that clears it. */
  const chip = (kind: TokenKind, body: ReactNode, cls = "") =>
    trayOn ? (
      <button
        key={kind}
        type="button"
        className={`qchip x${cls ? ` ${cls}` : ""}`}
        tabIndex={-1}
        aria-label={`Clear ${kind === "aim" ? AIM.one : kind}`}
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={() => setPick(kind, undefined)}
      >
        {body}
        <span className="qx" aria-hidden="true">
          ×
        </span>
      </button>
    ) : (
      <span key={kind} className={`qchip${cls ? ` ${cls}` : ""}`}>
        {body}
      </span>
    )

  const chips =
    chipQuest || parsed.questId === null || parsed.day !== undefined || parsed.estimate !== undefined ? (
      <span className="qchips" aria-label="Parsed">
        {chipQuest &&
          chip(
            "aim",
            <>
              <Glyph quest={chipQuest} size={9} />
              {chipQuest.title}
            </>,
          )}
        {parsed.questId === null && chip("aim", NO_AIM)}
        {parsed.day !== undefined && chip("day", parsed.day === null ? "Later" : relativeDay(parsed.day, today))}
        {parsed.estimate !== undefined && chip("estimate", `~${estimateLabel(parsed.estimate)}`, "mono")}
      </span>
    ) : null

  /** The touch chip row: aims (most used first), days, estimates. Tapping the picked one clears it. */
  const tray = trayOn ? <Tray quests={ranked} today={today} parsed={parsed} onPick={(kind, v, on) => setPick(kind, on ? undefined : v)} /> : null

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

  return { value, open, onKey, inputProps, closeSoon, chips, list, sync, reset, quests, overrides, hasOverrides, tray }
}

const TRAY_ESTIMATES = [15, 30, 45, 60, 120]

function Tray({
  quests,
  today,
  parsed,
  onPick,
}: {
  quests: readonly Quest[]
  today: string
  parsed: Parsed
  onPick: (kind: TokenKind, v: string | null | number, on: boolean) => void
}) {
  const days: { key: string; v: string | null; label: string }[] = [
    { key: "today", v: today, label: "Today" },
    { key: "tomorrow", v: addDays(today, 1), label: "Tomorrow" },
  ]
  for (let n = 2; n <= 7; n++) {
    const d = addDays(today, n)
    days.push({ key: d, v: d, label: label.weekdayShort(d) })
  }
  days.push({ key: "later", v: null, label: "Later" })
  const btn = (kind: TokenKind, key: string, v: string | null | number, on: boolean, body: ReactNode, cls = "") => (
    <button
      key={key}
      type="button"
      className={`tchip${on ? " on" : ""}${cls ? ` ${cls}` : ""}`}
      tabIndex={-1}
      aria-pressed={on}
      onPointerDown={keepFocus}
      onMouseDown={keepFocus}
      onClick={() => onPick(kind, v, on)}
    >
      {body}
    </button>
  )
  return (
    <div className="qtray">
      <div className="trow" role="group" aria-label={cap(AIM.one)}>
        <span className="tl">{cap(AIM.one)}</span>
        {quests.map((q) =>
          btn(
            "aim",
            q.id,
            q.id,
            parsed.questId === q.id,
            <>
              <span className="tdot" style={{ background: q.color }} />
              {q.title}
            </>,
          ),
        )}
        {btn("aim", "__none__", null, parsed.questId === null, NO_AIM)}
      </div>
      <div className="trow" role="group" aria-label="Day">
        <span className="tl">Day</span>
        {days.map((d) => btn("day", d.key, d.v, parsed.day !== undefined && parsed.day === d.v, d.label))}
      </div>
      <div className="trow" role="group" aria-label="Estimate">
        <span className="tl">Time</span>
        {TRAY_ESTIMATES.map((m) => btn("estimate", `e${m}`, m, parsed.estimate === m, estimateLabel(m), "mono"))}
      </div>
    </div>
  )
}

/** A one-line add field. Enter adds; `#aim`, `@day` and `~45m` autocomplete and show as chips. On touch, a chip row sets them too. */
export function QuickAdd({ day, questId, placeholder, shortcut, className = "" }: Props) {
  const ref = useRef<HTMLInputElement>(null)
  const f = useTagField(ref, "", { tray: true })
  const [focused, setFocused] = useState(false)
  const blurT = useRef(0)
  useEffect(() => (shortcut && ref.current ? registerQuickAdd(ref.current) : undefined), [shortcut])

  async function submit(el: HTMLInputElement) {
    const v = el.value
    if (!v.trim()) return
    const picked = f.overrides
    el.value = ""
    f.reset()
    const id = await quickAdd(v, { day, questId }, picked)
    if (id) {
      patchView({ flashId: id })
      window.setTimeout(() => patchView({ flashId: null }), 1700)
    } else if (!el.value) {
      el.value = v
      f.sync(el)
    }
  }

  // Hidden while the field is empty and unfocused. Blur waits a beat, so a tap that did blur still lands.
  const showTray = !!f.tray && (focused || !!f.value || f.hasOverrides)
  return (
    <div className="addbox">
      <div className={`add ${className}${f.open ? " open" : ""}`}>
        <span className="plus">{I.plus}</span>
        <input
          ref={ref}
          placeholder={placeholder}
          aria-label={placeholder}
          {...f.inputProps}
          onFocus={() => {
            window.clearTimeout(blurT.current)
            setFocused(true)
            f.inputProps.onFocus()
          }}
          onBlur={() => {
            f.closeSoon()
            blurT.current = window.setTimeout(() => setFocused(false), 200)
          }}
          onKeyDown={(e) => {
            if (f.onKey(e)) return
            if (e.key === "Enter") void submit(e.currentTarget)
          }}
        />
        {f.chips}
        {shortcut && !f.value && <kbd>N</kbd>}
        {f.list}
      </div>
      {showTray && f.tray}
    </div>
  )
}
