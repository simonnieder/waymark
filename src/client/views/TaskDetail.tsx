import { type CSSProperties, useEffect, useRef, useState } from "react"
import { addDays, dayStart, formatDuration, relativeDay, startOfWeek, timeOfDay, toDay } from "../../shared/dates.ts"
import type { Entry, Task, Workspace } from "../../shared/domain.ts"
import { findOverlap, overlapMessage } from "../../shared/entries.ts"
import { data, send } from "../api.ts"
import { Glyph } from "../components/Glyph.tsx"
import { Icon } from "../components/Icon.tsx"
import { Markdown } from "../components/Markdown.tsx"
import { useTagField } from "../components/QuickAdd.tsx"
import { RepeatEditor } from "../components/RepeatEditor.tsx"
import { checkEntryRange, deleteTask, logTime, moveTask, toggleDone, toggleTimer } from "../lib/actions.ts"
import { closeDetail, useDetailId } from "../lib/detail.ts"
import { activeQuests, type QuestMap } from "../lib/derive.ts"
import { clock, dur, plural, shortDate } from "../lib/format.ts"
import { checklistCount, toggleChecklist } from "../lib/markdown.ts"
import { parseQuickAdd } from "../lib/quickAdd.ts"
import { patchView, view } from "../state.ts"
import { toast, ui } from "../ui.ts"
import { AIM, cap, NO_AIM } from "../words.ts"
import "../task-detail.css"

interface Props {
  ws: Workspace
  quests: QuestMap
  entries: readonly Entry[]
  now: number
  today: string
}

/**
 * The task detail panel: a side pane on wide screens, a full-screen sheet on a phone.
 * Every field saves on its own (UpdateTask, MoveTask, SetRecurrence, LogTime). Esc closes.
 */
export function TaskDetail(props: Props) {
  const id = useDetailId()
  const task = id ? props.ws.tasks.find((t) => t.id === id) : undefined

  // A deleted task (or one undone out of existence) closes the panel.
  useEffect(() => {
    if (id && !task) closeDetail()
  }, [id, !!task])

  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle("detail-open", !!task)
    return () => root.classList.remove("detail-open")
  }, [!!task])

  // Esc closes the panel, ahead of the app's own Escape handling, unless a menu on top of it is open.
  useEffect(() => {
    if (!id) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      const s = view.get()
      if (s.cal || s.move || s.del || s.keys || ui.get().commandOpen) return
      if (document.querySelector(".sheetwrap.show")) return
      const el = e.target as HTMLElement | null
      if (el?.getAttribute?.("aria-expanded") === "true") return
      e.stopImmediatePropagation()
      e.preventDefault()
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      closeDetail()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [id])

  return (
    <aside className={`tdetail${task ? " show" : ""}`} role="dialog" aria-label="Task details" aria-hidden={!task}>
      {task && <Panel key={task.id} {...props} task={task} />}
    </aside>
  )
}

type Field = "title" | "notes" | "questId"

