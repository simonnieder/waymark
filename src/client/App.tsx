import { DotLogo } from "./components/DotClock.tsx"
import { Component, type ErrorInfo, type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { addDays, toDay } from "../shared/dates.ts"
import { data, ensureRange, send, undo, useConn, useLoadError, useWorkspace } from "./api.ts"
import { MoveMenu, moveDays } from "./components/MoveMenu.tsx"
import { Toasts } from "./components/Toasts.tsx"
import { ScreenInfo } from "./components/ScreenInfo.tsx"
import { DeleteMenu } from "./components/DeleteMenu.tsx"
import { useEntries } from "./hooks/useWs.ts"
import { useToday } from "./hooks/useToday.ts"
import { deleteTask, moveTask, nudge, toggleDone, toggleTimer } from "./lib/actions.ts"
import { questMap } from "./lib/derive.ts"
import { openMoveMenu, patchView, setAimFilter, setDay, setOverlay, toggleOverlay, useView, view, zoomCalendar } from "./state.ts"
import { focusQuickAdd } from "./ui.ts"
import { AIM, cap } from "./words.ts"
import { AimsView } from "./views/AimsView.tsx"
import { DayCalendar } from "./views/DayCalendar.tsx"
import { DayColumn, filterChips, upNext } from "./views/DayColumn.tsx"
import { pageWeek } from "./lib/days.ts"
import { EntryPopover } from "./components/EntryPopover.tsx"
import { FocusScreen, focusTask } from "./views/FocusScreen.tsx"
import { Ribbon } from "./views/Ribbon.tsx"
import { ShortcutsSheet } from "./views/ShortcutsSheet.tsx"
import { WeekOverview } from "./views/WeekOverview.tsx"
import { openReview, ReviewView } from "./views/ReviewView.tsx"
import { SettingsSheet, toggleSettings, useSettingsOpen } from "./views/SettingsSheet.tsx"
import { CommandBar, MOD_KEY, openCommandBar, useCommandBarOpen } from "./views/CommandBar.tsx"
import { TaskDetail } from "./views/TaskDetail.tsx"
import { detailId, openDetail } from "./lib/detail.ts"

export type Theme = "light" | "dark"
const darkQuery = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null
const osTheme = (): Theme => (darkQuery && !darkQuery.matches ? "light" : "dark")
/** "system" follows the OS. */
export const effectiveTheme = (t: string | undefined): Theme => (t === "light" ? "light" : t === "dark" ? "dark" : osTheme())
/** Phone layout: matches the CSS breakpoint where the rail becomes a bottom bar. */
const phoneQuery = typeof window !== "undefined" ? window.matchMedia("(max-width: 700px)") : null
const usePhone = () =>
  useSyncExternalStore(
    (cb) => {
      phoneQuery?.addEventListener("change", cb)
      return () => phoneQuery?.removeEventListener("change", cb)
    },
    () => !!phoneQuery?.matches,
  )
const useOsTheme = () =>
  useSyncExternalStore(
    (cb) => {
      darkQuery?.addEventListener("change", cb)
      return () => darkQuery?.removeEventListener("change", cb)
    },
    osTheme,
  )

/** Keeps a render error from blanking the whole app. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Waymark crashed", error, info.componentStack)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="app boot">
        <div className="crash">
          <h2>Something broke.</h2>
          <p>Your data is safe on the server. Reload to carry on.</p>
          <pre className="mono">{this.state.error.message}</pre>
          <div className="btns">
            <button className="chip on" onClick={() => location.reload()}>
              Reload
            </button>
            <button className="chip" onClick={() => this.setState({ error: null })}>
              Try again
            </button>
          </div>
        </div>
      </div>
    )
  }
}

export function App() {
  const ws = useWorkspace()
  const error = useLoadError()
  useOsTheme()
  const theme = effectiveTheme(ws?.settings.theme)
  useEffect(() => {
    if (!ws) return
    document.documentElement.dataset.theme = theme
    // Browser chrome / status bar follows the app's theme, not just the OS one.
    const paper = theme === "light" ? "#f5f5f4" : "#10120f"
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", paper))
    try {
      localStorage.setItem("waymark-theme", theme)
    } catch {}
  }, [theme, !!ws])
  useKeyboard()

  if (!ws)
    return (
      <div className="app boot">
        <div className="bootmsg">{error ? `Couldn't load the workspace: ${error}` : "Loading…"}</div>
      </div>
    )
  return <Shell />
}

function Shell() {
  const ws = useWorkspace()!
  const { entries, now } = useEntries()
  const today = useToday()
  const quests = useMemo(() => questMap(ws), [ws.quests])
  const day = useView((s) => s.day)
  const overlay = useView((s) => s.overlay)
  const phone = usePhone()
  // On a phone the task list and the calendar share the screen; the bottom bar picks one.
  const [pane, setPane] = useState<Pane>("tasks")
  // The command bar asks for the task list when it jumps to a day or task.
  useEffect(() => {
    const show = () => setPane("tasks")
    window.addEventListener("waymark:show-tasks", show)
    return () => window.removeEventListener("waymark:show-tasks", show)
  }, [])
  useEffect(() => ensureRange(addDays(day, -7), addDays(day, 7)), [day])
  const shared = { ws, quests, entries, now, today }

  return (
    <div className="app">
      <Rail overlay={overlay} pane={phone ? pane : "tasks"} setPane={setPane} phone={phone} />
      {/* Week, aims and review replace the day view beside the rail; only focus covers everything. */}
      {overlay === "review" ? (
        <ReviewView ws={ws} quests={quests} now={now} today={today} />
      ) : overlay === "week" ? (
        <WeekOverview {...shared} />
      ) : overlay === "aims" ? (
        <AimsView {...shared} />
      ) : (
      <div className="main">
        <Ribbon {...shared} />
        <main className={`body split show-${pane}`}>
          <section className="pane calpane" aria-label="Logged time">
            <DayCalendar {...shared} />
          </section>
          <section className="pane listpane">
            <div className="scroll">
              <DayColumn {...shared} />
            </div>
          </section>
        </main>
      </div>
      )}
      <FocusScreen {...shared} />
      <TaskDetail {...shared} />
      <ShortcutsSheet />
      <SettingsSheet ws={ws} />
      <MoveMenu ws={ws} today={today} />
      <DeleteMenu ws={ws} />
      <EntryPopover ws={ws} />
      <CommandBar ws={ws} today={today} />
      <Toasts />
      <ScreenInfo />
    </div>
  )
}

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 18 18" aria-hidden="true">
    {children}
  </svg>
)

