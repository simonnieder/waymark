import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { label, relativeDay, toDay } from "../../shared/dates.ts"
import type { Quest, Task, Workspace } from "../../shared/domain.ts"
import { send, undo } from "../api.ts"
import { Glyph } from "../components/Glyph.tsx"
import { Icon, type IconName } from "../components/Icon.tsx"
import { quickAdd, toggleDone, toggleTimer } from "../lib/actions.ts"
import { parseJump, pushRecent, rank, type Rankable } from "../lib/commandSearch.ts"
import { createStore, useStore } from "../lib/createStore.ts"
import { patchView, setAimFilter, setDay, setOverlay, view } from "../state.ts"
import { focusQuickAdd } from "../ui.ts"
import { AIM, cap, NO_AIM } from "../words.ts"
import { focusNewAim, revealAim } from "./AimManage.tsx"
import { upNext } from "./DayColumn.tsx"
import { openReview } from "./ReviewView.tsx"
import { toggleSettings } from "./SettingsSheet.tsx"
import "../command-bar.css"

/**
 * ⌘K / Ctrl+K: one field that finds any task (any day, done or not, later lists) or aim,
 * runs the app's actions and jumps to a typed date. Empty, it shows recent picks and the actions.
 */

const open = createStore(false)
export const useCommandBarOpen = () => useStore(open)
export const openCommandBar = () => open.set(true)
export const closeCommandBar = () => open.set(false)

/** The platform's modifier, for the hint in the shortcuts sheet and the rail tooltip. */
export const MOD_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"