function Panel({ ws, task: t, quests, entries, now, today }: Props & { task: Task }) {
  const q = quests.get(t.questId ?? "")
  const recurring = !!t.seriesId
  const running = ws.timer?.taskId === t.id
  // Recurring copies: the first edit goes to this one and asks whether to apply it to every repeat.
  const scope = useRef<"ask" | "this" | "all">("ask")
  const [asking, setAsking] = useState(false)
  const touched = useRef(new Set<Field>())
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])

  async function update(patch: Partial<Pick<Task, Field>>) {
    for (const k of Object.keys(patch) as Field[]) touched.current.add(k)
    const all = recurring && scope.current === "all"
    await send({ _tag: "UpdateTask", id: t.id, ...patch, ...(all ? { applyToSeries: true } : {}) })
    if (recurring && scope.current === "ask") setAsking(true)
  }
  function answer(all: boolean) {
    scope.current = all ? "all" : "this"
    setAsking(false)
    if (!all) return
    const cur = data.get().view?.tasks.find((x) => x.id === t.id)
    if (!cur) return
    const patch: Partial<Pick<Task, Field>> = {}
    for (const k of touched.current) (patch as Record<Field, unknown>)[k] = cur[k]
    void send({ _tag: "UpdateTask", id: t.id, ...patch, applyToSeries: true }).then((r) => r.ok && toast("Changed every repeat from here on."))
  }

  async function saveTitle(input: string) {
    const p = parseQuickAdd(input, activeQuests(ws), today)
    const title = p.title || t.title
    const patch: { title?: string; questId?: string } = {}
    if (title !== t.title) patch.title = title
    if (p.questId && p.questId !== t.questId) patch.questId = p.questId
    if (Object.keys(patch).length) await update(patch)
    if (p.day !== undefined && p.day !== t.day) await moveTask(t.id, p.day !== null && p.day < today ? today : p.day)
  }

  const nextWeek = addDays(startOfWeek(today), 7)
  const dayChips: Array<[string, string | null]> = [
    ["Today", today],
    ["Tomorrow", addDays(today, 1)],
    ["Next week", nextWeek],
    ["Later", null],
  ]
  const where = t.day === null ? `Later, on ${q ? `${q.title}'s` : `the ${NO_AIM}`} list` : t.day === today ? "Today" : `${relativeDay(t.day, today)} · ${shortDate(t.day)}`

  return (
    <div className="td-in" ref={ref} tabIndex={-1} style={q ? ({ "--c": q.color } as CSSProperties) : undefined}>
      <header className="td-head">
        <span className="td-where">
          {where}
          {recurring && (
            <span className="td-rep" title="Repeats">
              <Icon name="recurring" size={13} />
            </span>
          )}
        </span>
        <button className="td-x" aria-label="Close" title="Close (Esc)" onClick={closeDetail}>
          <Icon name="close" size={16} />
        </button>
      </header>

      <div className="td-body scroll">
        <div className={`td-titlewrap${t.done ? " done" : ""}`}>
          <button className="check td-check" aria-label={t.done ? "Mark as not done" : "Complete"} onClick={() => void toggleDone(t.id)}>
            <svg viewBox="0 0 10 10">
              <path d="M2 5.2 4.2 7.3 8 2.9" />
            </svg>
          </button>
          <TitleField key={t.title} task={t} onSave={saveTitle} />
        </div>

        {asking && (
          <div className="td-ask" role="group" aria-label="Apply to repeats">
            <span>This task repeats. Change only this one, or every repeat?</span>
            <span className="td-ask-b">
              <button className="chip" onClick={() => answer(false)}>
                Only this one
              </button>
              <button className="chip on" onClick={() => answer(true)}>
                All repeats
              </button>
            </span>
          </div>
        )}

        <div className="td-rows">
          <div className="td-row">
            <span className="td-k">{cap(AIM.one)}</span>
            <span className="td-v td-chips" role="radiogroup" aria-label={cap(AIM.one)}>
              {[...activeQuests(ws), null].map((a) => {
                const on = (a?.id ?? null) === t.questId
                return (
                  <button
                    key={a?.id ?? "none"}
                    role="radio"
                    aria-checked={on}
                    className={`fchip${on ? " on" : ""}`}
                    onClick={() => !on && void update({ questId: a?.id ?? null })}
                  >
                    <Glyph quest={a} size={10} />
                    <span className="fl">{a ? a.title : NO_AIM}</span>
                  </button>
                )
              })}
            </span>
          </div>
          <div className="td-row">
            <span className="td-k">Day</span>
            <span className="td-v td-chips">
              {dayChips.map(([l, d]) => (
                <button key={l} className={`fchip${t.day === d ? " on" : ""}`} aria-pressed={t.day === d} onClick={() => void moveTask(t.id, d)}>
                  {l}
                </button>
              ))}
              <input
                className="td-date mono"
                type="date"
                aria-label="Pick a day"
                min={today}
                value={t.day ?? ""}
                onChange={(e) => {
                  const d = e.currentTarget.value
                  if (d && d !== t.day) void moveTask(t.id, d)
                }}
              />
            </span>
          </div>
          <RepeatEditor ws={ws} task={t} today={today} />
        </div>

        <Notes text={t.notes} onSave={(notes) => void update({ notes })} />

        <TimeHistory ws={ws} task={t} entries={entries} today={today} running={running} />
      </div>

      <footer className="td-foot">
        {!t.done && (
          <button className={`chip${running ? " on" : ""}`} onClick={() => void toggleTimer(t.id)}>
            {running ? (
              <>
                <i className="stopdot" /> Stop <span className="mono">{clock(now - ws.timer!.start)}</span>
              </>
            ) : (
              <>
                <Icon name="play" size={12} /> Start timer
              </>
            )}
          </button>
        )}
        <button className="chip" onClick={() => void toggleDone(t.id)}>
          <Icon name="check" size={13} /> {t.done ? "Reopen" : "Complete"}
        </button>
        <span className="sp" />
        <button className="chip td-del" onClick={(e) => void deleteTask(t.id, { anchor: e.currentTarget })}>
          <Icon name="trash" size={13} /> Delete
        </button>
      </footer>
    </div>
  )
}

