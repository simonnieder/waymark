import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react"
import { addDays, dayStart, formatDuration, relativeDay, startOfWeek, timeOfDay, toDay } from "../../shared/dates.ts"
import type { Entry, Task, Workspace } from "../../shared/domain.ts"
import { findOverlap, overlapMessage } from "../../shared/entries.ts"
import { send } from "../api.ts"
import { Glyph } from "../components/Glyph.tsx"
import { Icon } from "../components/Icon.tsx"
import { Markdown } from "../components/Markdown.tsx"
import { useTagField } from "../components/QuickAdd.tsx"
import { RepeatEditor } from "../components/RepeatEditor.tsx"
import { TimerStart } from "../components/TimerStart.tsx"
import { checkEntryRange, deleteTask, logTime, toggleDone, toggleTimer } from "../lib/actions.ts"
import { closeDetail, dropDetail, setLeaveGuard, useDetailId } from "../lib/detail.ts"
import { activeQuests, type QuestMap } from "../lib/derive.ts"
import { clock, dur, plural, shortDate } from "../lib/format.ts"
import { checklistCount, toggleChecklist } from "../lib/markdown.ts"
import { draftCommands, isDirty, liveFields, merged, needsScope, type Scope, type TaskEdits, withTitleInput } from "../lib/taskDraft.ts"
import { previewRule } from "../lib/repeat.ts"
import { estimateLabel, parseEstimate } from "../../shared/quickAdd.ts"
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

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)

/**
 * The task detail panel: a side pane on wide screens, a full-screen sheet on a phone.
 * Title, aim, day, notes and repeat are a draft: nothing is sent until Save (⌘/Ctrl+Enter),
 * and Discard drops it. Timer, Complete, Delete and Log time act at once. Esc closes; with
 * unsaved changes it asks first, and a second Esc discards.
 */