const RECENT_KEY = "waymark-cmd-recent"
function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]")
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []
  } catch {
    return []
  }
}
function saveRecent(list: string[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {}
}

type Item = Rankable &
  (
    | { kind: "task"; task: Task; quest?: Quest }
    | { kind: "aim"; quest: Quest }
    | { kind: "action"; icon: IconName; keys?: string[]; run: () => void }
  )
type Row = Item | { kind: "jump"; key: string; day: string; title: string } | { kind: "add"; key: string; title: string }

/** On a phone the day list and the calendar take turns; App listens for this to show the list. */
const showTaskPane = () => window.dispatchEvent(new CustomEvent("waymark:show-tasks"))

function goToDay(day: string) {
  setOverlay(null)
  setDay(day)
  showTaskPane()
}

function goToTask(t: Task, quest?: Quest) {
  if (t.day === null) {
    revealAim(t.questId, quest)
    patchView({ selId: t.id })
    return
  }
  goToDay(t.day)
  const s = view.get()
  if (s.aimFilter !== null && (t.questId ?? "") !== s.aimFilter) setAimFilter(null)
  patchView({ selId: t.id, flashId: t.done ? null : t.id, showDone: t.done || s.showDone })
  window.setTimeout(() => view.get().flashId === t.id && patchView({ flashId: null }), 1900)
  // The day column swaps its content after a short fade; scroll once the row exists.
  window.setTimeout(() => document.querySelector(`.col .row[data-id="${CSS.escape(t.id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 260)
}

function newTask() {
  const s = view.get()
  const today = toDay()
  if (s.overlay) setOverlay(null)
  if (s.day < today) setDay(today)
  showTaskPane()
  requestAnimationFrame(() => requestAnimationFrame(() => focusQuickAdd()))
}

/** Same pick as the S key: the running task, else the selected one, else the first up next today. */
function timerTarget(ws: Workspace, today: string): { task: Task; running: boolean } | null {
  const running = ws.timer ? ws.tasks.find((x) => x.id === ws.timer!.taskId) : undefined
  if (running) return { task: running, running: true }
  const s = view.get()
  const sel = s.selId ? ws.tasks.find((t) => t.id === s.selId) : undefined
  const t = (sel && !sel.done ? sel : undefined) ?? upNext(ws, today, today, s.aimFilter)[0] ?? upNext(ws, today, today)[0]
  return t ? { task: t, running: false } : null
}

function actions(ws: Workspace, today: string): Item[] {
  const a = (key: string, title: string, icon: IconName, run: () => void, keys?: string[], words = ""): Item => ({ key: `act:${key}`, kind: "action", title, icon, run, keys, words })
  const theme = typeof document !== "undefined" && document.documentElement.dataset.theme === "light" ? "dark" : "light"
  const timer = timerTarget(ws, today)
  const list: Item[] = [
    a("today", "Go to today", "today", () => goToDay(today), undefined, "day home list now"),
    a("week", "Week overview", "week", () => setOverlay("week"), ["W"], "plan"),
    a("focus", "Focus screen", "focus", () => setOverlay("focus"), ["F"]),
    a("aims", cap(AIM.many), "quests", () => setOverlay("aims"), ["Shift", "A"], "goals quests later backlog drawer"),
    a("review", "Weekly review", "review", () => openReview(), ["R"], "reflection stats hours"),
    a("settings", "Settings", "settings", () => toggleSettings(true), [","], "preferences options"),
    a("keys", "Keyboard shortcuts", "keyboard", () => patchView({ keys: true }), ["?"], "help keys"),
    a("new-task", "New task", "plus", newTask, ["N"], "add create todo"),
    a("new-aim", `New ${AIM.one}`, "plus", focusNewAim, undefined, "add create goal quest"),
  ]
  if (timer)
    list.push(
      a("timer", timer.running ? `Stop timer · ${timer.task.title}` : `Start timer · ${timer.task.title}`, timer.running ? "stop" : "play", () => void toggleTimer(timer.task.id), ["S"], "stopwatch track time start stop"),
    )
  list.push(
    a("theme", `Switch to ${theme} theme`, theme === "dark" ? "moon" : "sun", () => void send({ _tag: "UpdateSettings", patch: { theme } }), ["T"], "dark light mode appearance toggle"),
    a("undo", "Undo", "undo", () => void undo(), ["Z"], "revert back"),
  )
  return list
}

/** One entry per repeating series: the next open copy, so "Plan tomorrow" shows once, not sixty times. */
function searchableTasks(ws: Workspace, today: string): Task[] {
  const bySeries = new Map<string, Task>()
  const out: Task[] = []
  const score = (t: Task) => (t.done ? 2e9 : 0) + (t.day === null ? 1e9 : Math.abs(Date.parse(t.day) - Date.parse(today)) / 864e5 + (t.day < today ? 0.5 : 0))
  for (const t of ws.tasks) {
    if (!t.seriesId) {
      out.push(t)
      continue
    }
    const prev = bySeries.get(t.seriesId)
    if (!prev || score(t) < score(prev)) bySeries.set(t.seriesId, t)
  }
  // Equal scores keep this order: by day (later list last), then as the lists show them.
  return [...out, ...bySeries.values()].sort((a, b) => (a.day === b.day ? a.order - b.order : a.day === null ? 1 : b.day === null ? -1 : a.day < b.day ? -1 : 1))
}

function buildItems(ws: Workspace, today: string): Item[] {
  const qm = new Map(ws.quests.map((q) => [q.id, q]))
  const aims: Item[] = [...ws.quests]
    .sort((a, b) => (a.status === b.status ? a.order - b.order : a.status === "active" ? -1 : 1))
    .map((q) => ({ key: `aim:${q.id}`, kind: "aim", title: q.title, quest: q, words: `${AIM.one} ${q.description}`, archived: q.status === "completed" }))
  const tasks: Item[] = searchableTasks(ws, today).map((t) => {
    const quest = t.questId ? qm.get(t.questId) : undefined
    const when = t.day === null ? "later" : `${relativeDay(t.day, today)} ${label.weekdayLong(t.day)} ${label.dayMonth(t.day)}`
    return { key: `task:${t.id}`, kind: "task", title: t.title, task: t, quest, day: t.day, done: t.done, words: `${quest?.title ?? NO_AIM} ${when} ${t.notes}` }
  })
  return [...actions(ws, today), ...aims, ...tasks]
}

const dayChip = (day: string | null, today: string) => {
  if (day === null) return "Later"
  const rel = relativeDay(day, today)
  return /^(Today|Tomorrow|Yesterday)$/.test(rel) ? rel : `${label.weekdayShort(day)} ${label.dayMonth(day)}`
}

export function CommandBar({ ws, today }: { ws: Workspace; today: string }) {
  const show = useCommandBarOpen()
  const [q, setQ] = useState("")
  const [sel, setSel] = useState(0)
  const [recent, setRecent] = useState<string[]>(loadRecent)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  // ⌘K / Ctrl+K anywhere toggles it; while open, Esc closes it before anything underneath sees the key.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault()
        e.stopPropagation()
        open.set(!open.get())
      } else if (open.get() && e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        open.set(false)
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [])

  useEffect(() => {
    if (!show) return
    setQ("")
    setSel(0)
    setRecent(loadRecent())
    requestAnimationFrame(() => input.current?.focus())
  }, [show])

  const items = useMemo(() => (show ? buildItems(ws, today) : []), [show, ws, today])
  const rows: Array<{ section?: string; row: Row }> = useMemo(() => {
    if (!show) return []
    const query = q.trim()
    if (!query) {
      const byKey = new Map(items.map((i) => [i.key, i]))
      const rec = recent.map((k) => byKey.get(k)).filter((x): x is Item => !!x)
      const acts = items.filter((i) => i.kind === "action" && !rec.includes(i))
      return [...rec.map((row, i) => ({ row, section: i === 0 ? "Recent" : undefined })), ...acts.map((row, i) => ({ row, section: i === 0 ? "Actions" : undefined }))]
    }
    const out: Array<{ section?: string; row: Row }> = []
    const day = parseJump(query, today)
    if (day) out.push({ row: { kind: "jump", key: `jump:${day}`, day, title: `Go to ${label.long(day)}` } })
    for (const row of rank(query, items, today, 30)) out.push({ row })
    out.push({ row: { kind: "add", key: "add", title: query } })
    return out
  }, [show, q, items, recent, today])

  useEffect(() => setSel(0), [q])
  useEffect(() => {
    list.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" })
  }, [sel])

  if (!show) return null

  const pick = (row: Row) => {
    open.set(false)
    if (row.kind !== "jump" && row.kind !== "add") {
      const next = pushRecent(recent, row.key)
      setRecent(next)
      saveRecent(next)
    }
    switch (row.kind) {
      case "jump":
        return goToDay(row.day)
      case "add": {
        const s = view.get()
        const day = s.overlay === null && s.day >= today ? s.day : today
        void quickAdd(row.title, { day }).then((id) => {
          if (!id) return
          goToDay(day)
          patchView({ flashId: id })
          window.setTimeout(() => patchView({ flashId: null }), 1700)
        })
        return
      }
      case "task":
        return goToTask(row.task, row.quest)
      case "aim":
        return revealAim(row.quest.id, row.quest)
      case "action":
        return row.run()
    }
  }

  const onKey = (e: ReactKeyboardEvent) => {
    const n = rows.length
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
      e.preventDefault()
      if (n) setSel((i) => (i + 1) % n)
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
      e.preventDefault()
      if (n) setSel((i) => (i - 1 + n) % n)
    } else if (e.key === "Enter") {
      e.preventDefault()
      const r = rows[sel]?.row
      if (r) pick(r)
    } else if (e.key === "Tab") {
      e.preventDefault()
    }
  }

  const current = rows[sel]?.row
  return (
    <div className="cmdk-wrap" onPointerDown={(e) => e.target === e.currentTarget && open.set(false)}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Search and commands">
        <div className="cmdk-field">
          <Icon name="search" size={16} />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Search tasks and aims, run a command, or type a date"
            aria-label="Search tasks, aims and commands"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
            aria-activedescendant={current ? `cmdk-${sel}` : undefined}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
          />
          <button className="cmdk-close" onClick={() => open.set(false)} aria-label="Close">
            <span className="wide-only">
              <kbd>esc</kbd>
            </span>
            <span className="phone-only">Cancel</span>
          </button>
        </div>
        <div className="cmdk-list scroll" id="cmdk-list" role="listbox" ref={list}>
          {rows.map(({ row, section }, i) => (
            <Section key={row.key} section={section}>
              <div
                id={`cmdk-${i}`}
                data-i={i}
                role="option"
                aria-selected={i === sel}
                className={`cmdk-row k-${row.kind}${i === sel ? " hi" : ""}`}
                onPointerMove={() => i !== sel && setSel(i)}
                onClick={() => pick(row)}
              >
                <RowBody row={row} today={today} />
              </div>
            </Section>
          ))}
          {rows.length === 0 && <div className="cmdk-empty">Nothing yet.</div>}
        </div>
        <div className="cmdk-foot wide-only">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>↵</kbd> open
          </span>
          <span>
            <kbd>esc</kbd> close
          </span>
          <span className="r">Dates work too: tue, 12 dec, next week</span>
        </div>
      </div>
    </div>
  )
}

function Section({ section, children }: { section?: string; children: ReactNode }) {
  return (
    <>
      {section && <div className="cmdk-sect">{section}</div>}
      {children}
    </>
  )
}

function RowBody({ row, today }: { row: Row; today: string }) {
  switch (row.kind) {
    case "jump":
      return (
        <>
          <span className="cmdk-ic">
            <Icon name="calendar" size={16} />
          </span>
          <span className="cmdk-t">{row.title}</span>
          <span className="cmdk-date">{row.day}</span>
        </>
      )
    case "add":
      return (
        <>
          <span className="cmdk-ic">
            <Icon name="plus" size={16} />
          </span>
          <span className="cmdk-t">
            Add task <span className="cmdk-q">“{row.title}”</span>
          </span>
          <span className="cmdk-kind">#{AIM.one} @day work</span>
        </>
      )
    case "action":
      return (
        <>
          <span className="cmdk-ic">
            <Icon name={row.icon} size={16} />
          </span>
          <span className="cmdk-t">{row.title}</span>
          {row.keys && (
            <span className="cmdk-keys">
              {row.keys.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </span>
          )}
        </>
      )
    case "aim":
      return (
        <>
          <span className="cmdk-ic">
            <Glyph quest={row.quest} size={14} />
          </span>
          <span className="cmdk-t">{row.quest.title}</span>
          <span className="cmdk-kind">{row.quest.status === "completed" ? `Completed ${AIM.one}` : cap(AIM.one)}</span>
        </>
      )
    case "task": {
      const t = row.task
      return (
        <>
          <button
            className={`cmdk-check${t.done ? " done" : ""}`}
            aria-label={t.done ? "Reopen" : "Complete"}
            data-tip={t.done ? "Reopen" : "Complete"}
            onClick={(e) => {
              e.stopPropagation()
              void toggleDone(t.id)
            }}
          >
            <Icon name="check" size={10} />
          </button>
          <span className={`cmdk-t${t.done ? " done" : ""}`}>{t.title}</span>
          {row.quest ? (
            <span className="cmdk-aim" style={{ "--c": row.quest.color } as CSSProperties}>
              <i />
              {row.quest.title}
            </span>
          ) : null}
          <span className={`cmdk-date${t.day !== null && t.day < today && !t.done ? " late" : ""}`}>{dayChip(t.day, today)}</span>
        </>
      )
    }
  }
}