/** The title, with `#aim` and `@day` as in quick add. Saves on Enter or blur. */
function TitleField({ task, onSave }: { task: Task; onSave: (v: string) => Promise<void> }) {
  const ref = useRef<HTMLInputElement>(null)
  const f = useTagField(ref, task.title)
  return (
    <span className={`td-title${f.open ? " open" : ""}`}>
      <input
        ref={ref}
        className="td-title-in"
        defaultValue={task.title}
        aria-label="Task title"
        {...f.inputProps}
        onBlur={() => {
          f.closeSoon()
          const v = ref.current?.value.trim()
          if (v && v !== task.title) void onSave(v)
        }}
        onKeyDown={(e) => {
          if (f.onKey(e)) return
          if (e.key === "Enter") e.currentTarget.blur()
        }}
      />
      {f.chips}
      {f.list}
    </span>
  )
}

/** Markdown notes: a preview that turns into a plain textarea when clicked. Autosaves while typing and on blur. */
function Notes({ text, onSave }: { text: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(text)
  const [editing, setEditing] = useState(false)
  const last = useRef(text)
  const pending = useRef<string | null>(null)
  const timer = useRef(0)
  const area = useRef<HTMLTextAreaElement>(null)
  const save = useRef(onSave)
  save.current = onSave

  useEffect(() => {
    setDraft((cur) => (cur === last.current ? text : cur))
    last.current = text
  }, [text])

  const flush = () => {
    window.clearTimeout(timer.current)
    const v = pending.current
    pending.current = null
    if (v === null || v === last.current) return
    last.current = v
    save.current(v)
  }
  useEffect(() => () => flush(), [])

  const edit = () => {
    setEditing(true)
    requestAnimationFrame(() => area.current?.focus())
  }
  const showPreview = !editing && draft.trim() !== ""
  const cl = checklistCount(draft)

  return (
    <section className="td-sec">
      <div className="lbl">
        Notes
        <span className="r">
          {cl.total > 0 && (
            <span className="num td-cl">
              {cl.done}/{cl.total}
            </span>
          )}
          {showPreview && (
            <button className="linkish" onClick={edit}>
              Edit
            </button>
          )}
        </span>
      </div>
      {showPreview ? (
        <div
          className="td-notes"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("a, button")) return
            if (window.getSelection()?.toString()) return
            edit()
          }}
        >
          <Markdown
            text={draft}
            onToggle={(line) => {
              const next = toggleChecklist(draft, line)
              setDraft(next)
              pending.current = next
              flush()
            }}
          />
        </div>
      ) : (
        <>
          <textarea
            ref={area}
            className="td-notes-in"
            placeholder="Notes. Markdown works: # heading, **bold**, [link](https://…), - [ ] checklist"
            value={draft}
            rows={4}
            onChange={(e) => {
              const v = e.currentTarget.value
              setDraft(v)
              pending.current = v
              window.clearTimeout(timer.current)
              timer.current = window.setTimeout(flush, 700)
            }}
            onFocus={() => setEditing(true)}
            onBlur={() => {
              flush()
              setEditing(false)
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                e.currentTarget.blur()
              }
            }}
          />
          {editing && <div className="td-hint">Saves as you type. Click outside to preview.</div>}
        </>
      )}
    </section>
  )
}

