import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { dayStart, formatDuration, timeOfDay, toDay } from "../../shared/dates.ts"
import type { Task, Workspace } from "../../shared/domain.ts"
import { findOverlap, overlapMessage } from "../../shared/entries.ts"
import { checkEntryRange, deleteEntry, logTime, updateEntry } from "../lib/actions.ts"
import { activeQuests } from "../lib/derive.ts"
import { patchView, useView } from "../state.ts"
import { AIM, cap } from "../words.ts"
import { Glyph } from "./Glyph.tsx"

/** Log a new block or edit one: task (search, or a free title), aim, start and end. */
export function EntryPopover({ ws }: { ws: Workspace }) {
  const pop = useView((s) => s.cal)
  if (!pop) return null
  const key = pop.mode === "edit" ? pop.id : `${pop.start}-${pop.end}`
  return <Form key={key} ws={ws} />
}

const hm = (ms: number) => timeOfDay(ms, true)
function parseHm(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h > 23 || min > 59 ? null : h * 60 + min
}

function Form({ ws }: { ws: Workspace }) {
  const pop = useView((s) => s.cal)!
  const entry = pop.mode === "edit" ? ws.entries.find((e) => e.id === pop.id) : undefined
  const start0 = pop.mode === "new" ? pop.start : (entry?.start ?? 0)
  const end0 = pop.mode === "new" ? pop.end : (entry?.end ?? 0)
  const day = toDay(new Date(start0))
  const base = dayStart(day)
  const task0 = entry?.taskId ? ws.tasks.find((t) => t.id === entry.taskId) : undefined

  const [query, setQuery] = useState(task0?.title ?? entry?.title ?? "")
  const [taskId, setTaskId] = useState<string | null>(task0?.id ?? null)
  const [questId, setQuestId] = useState<string | null>(entry ? entry.questId : null)
  const [startStr, setStartStr] = useState(hm(start0))
  const [endStr, setEndStr] = useState(hm(end0))
  const [listOpen, setListOpen] = useState(pop.mode === "new")
  const [hi, setHi] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    let left = pop.x + 8
    if (left + r.width > vw - 8) left = pop.left - r.width - 8
    if (left < 8) left = Math.max(8, Math.min(vw - r.width - 8, pop.x - r.width))
    const top = Math.max(8, Math.min(vh - r.height - 8, pop.y - 10))
    setPos({ left, top })
  }, [pop])
  // Focus once it is visible (a hidden input can't take focus).
  useLayoutEffect(() => {
    if (pos && pop.mode === "new") inputRef.current?.focus()
  }, [!!pos])

  const quests = activeQuests(ws)
  const q = query.trim().toLowerCase()
  const matches = useMemo(() => {
    if (taskId && ws.tasks.find((t) => t.id === taskId)?.title === query) return [] as Task[]
    const score = (t: Task) => (t.day === day ? 0 : !t.done ? 1 : 2)
    return ws.tasks
      .filter((t) => !t.seriesId || t.day === day)
      .filter((t) => (q ? t.title.toLowerCase().includes(q) : t.day === day || (!t.done && t.day !== null)))
      .sort((a, b) => score(a) - score(b) || (b.doneAt ?? b.createdAt) - (a.doneAt ?? a.createdAt))
      .slice(0, 6)
  }, [ws.tasks, q, taskId, query, day])
  const options: ({ kind: "task"; task: Task } | { kind: "free" })[] = [
    ...matches.map((task) => ({ kind: "task" as const, task })),
    ...(q && !matches.some((t) => t.title.toLowerCase() === q) && !taskId ? [{ kind: "free" as const }] : []),
  ]

  const sMin = parseHm(startStr)
  const eMinRaw = parseHm(endStr)
  const eMin = eMinRaw === 0 && sMin !== null && sMin > 0 ? 1440 : eMinRaw
  // The fields only show minutes: an untouched field keeps the block's exact time, so seconds
  // don't vanish and nudge it into a neighbour that ends or starts mid-minute.
  const start = startStr === hm(start0) ? start0 : sMin === null ? NaN : base + sMin * 60000
  const end = endStr === hm(end0) ? end0 : eMin === null ? NaN : base + eMin * 60000
  const clash = Number.isFinite(start) && Number.isFinite(end) ? findOverlap(ws.entries, start, end, entry?.id) : undefined
  const rangeErr =
    sMin === null || eMin === null ? "Times look like 09:30" : (checkEntryRange(start, end) ?? (clash ? overlapMessage(clash) : null))
  const err = rangeErr ?? (!taskId && !q ? "Pick a task or type a title" : null)

  const close = () => patchView({ cal: null })
  const pick = (t: Task) => {
    setTaskId(t.id)
    setQuery(t.title)
    setQuestId(t.questId)
    setListOpen(false)
  }

  function save() {
    if (err) return
    close()
    const title = taskId ? undefined : query.trim()
    if (pop.mode === "new") return void logTime({ taskId, questId, title, start, end })
    if (!entry) return
    const patch: Parameters<typeof updateEntry>[1] = {}
    if (taskId !== entry.taskId) patch.taskId = taskId
    if (questId !== entry.questId || taskId !== entry.taskId) patch.questId = questId
    if (!taskId && title !== entry.title) patch.title = title
    if (start !== entry.start) patch.start = start
    if (end !== entry.end) patch.end = end
    if (Object.keys(patch).length) void updateEntry(entry.id, patch)
  }

  if (pop.mode === "edit" && !entry) return null
  return (
    <>
      <div className="popscrim" onPointerDown={close} />
      <div
        className="pop epop"
        ref={ref}
        role="dialog"
        aria-label={pop.mode === "new" ? "Log time" : "Edit logged time"}
        style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden", left: 0, top: 0 }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !(listOpen && options.length && e.currentTarget.ownerDocument.activeElement === inputRef.current)) {
            e.preventDefault()
            save()
          }
        }}
      >
        <div className="ph">
          {pop.mode === "new" ? "Log time" : "Edit block"}
          <span className="mono r">{Number.isFinite(end - start) && end > start ? formatDuration(end - start) : ""}</span>
        </div>
        <div className="ef">
          <input
            ref={inputRef}
            className="etask"
            placeholder="Task, or a title for this block"
            value={query}
            onChange={(e) => {
              setQuery(e.currentTarget.value)
              setTaskId(null)
              setListOpen(true)
              setHi(0)
            }}
            onFocus={() => setListOpen(true)}
            onKeyDown={(e) => {
              if (!listOpen || !options.length) return
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault()
                setHi((h) => (h + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length)
              } else if (e.key === "Enter") {
                e.preventDefault()
                const o = options[Math.min(hi, options.length - 1)]
                if (o.kind === "task") pick(o.task)
                else setListOpen(false)
              }
            }}
          />
          {listOpen && options.length > 0 && (
            <div className="esug" role="listbox">
              {options.map((o, i) =>
                o.kind === "task" ? (
                  <button
                    key={o.task.id}
                    role="option"
                    aria-selected={i === hi}
                    className={i === hi ? "hi" : ""}
                    onMouseEnter={() => setHi(i)}
                    onClick={() => pick(o.task)}
                  >
                    <Glyph quest={ws.quests.find((x) => x.id === o.task.questId)} size={10} />
                    <span className="t">{o.task.title}</span>
                    <span className="r">{o.task.done ? "done" : o.task.day === day ? "this day" : ""}</span>
                  </button>
                ) : (
                  <button key="free" role="option" aria-selected={i === hi} className={i === hi ? "hi" : ""} onMouseEnter={() => setHi(i)} onClick={() => setListOpen(false)}>
                    <span className="t">Log “{query.trim()}” as its own block</span>
                  </button>
                ),
              )}
            </div>
          )}
        </div>
        <div className="eaims" role="radiogroup" aria-label={cap(AIM.one)}>
          {quests.map((x) => (
            <button key={x.id} role="radio" aria-checked={questId === x.id} className={`chip${questId === x.id ? " on" : ""}`} onClick={() => setQuestId(x.id)}>
              <Glyph quest={x} size={10} />
              {x.title.length > 18 ? `${x.title.slice(0, 17)}…` : x.title}
            </button>
          ))}
          <button role="radio" aria-checked={questId === null} className={`chip${questId === null ? " on" : ""}`} onClick={() => setQuestId(null)}>
            No {AIM.one}
          </button>
        </div>
        <div className="etimes">
          <label>
            From
            <input type="time" step={900} value={startStr} onChange={(e) => setStartStr(e.currentTarget.value)} />
          </label>
          <label>
            to
            <input type="time" step={900} value={endStr} onChange={(e) => setEndStr(e.currentTarget.value)} />
          </label>
        </div>
        {err && (query || pop.mode === "edit" || rangeErr) && <div className="eerr">{err}</div>}
        <div className="ebtns">
          {pop.mode === "edit" && entry && (
            <button
              className="chip danger"
              onClick={() => {
                close()
                void deleteEntry(entry.id)
              }}
            >
              Delete
            </button>
          )}
          <span className="sp" />
          <button className="chip" onClick={close}>
            Cancel
          </button>
          <button className="chip on" disabled={!!err} onClick={save}>
            {pop.mode === "new" ? "Log" : "Save"} <kbd>↵</kbd>
          </button>
        </div>
      </div>
    </>
  )
}