type Pane = "tasks" | "cal"

function Rail({ overlay, pane, setPane, phone }: { overlay: string | null; pane: Pane; setPane: (p: Pane) => void; phone: boolean }) {
  const conn = useConn()
  const ws = useWorkspace()!
  const settingsOpen = useSettingsOpen()
  const searchOpen = useCommandBarOpen()
  // The short word under each icon only shows in the phone tab bar, which keeps four tabs (Today, Logged,
  // Week, Review); search, aims and settings move to the day header there (PhoneTools), focus to ⌘K.
  const btn = (on: boolean, tip: string, label: string, onClick: () => void, icon: ReactNode, cls = "", short = label) => (
    <button className={`${on ? "on" : ""} ${cls}`.trim() || undefined} data-tip={tip} aria-label={label} onClick={onClick}>
      {icon}
      <span className="rl" aria-hidden="true">
        {short}
      </span>
    </button>
  )
  return (
    <nav className="rail" aria-label="Views">
      <div className="logo" data-tip="Waymark">
        <DotLogo pitch={4} />
      </div>
      {btn(searchOpen, `Search  ${MOD_KEY} K`, "Search", openCommandBar, svg(<><circle cx="8" cy="8" r="4.75" /><path d="m11.5 11.5 4 4" /></>), "search-btn nophone")}
      {btn(overlay === null && pane === "tasks", "Day", "Day", () => {
        const fromCal = phone && overlay === null && pane === "cal"
        setOverlay(null)
        setPane("tasks")
        if (!fromCal) setDay(toDay())
      }, svg(<><circle cx="9" cy="9" r="6.5" /><circle cx="9" cy="9" r="2" fill="currentColor" stroke="none" /></>), "", "Today")}
      {btn(overlay === null && pane === "cal", "Logged time", "Logged time", () => {
        setOverlay(null)
        setPane("cal")
      }, svg(<><rect x="3" y="2.5" width="12" height="13" rx="2.5" /><path d="M6 6.5h6M6 9.5h4" /></>), "phone-only", "Logged")}
      {btn(overlay === "week", "Week overview  W", "Week overview", () => toggleOverlay("week"), svg(<><rect x="2.5" y="3" width="13" height="12" rx="2.5" /><path d="M6.8 3v12M11.2 3v12" /></>), "", "Week")}
      {btn(overlay === "focus", "Focus  F", "Focus", () => toggleOverlay("focus"), svg(<><path d="M3 6.5V3.5h3M12 3.5h3v3M15 11.5v3h-3M6 14.5H3v-3" /><circle cx="9" cy="9" r="2.2" /></>), "nophone")}
      {btn(overlay === "aims", `${cap(AIM.many)}  A`, cap(AIM.many), () => toggleOverlay("aims"), svg(<path d="M4 15.5V2.5M4 3h9l-2 3.25L13 9.5H4" />), "nophone")}
      {btn(overlay === "review", "Weekly review  R", "Weekly review", () => (overlay === "review" ? setOverlay(null) : openReview()), svg(<path d="M3 15.5h12M4.5 15.5V10M7.5 15.5V6M10.5 15.5v-3.5M13.5 15.5V3.5" />), "", "Review")}
      <div className="spacer" />
      <span
        className={`conn ${conn}`}
        data-tip={conn === "open" ? "Live: changes from agents show up here" : conn === "connecting" ? "Connecting…" : "Offline, reconnecting…"}
      />
      {btn(false, "Theme  T", "Toggle theme", () => toggleTheme(ws.settings.theme), svg(<><circle cx="9" cy="9" r="6.25" /><path d="M9 2.75v12.5A6.25 6.25 0 0 0 9 2.75Z" fill="currentColor" stroke="none" /></>), "theme-btn nophone", "Theme")}
      {btn(settingsOpen, "Settings  ,", "Settings", () => toggleSettings(), svg(<><circle cx="9" cy="9" r="2.3" /><path d="M9 2.5v2M9 13.5v2M15.5 9h-2M4.5 9h-2M13.6 4.4l-1.4 1.4M5.8 12.2l-1.4 1.4M13.6 13.6l-1.4-1.4M5.8 5.8 4.4 4.4" /></>), "nophone")}
      {btn(false, "Shortcuts  ?", "Shortcuts", () => patchView({ keys: !view.get().keys }), svg(<><circle cx="9" cy="9" r="6.5" /><path d="M7.1 7.2a2 2 0 1 1 2.6 1.9c-.5.2-.7.6-.7 1.1v.3" /><circle cx="9" cy="12.6" r=".6" fill="currentColor" stroke="none" /></>), "keys")}
    </nav>
  )
}