export function TaskDetail(props: Props) {
  const id = useDetailId()
  const task = id ? props.ws.tasks.find((t) => t.id === id) : undefined

  // A deleted task (or one undone out of existence) closes the panel.
  useEffect(() => {
    if (id && !task) dropDetail()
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
      closeDetail({ esc: true })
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

function Panel({ ws, task: t, quests, entries, now, today }: Props & { task: Task }) {
  const q = quests.get(t.questId ?? "")
  const recurring = !!t.seriesId
  const running = ws.timer?.taskId === t.id
  const series = t.seriesId ? ws.series.find((s) => s.id === t.seriesId) : undefined
  const rule = series?.rule
  const live = liveFields(t, rule)

  // The draft: only the fields the user changed, laid over the live task.
  const [edits, setEdits] = useState<TaskEdits>({})
  const d = merged(live, edits)
  const dirty = isDirty(live, edits)
  // Bumped to reset the uncontrolled title input (after a discard, a save or reading its tags).
  const [epoch, setEpoch] = useState(0)
  /** Waiting on "only this one / all repeats" before saving. */
  const [asking, setAsking] = useState(false)
  /** A close or switch held back by unsaved changes; runs after Discard. */
  const [leaving, setLeaving] = useState<null | { proceed: () => void }>(null)
  const [saving, setSaving] = useState(false)
  const edit = (p: TaskEdits) => {
    setEdits((e) => ({ ...e, ...p }))
    setLeaving(null)
  }

  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])

  const activeAims = activeQuests(ws)
  /** The edits with the title's `#aim` / `@day` tags read into the aim and day. */
  const resolved = (e: TaskEdits) => (e.title !== undefined ? withTitleInput(e, e.title, live, activeAims, today) : e)

  function discard(then?: () => void) {
    setEdits({})
    setAsking(false)
    setLeaving(null)
    setEpoch((n) => n + 1)
    then?.()
  }

  async function save(scope?: Scope) {
    if (saving) return
    const e = resolved(edits)
    if (!isDirty(live, e)) return discard()
    if (!scope && needsScope(t, live, e)) {
      setEdits(e)
      setEpoch((n) => n + 1)
      setAsking(true)
      return
    }
    setAsking(false)
    setLeaving(null)
    setSaving(true)
    let ok = true
    for (const cmd of draftCommands(t, live, e, scope)) {
      if (!(await send(cmd)).ok) {
        ok = false
        break
      }
    }
    setSaving(false)
    // On a failure keep the edits: the ones that went through now match the task and drop out.
    setEdits(ok ? {} : e)
    setEpoch((n) => n + 1)
  }

  // Closing or switching tasks with unsaved changes asks first; a second Esc discards.
  const state = useRef({ dirty, leaving })
  state.current = { dirty, leaving }
  useEffect(
    () =>
      setLeaveGuard((proceed, { esc }) => {
        if (!state.current.dirty) return true
        if (esc && state.current.leaving) {
          discard()
          return true
        }
        setAsking(false)
        setLeaving({ proceed })
        return false
      }),
    [],
  )

  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) {
      e.preventDefault()
      void save()
    }
  }

  const nextWeek = addDays(startOfWeek(today), 7)
  const dayChips: Array<[string, string | null]> = [
    ["Today", today],
    ["Tomorrow", addDays(today, 1)],
    ["Next week", nextWeek],
    ["Later", null],
  ]
  const where = t.day === null ? `Later, on ${q ? `${q.title}'s` : `the ${NO_AIM}`} list` : t.day === today ? "Today" : `${relativeDay(t.day, today)} · ${shortDate(t.day)}`
  const dq = quests.get(d.questId ?? "")

  return (
    <div className={`td-in${dirty ? " dirty" : ""}`} ref={ref} tabIndex={-1} onKeyDown={onKey} style={dq ? ({ "--c": dq.color } as CSSProperties) : undefined}>
      <header className="td-head">
        <span className="td-where">
          {where}
          {recurring && (
            <span className="td-rep" data-tip="Repeats">
              <Icon name="recurring" size={13} />
            </span>
          )}
        </span>
        {dirty && !asking && !leaving && (
          <button className="td-savebtn" disabled={saving} data-tip={`Save (${mac ? "⌘" : "Ctrl"}+Enter)`} onClick={() => void save()}>
            Save
          </button>
        )}
        <button
          className="td-x"
          aria-label={dirty ? "Discard changes and close" : "Close"}
          data-tip={dirty ? "Discard and close" : "Close (Esc)"}
          onClick={() => (dirty ? discard(dropDetail) : closeDetail())}
        >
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
          <TitleField
            key={`${epoch}|${t.title}`}
            value={d.title}
            onInput={(title) => edit({ title })}
            onCommit={(raw) => {
              setEdits((e) => withTitleInput({ ...e, title: raw }, raw, live, activeAims, today))
              setEpoch((n) => n + 1)
            }}
          />
        </div>

        <div className="td-rows">
          <div className="td-row">
            <span className="td-k">{cap(AIM.one)}</span>
            <span className="td-v td-chips" role="radiogroup" aria-label={cap(AIM.one)}>
              {[...activeAims, null].map((a) => {
                const on = (a?.id ?? null) === d.questId
                return (
                  <button key={a?.id ?? "none"} role="radio" aria-checked={on} className={`fchip${on ? " on" : ""}`} onClick={() => edit({ questId: a?.id ?? null })}>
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
              {dayChips.map(([l, day]) => (
                <button key={l} className={`fchip${d.day === day ? " on" : ""}`} aria-pressed={d.day === day} onClick={() => edit({ day })}>
                  {l}
                </button>
              ))}
              <input
                className="td-date mono"
                type="date"
                aria-label="Pick a day"
                min={today}
                value={d.day ?? ""}
                onChange={(e) => {
                  const day = e.currentTarget.value
                  if (day && day >= today) edit({ day })
                }}
              />
            </span>
          </div>
          <EstimateRow value={d.estimate} onChange={(estimate) => edit({ estimate })} />
          <RepeatEditor
            value={d.repeat}
            day={d.day ?? today}
            preview={d.repeat ? previewRule({ draft: d.repeat, series, taskDay: d.day, movedFrom: series ? t.day : null, today }) : null}
            today={today}
            onChange={(repeat) => edit({ repeat })}
          />
        </div>

        <Notes text={d.notes} onChange={(notes) => edit({ notes })} />

        <TimeHistory ws={ws} task={t} entries={entries} today={today} running={running} />
      </div>

      {(asking || leaving) && (
        <div className={`td-save${leaving ? " leaving" : ""}`} role="group" aria-label={leaving ? "Discard changes?" : "Unsaved changes"}>
          {asking ? (
            <>
              <span className="td-save-m">This task repeats. Save the change for</span>
              <span className="sp" />
              <button className="chip" onClick={() => void save("this")}>
                Only this one
              </button>
              <button className="chip td-primary" onClick={() => void save("all")}>
                All repeats
              </button>
            </>
          ) : leaving ? (
            <>
              <span className="td-save-m">
                Discard changes? <span className="td-save-k">Esc again to discard</span>
              </span>
              <span className="sp" />
              <button className="chip" onClick={() => setLeaving(null)}>
                Keep editing
              </button>
              <button className="chip td-primary td-discard" onClick={() => discard(leaving.proceed)}>
                Discard
              </button>
            </>
          ) : null}
        </div>
      )}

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
        {running && !t.done && (
          <span className="td-since">
            since <TimerStart start={ws.timer!.start} clock24={ws.settings.clock24} />
          </span>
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

/** The title, with `#aim` and `@day` as in quick add; they are read into the draft on Enter or blur. */
const ESTIMATE_CHIPS = [15, 30, 45, 60, 120]

/** How long the task should take: quick sizes, any other time typed in (`50`, `1h30`), or none. */
function EstimateRow({ value, onChange }: { value: number | null; onChange: (min: number | null) => void }) {
  const other = value !== null && !ESTIMATE_CHIPS.includes(value) ? estimateLabel(value) : ""
  const commit = (el: HTMLInputElement) => {
    const raw = el.value.trim()
    if (!raw) return void (other && onChange(null))
    const min = parseEstimate(raw.replace(/^~/, "").replace(/\s+/g, ""))
    if (min === undefined) {
      el.value = other
      toast("Use minutes or hours, like 50, 1h30 or 1.5h (up to 24h).", { tone: "error" })
    } else if (min !== value) onChange(min)
  }
  return (
    <div className="td-row">
      <span className="td-k">Estimate</span>
      <span className="td-v td-chips" role="group" aria-label="Estimate">
        {ESTIMATE_CHIPS.map((m) => (
          <button key={m} className={`fchip mono td-est${value === m ? " on" : ""}`} aria-pressed={value === m} onClick={() => onChange(value === m ? null : m)}>
            {estimateLabel(m)}
          </button>
        ))}
        <input
          key={other}
          className="td-num td-est-in mono"
          aria-label="Other estimate"
          placeholder="other"
          defaultValue={other}
          onBlur={(e) => commit(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
              e.preventDefault()
              commit(e.currentTarget)
            }
          }}
        />
        {value !== null && (
          <button className="fchip td-est-clear" onClick={() => onChange(null)}>
            Clear
          </button>
        )}
      </span>
    </div>
  )
}

function TitleField({ value, onInput, onCommit }: { value: string; onInput: (v: string) => void; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const f = useTagField(ref, value)
  // Only tags (or an emptied title, which falls back to the saved one) need reading in.
  const commit = () => {
    const v = ref.current?.value.trim() ?? ""
    if (!v || /(^|\s)[#@][^\s#@]+$/.test(v)) onCommit(v)
  }
  return (
    <span className={`td-title${f.open ? " open" : ""}`}>
      <input
        ref={ref}
        className="td-title-in"
        defaultValue={value}
        aria-label="Task title"
        {...f.inputProps}
        onChange={(e) => {
          f.inputProps.onChange(e)
          onInput(e.currentTarget.value)
        }}
        onBlur={() => {
          f.closeSoon()
          commit()
        }}
        onKeyDown={(e) => {
          if (f.onKey(e)) return
          if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) e.currentTarget.blur()
        }}
      />
      {f.chips}
      {f.list}
    </span>
  )
}

/**
 * Markdown notes: a preview that turns into a plain textarea when clicked. Part of the draft,
 * checklist ticks in the preview included, so one Save or Discard covers everything here.
 */
function Notes({ text, onChange }: { text: string; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)

  const edit = () => {
    setEditing(true)
    requestAnimationFrame(() => area.current?.focus())
  }
  const showPreview = !editing && text.trim() !== ""
  const cl = checklistCount(text)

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
          <Markdown text={text} onToggle={(line) => onChange(toggleChecklist(text, line))} />
        </div>
      ) : (
        <>
          <textarea
            ref={area}
            className="td-notes-in"
            placeholder="Notes. Markdown works: # heading, **bold**, [link](https://…), - [ ] checklist"
            value={text}
            rows={4}
            onChange={(e) => onChange(e.currentTarget.value)}
            onFocus={() => setEditing(true)}
            onBlur={() => setEditing(false)}
          />
          {editing && <div className="td-hint">Click outside to preview.</div>}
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
            if (live)
              return (
                <div key={e.id} className="td-entry live">
                  <span className="te-d">{day === today ? "Today" : shortDate(day)}</span>
                  <span className="te-r num">
                    <TimerStart start={e.start} clock24={clock24} />–now
                  </span>
                  <span className="pulse" />
                  <span className="te-m num">{dur(e.end - e.start)}</span>
                </div>
              )
            return (
              <button
                key={e.id}
                className={`td-entry${live ? " live" : ""}`}
                disabled={live || e.id.startsWith("pending-")}
                data-tip={live ? "Running now" : "Edit this block"}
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