/** Logged time on this task: every block (running timer included) with its day, range and length. */
function TimeHistory({ ws, task: t, entries, today, running }: { ws: Workspace; task: Task; entries: readonly Entry[]; today: string; running: boolean }) {
  const [logging, setLogging] = useState(false)
  const [all, setAll] = useState(false)
  const mine = entries.filter((e) => e.taskId === t.id).sort((a, b) => b.start - a.start)
  const total = mine.reduce((s, e) => s + (e.end - e.start), 0)
  const clock24 = ws.settings.clock24
  const shown = all ? mine : mine.slice(0, 8)

  return (
    <section className="td-sec">
      <div className="lbl">
        Time
        {mine.length > 0 && (
          <span className="r">
            <span className="td-tot num">
              {dur(total)} · {plural(mine.length, "session")}
            </span>
          </span>
        )}
      </div>
      {mine.length > 0 ? (
        <div className="td-entries">
          {shown.map((e) => {
            const live = e.id === "__timer__"
            const day = toDay(new Date(e.start))
            return (
              <button
                key={e.id}
                className={`td-entry${live ? " live" : ""}`}
                disabled={live || e.id.startsWith("pending-")}
                title={live ? "Running now" : "Edit this block"}
                onClick={(ev) => {
                  const r = ev.currentTarget.getBoundingClientRect()
                  patchView({ cal: { mode: "edit", id: e.id, x: r.right, y: r.top, left: r.left } })
                }}
              >
                <span className="te-d">{day === today ? "Today" : shortDate(day)}</span>
                <span className="te-r num">
                  {timeOfDay(e.start, clock24)}–{live ? "now" : timeOfDay(e.end, clock24)}
                </span>
                {live && <span className="pulse" />}
                <span className="te-m num">{dur(e.end - e.start)}</span>
              </button>
            )
          })}
          {mine.length > shown.length && (
            <button className="linkish td-more" onClick={() => setAll(true)}>
              Show all {mine.length}
            </button>
          )}
        </div>
      ) : (
        <p className="td-empty">{running ? "" : "No time logged on this task yet."}</p>
      )}
      {logging ? (
        <LogForm ws={ws} task={t} today={today} onDone={() => setLogging(false)} />
      ) : (
        <button className="chip td-log" onClick={() => setLogging(true)}>
          <Icon name="plus" size={12} /> Log time
        </button>
      )}
    </section>
  )
}

const hm = (ms: number) => timeOfDay(ms, true)
function parseHm(s: string): number | null {
  const m = /^(\d{1,2})[:.]?(\d{2})$/.exec(s.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h > 24 || min > 59 || (h === 24 && min > 0) ? null : h * 60 + min
}

/** Log a block after the fact: a day (not the future), a start and an end. */
function LogForm({ ws, task: t, today, onDone }: { ws: Workspace; task: Task; today: string; onDone: () => void }) {
  const initial = () => {
    if (t.day && t.day < today) return { day: t.day, start: "09:00", end: "09:30" }
    const end = Math.floor(Date.now() / 900000) * 900000
    const start = Math.max(dayStart(today), end - 1800000)
    return { day: today, start: hm(start), end: hm(end) }
  }
  const [f, setF] = useState(initial)
  const s = parseHm(f.start)
  const e = parseHm(f.end)
  const base = dayStart(f.day || today)
  const start = s === null ? NaN : base + s * 60000
  const end = e === null ? NaN : base + e * 60000
  const clash = Number.isFinite(start) && Number.isFinite(end) ? findOverlap(ws.entries, start, end) : undefined
  const err = !f.day || f.day > today ? "Pick a day up to today" : s === null || e === null ? "Times look like 09:30" : (checkEntryRange(start, end) ?? (clash ? overlapMessage(clash) : null))
  const save = () => {
    if (err) return
    onDone()
    void logTime({ taskId: t.id, questId: t.questId, start, end })
  }
  return (
    <div
      className="td-logf"
      onKeyDown={(ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault()
          save()
        }
      }}
    >
      <div className="td-logrow">
        <input className="td-date mono" type="date" aria-label="Day" max={today} value={f.day} onChange={(ev) => setF({ ...f, day: ev.currentTarget.value })} />
        <input className="td-time mono" aria-label="Start" value={f.start} onChange={(ev) => setF({ ...f, start: ev.currentTarget.value })} />
        <span className="td-dash">–</span>
        <input className="td-time mono" aria-label="End" value={f.end} onChange={(ev) => setF({ ...f, end: ev.currentTarget.value })} />
        <span className="td-len num">{!err ? formatDuration(end - start) : ""}</span>
      </div>
      {err && <div className="td-err">{err}</div>}
      <div className="td-logb">
        <button className="chip on" disabled={!!err} onClick={save}>
          Log it
        </button>
        <button className="chip" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  )
}