function toggleTheme(current: string) {
  void send({ _tag: "UpdateSettings", patch: { theme: effectiveTheme(current) === "light" ? "dark" : "light" } })
}

function scrollSelIntoView(id: string) {
  requestAnimationFrame(() => document.querySelector(`.col .row[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" }))
}

function useKeyboard() {
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const ws = data.get().view
      if (!ws) return
      const s = view.get()
      const today = toDay()
      const el = ev.target as HTMLElement | null
      const typing = !!el && (el.matches?.("input, textarea, select") || el.isContentEditable)
      const k = ev.key

      if (el?.closest(".queue-head button") && [" ", "Enter"].includes(k)) return
      if (k === "Escape") {
        if (s.cal) patchView({ cal: null })
        else if (s.move) patchView({ move: null })
        else if (s.del) patchView({ del: null })
        else if (s.swipeId) patchView({ swipeId: null })
        else if (s.keys) patchView({ keys: false })
        else if (typing) el!.blur()
        else if (s.overlay) setOverlay(null)
        else if (s.selId) patchView({ selId: null })
        return
      }
      if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && k.toLowerCase() === "z" && !typing) {
        ev.preventDefault()
        void undo()
        return
      }
      if (s.cal || typing || ev.metaKey || ev.ctrlKey || ev.altKey) return

      if (s.del) {
        const scope = ({ "1": "this", "2": "future", "3": "all" } as const)[k as "1" | "2" | "3"]
        if (scope) void deleteTask(s.del.taskId, { scope })
        return
      }
      if (s.move) {
        const id = s.move.taskId
        if (/^[1-4]$/.test(k)) {
          patchView({ move: null })
          void moveTask(id, moveDays(today)[Number(k) - 1], { undoToast: true })
        } else if (k === "l" || k === "L") {
          patchView({ move: null })
          void moveTask(id, null, { undoToast: true })
        }
        return
      }

      const sel = s.selId ? ws.tasks.find((t) => t.id === s.selId) : undefined
      const lower = k.length === 1 ? k.toLowerCase() : k
      const queue = upNext(ws, s.day, today, s.aimFilter, s.groupByAim)
      const order = queue.map((t) => t.id)
      const step = (dir: number) => {
        if (!order.length) return
        const i = s.selId ? order.indexOf(s.selId) : -1
        const next = order[i < 0 ? (dir > 0 ? 0 : order.length - 1) : Math.max(0, Math.min(order.length - 1, i + dir))]
        patchView({ selId: next })
        if (detailId()) openDetail(next)
        scrollSelIntoView(next)
      }

      if ((k === "ArrowDown" || k === "ArrowUp" || lower === "j" || lower === "k") && ev.shiftKey) {
        // Shift+J/K: move the selected task down or up the list.
        ev.preventDefault()
        const siblings = s.groupByAim ? queue.filter((t) => t.questId === sel?.questId).map((t) => t.id) : order
        const i = sel ? siblings.indexOf(sel.id) : -1
        if (!sel || i < 0) return
        const down = k === "ArrowDown" || lower === "j"
        if (down ? i >= siblings.length - 1 : i <= 0) return
        const beforeId = down ? (siblings[i + 2] ?? null) : siblings[i - 1]
        void moveTask(sel.id, sel.day, beforeId ? { beforeId } : { toEnd: true })
        return
      }
      if ((k === "ArrowRight" || k === "ArrowLeft" || lower === "h" || lower === "l") && ev.shiftKey) {
        ev.preventDefault()
        if (sel && !sel.done) nudge(sel.id, k === "ArrowRight" || lower === "l" ? 1 : -1)
        return
      }
      switch (lower) {
        case "ArrowLeft":
        case "h":
          setDay(addDays(s.day, -1))
          break
        case "ArrowRight":
        case "l":
          setDay(addDays(s.day, 1))
          break
        case "w":
          toggleOverlay("week")
          break
        case "a":
          // a: append to the title (vim); Shift+A: the aims view.
          if (ev.shiftKey || !sel) toggleOverlay("aims")
          else patchView({ editId: sel.id, editCaret: "end" })
          break
        case "i":
          if (sel) patchView({ editId: sel.id, editCaret: "start" })
          break
        case "x":
          if (sel) void toggleDone(sel.id, { undoToast: true })
          break
        case "/":
          ev.preventDefault()
          openCommandBar()
          break
        case "r":
          if (s.overlay === "review") setOverlay(null)
          else openReview()
          break
        case "f":
          toggleOverlay("focus")
          break
        case "t":
          toggleTheme(ws.settings.theme)
          break
        case ",":
          toggleSettings()
          break
        case "?":
          patchView({ keys: !s.keys })
          break
        case "j":
        case "ArrowDown":
          ev.preventDefault()
          step(1)
          break
        case "k":
        case "ArrowUp":
          ev.preventDefault()
          step(-1)
          break
        case " ": {
          ev.preventDefault()
          const t = s.overlay === "focus" ? focusTask(ws, today) : sel
          if (t) void toggleDone(t.id, { undoToast: true })
          break
        }
        case "s": {
          // Selected task, else the running one, else the first task up next today (what the Now card offers).
          const running = ws.timer ? ws.tasks.find((x) => x.id === ws.timer!.taskId) : undefined
          const t =
            s.overlay === "focus" ? focusTask(ws, today) : (sel && !sel.done ? sel : (running ?? upNext(ws, today, today, s.aimFilter)[0] ?? upNext(ws, today, today)[0]))
          if (t && !t.done) void toggleTimer(t.id, { undoToast: true })
          break
        }
        case "[":
        case "]":
          setDay(pageWeek(s.day, k === "]" ? 1 : -1))
          break
        case "0":
        case "1":
        case "2":
        case "3":
        case "4":
        case "5":
        case "6":
        case "7":
        case "8":
        case "9": {
          const chip = filterChips(ws, s.day, today, s.aimFilter)[Number(k)]
          if (chip) setAimFilter(s.aimFilter === chip.key && chip.key !== null ? null : chip.key)
          break
        }
        case "m":
          if (sel && !sel.done) openMoveMenu(sel.id, document.querySelector(`.row[data-id="${CSS.escape(sel.id)}"]`))
          break
        case "n":
          ev.preventDefault()
          if (s.overlay === "week" || s.overlay === "focus" || s.overlay === "review") setOverlay(null)
          if (s.day < today) setDay(today)
          requestAnimationFrame(() => requestAnimationFrame(() => focusQuickAdd()))
          break
        case "Enter":
          if (sel) openDetail(sel.id)
          break
        case "e":
          if (sel) patchView({ editId: sel.id, editCaret: "all" })
          break
        case "z":
          void undo()
          break
        case "+":
        case "=":
          zoomCalendar(1)
          break
        case "-":
          zoomCalendar(-1)
          break
        case "Delete":
        case "Backspace":
          if (sel) void deleteTask(sel.id, { anchor: document.querySelector(`.row[data-id="${CSS.escape(sel.id)}"]`) })
          break
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
}
