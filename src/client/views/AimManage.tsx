import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react"
import { label, toDay } from "../../shared/dates.ts"
import { DEFAULT_QUEST_ICON, QUEST_COLORS } from "../../shared/aims.ts"
import type { Entry, Quest, Workspace } from "../../shared/domain.ts"
import { send, undo } from "../api.ts"
import { Glyph } from "../components/Glyph.tsx"
import { Icon } from "../components/Icon.tsx"
import { AIM_ICONS, aimTotal, cleanIcon, completionLine, dropIndex, placeId, shiftId } from "../lib/aims.ts"
import { createStore, useStore } from "../lib/createStore.ts"
import { dur, plural } from "../lib/format.ts"
import { setAimFilter, setOverlay, view } from "../state.ts"
import { toast } from "../ui.ts"
import { AIM, cap, NO_AIM } from "../words.ts"
import "../aims.css"

/**
 * Managing aims in the aims view: reorder (drag the grip, or Alt+↑/↓ on a focused aim),
 * edit title, colour and icon, complete with a short line of totals, reopen from the
 * Completed archive, and delete with a choice of where its tasks and time go.
 */

interface AimUi {
  /** Completed archive expanded. */
  archive: boolean
  /** Aim whose editor is open. */
  editId: string | null
  /** Aim waiting in the delete dialog. */
  deleteId: string | null
  /** The line shown after completing an aim. */
  done: { id: string; line: string } | null
  /** Aim to flash after the command bar revealed it. */
  flashId: string | null
}

export const aimUi = createStore<AimUi>({ archive: false, editId: null, deleteId: null, done: null, flashId: null })
const patch = (p: Partial<AimUi>) => aimUi.set((s) => ({ ...s, ...p }))
export const useAimUi = <T,>(f: (s: AimUi) => T) => useStore(aimUi, f)

const aimEl = (id: string) => document.querySelector<HTMLElement>(`.aimsv [data-aim="${CSS.escape(id)}"]`)

/** Open the aims view on one aim (null = Other): expand it, scroll to it and flash it briefly. */
export function revealAim(id: string | null, quest?: Quest) {
  const key = id ?? ""
  setOverlay("aims")
  view.set((s) => (s.openAims.includes(key) ? s : { ...s, openAims: [...s.openAims, key] }))
  if (quest?.status === "completed") patch({ archive: true })
  patch({ flashId: key })
  window.setTimeout(() => {
    const el = aimEl(key)
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    el?.querySelector<HTMLElement>(".aim-head, button")?.focus({ preventScroll: true })
  }, 280)
  window.setTimeout(() => aimUi.get().flashId === key && patch({ flashId: null }), 1900)
}

/** Focus the new-aim field in the aims view (opening it first). */
export function focusNewAim() {
  setOverlay("aims")
  window.setTimeout(() => document.querySelector<HTMLInputElement>(".aimsv .newaim input")?.focus(), 60)
}

const undoAction = { label: "Undo", run: () => void undo() }

export async function completeAim(q: Quest, entries: readonly Entry[]) {
  const r = await send({ _tag: "UpdateQuest", id: q.id, status: "completed" })
  if (!r.ok) return
  if (view.get().aimFilter === q.id) setAimFilter(null)
  patch({ done: { id: q.id, line: completionLine(q.title, aimTotal(entries, q.id)) }, editId: null })
}

export async function reopenAim(q: Quest) {
  const r = await send({ _tag: "UpdateQuest", id: q.id, status: "active" })
  if (!r.ok) return
  const s = aimUi.get()
  if (s.done?.id === q.id) patch({ done: null })
}

// ---- Reordering -------------------------------------------------------------

interface DragState {
  id: string
  dy: number
  from: number
  to: number
  /** Height of the dragged row plus the gap, so the others slide by exactly one slot. */
  slot: number
}

/**
 * Drag-to-reorder with pointer events, so mouse and touch behave the same. Returns the
 * transform for each row while a drag is on, the grip's pointer handler and a keyboard handler.
 */
export function useAimReorder(ids: readonly string[]) {
  const [st, setSt] = useState<DragState | null>(null)
  const live = useRef<DragState | null>(null)

  const onGripDown = (id: string) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    const from = ids.indexOf(id)
    const rows = ids.map((x) => aimEl(x))
    if (from < 0 || rows.some((r) => !r)) return
    e.preventDefault()
    const rects = rows.map((r) => r!.getBoundingClientRect())
    const own = rects[from]!
    const next = rects[from + 1] ?? rects[from - 1]
    const gap = next ? Math.max(0, next.top > own.top ? next.top - own.bottom : own.top - next.bottom) : 2
    const mids = rects.filter((_, i) => i !== from).map((r) => r.top + r.height / 2)
    const startY = e.clientY
    const grip = e.currentTarget
    try {
      grip.setPointerCapture(e.pointerId)
    } catch {}
    const init: DragState = { id, dy: 0, from, to: from, slot: own.height + gap }
    live.current = init
    setSt(init)
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - startY
      const to = dropIndex(mids, own.top + own.height / 2 + dy)
      live.current = { ...init, dy, to }
      setSt(live.current)
    }
    const up = (ev: PointerEvent) => {
      grip.removeEventListener("pointermove", move)
      grip.removeEventListener("pointerup", up)
      grip.removeEventListener("pointercancel", up)
      const s = live.current
      live.current = null
      setSt(null)
      if (!s || ev.type === "pointercancel") return
      const order = placeId(ids, s.id, s.to)
      if (order) void send({ _tag: "ReorderQuests", ids: order })
    }
    grip.addEventListener("pointermove", move)
    grip.addEventListener("pointerup", up)
    grip.addEventListener("pointercancel", up)
  }

  /** Alt+↑/↓ on a focused aim moves it one place. */
  const onKey = (id: string) => (e: ReactKeyboardEvent<HTMLElement>) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return
    e.preventDefault()
    const order = shiftId(ids, id, e.key === "ArrowUp" ? -1 : 1)
    if (!order) return
    void send({ _tag: "ReorderQuests", ids: order })
    requestAnimationFrame(() => aimEl(id)?.querySelector<HTMLElement>(".aim-head")?.focus())
  }

  const style = (id: string): CSSProperties | undefined => {
    if (!st) return undefined
    const k = ids.indexOf(id)
    if (id === st.id) return { transform: `translateY(${st.dy}px)` }
    const other = k < st.from ? k : k - 1
    const final = other < st.to ? other : other + 1
    const shift = (final - k) * st.slot
    return shift ? { transform: `translateY(${shift}px)` } : undefined
  }

  return { dragging: st?.id ?? null, style, onGripDown, onKey }
}

export function Grip({ quest, onPointerDown }: { quest: Quest; onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void }) {
  return (
    <span className="aim-grip" onPointerDown={onPointerDown} data-tip="Drag to reorder (or Alt+↑/↓)" aria-hidden="true" data-aim-grip={quest.id}>
      <Icon name="grip" size={14} />
    </span>
  )
}

// ---- Editing ----------------------------------------------------------------

export function AimTools({ quest, entries }: { quest: Quest; entries: readonly Entry[] }) {
  const editing = useAimUi((s) => s.editId === quest.id)
  return (
    <div className="aim-tools">
      <button className="linkish" onClick={() => patch({ editId: editing ? null : quest.id })} aria-expanded={editing}>
        {editing ? "Done editing" : "Edit"}
      </button>
      <button className="linkish" onClick={() => void completeAim(quest, entries)}>
        Complete {AIM.one}
      </button>
      <button className="linkish danger" onClick={() => patch({ deleteId: quest.id })}>
        Delete…
      </button>
    </div>
  )
}

export function AimEditor({ quest }: { quest: Quest }) {
  const open = useAimUi((s) => s.editId === quest.id)
  const [title, setTitle] = useState(quest.title)
  const [custom, setCustom] = useState("")
  const cancel = useRef(false)
  useEffect(() => setTitle(quest.title), [quest.title, open])
  if (!open) return null
  const saveTitle = () => {
    if (cancel.current) {
      cancel.current = false
      return setTitle(quest.title)
    }
    const t = title.trim()
    if (!t) return setTitle(quest.title)
    if (t !== quest.title) void send({ _tag: "UpdateQuest", id: quest.id, title: t })
  }
  const setIcon = (icon: string) => icon !== quest.icon && void send({ _tag: "UpdateQuest", id: quest.id, icon })
  const preset = (AIM_ICONS as readonly string[]).includes(quest.icon)
  return (
    <div className="aim-edit">
      <label className="ae-row">
        <span className="ae-l">Title</span>
        <input
          className="ae-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur()
            if (e.key === "Escape") {
              cancel.current = true
              setTitle(quest.title)
            }
          }}
          aria-label={`${cap(AIM.one)} title`}
          autoComplete="off"
        />
      </label>
      <div className="ae-row">
        <span className="ae-l">Colour</span>
        <span className="ae-swatches" role="radiogroup" aria-label="Colour">
          {QUEST_COLORS.map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={quest.color.toLowerCase() === c}
              aria-label={c}
              className="ae-sw"
              style={{ "--c": c } as CSSProperties}
              onClick={() => c !== quest.color && void send({ _tag: "UpdateQuest", id: quest.id, color: c })}
            />
          ))}
        </span>
      </div>
      <div className="ae-row">
        <span className="ae-l">Icon</span>
        <span className="ae-icons" role="radiogroup" aria-label="Icon">
          {AIM_ICONS.map((ic) => (
            <button
              key={ic}
              role="radio"
              aria-checked={quest.icon === ic}
              className="ae-ic"
              aria-label={ic === DEFAULT_QUEST_ICON ? "Dot glyph" : ic}
              data-tip={ic === DEFAULT_QUEST_ICON ? "Dot glyph" : ic}
              style={{ "--c": quest.color } as CSSProperties}
              onClick={() => setIcon(ic)}
            >
              {ic === DEFAULT_QUEST_ICON ? <Glyph quest={{ ...quest, icon: DEFAULT_QUEST_ICON }} size={13} /> : ic}
            </button>
          ))}
          <input
            className={`ae-custom${!preset ? " on" : ""}`}
            value={custom || (!preset ? quest.icon : "")}
            placeholder="+"
            aria-label="Custom icon: one emoji or symbol"
            data-tip="Type or paste one emoji or symbol"
            onChange={(e) => setCustom(e.target.value)}
            onBlur={() => {
              const ic = cleanIcon(custom)
              if (ic) setIcon(ic)
              else if (custom.trim()) toast("Use a single emoji or symbol for the icon.", { tone: "error" })
              setCustom("")
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </span>
      </div>
    </div>
  )
}

// ---- Completion line and archive -------------------------------------------

export function CompletionNote({ ws }: { ws: Workspace }) {
  const done = useAimUi((s) => s.done)
  const show = useStore(view, (s) => s.overlay === "aims")
  useEffect(() => {
    if (!done) return
    const id = window.setTimeout(() => aimUi.get().done === done && patch({ done: null }), 12000)
    return () => window.clearTimeout(id)
  }, [done])
  useEffect(() => {
    if (!show && done) patch({ done: null })
  }, [show])
  const q = done ? ws.quests.find((x) => x.id === done.id) : undefined
  if (!done || !q || q.status !== "completed") return null
  return (
    <div className="aim-done" role="status" style={{ "--c": q.color } as CSSProperties}>
      <span className="ad-mark" aria-hidden="true">
        <Icon name="check" size={13} />
      </span>
      <span className="ad-line">{done.line}</span>
      <button className="linkish" onClick={() => void reopenAim(q)}>
        Reopen
      </button>
    </div>
  )
}

export function CompletedAims({ ws, entries }: { ws: Workspace; entries: readonly Entry[] }) {
  const open = useAimUi((s) => s.archive)
  const flashId = useAimUi((s) => s.flashId)
  const done = useMemo(
    () => ws.quests.filter((q) => q.status === "completed").sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)),
    [ws.quests],
  )
  const totals = useMemo(() => new Map(done.map((q) => [q.id, aimTotal(entries, q.id).ms])), [done, entries])
  if (!done.length) return null
  return (
    <div className={`aim-archive${open ? " open" : ""}`}>
      <button className="arch-head" onClick={() => patch({ archive: !open })} aria-expanded={open}>
        <svg className="car" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M3.5 2 6.8 5 3.5 8" />
        </svg>
        <span>Completed</span>
        <span className="num">{done.length}</span>
      </button>
      {open && (
        <div className="arch-list">
          {done.map((q) => (
            <div key={q.id} className={`arch-row${flashId === q.id ? " flash" : ""}`} data-aim={q.id}>
              <Glyph quest={q} size={13} />
              <span className="nm">{q.title}</span>
              <span className="meta num">
                {dur(totals.get(q.id) ?? 0)}
                {q.completedAt ? ` · ${label.dayMonth(toDay(new Date(q.completedAt)))}` : ""}
              </span>
              <button className="linkish" onClick={() => void reopenAim(q)}>
                Reopen
              </button>
              <button className="ibtn" aria-label={`Delete ${q.title}`} data-tip="Delete…" onClick={() => patch({ deleteId: q.id })}>
                <Icon name="trash" size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---- Delete dialog ----------------------------------------------------------

export function DeleteAimDialog({ ws, entries }: { ws: Workspace; entries: readonly Entry[] }) {
  const id = useAimUi((s) => s.deleteId)
  const q = id ? ws.quests.find((x) => x.id === id) : undefined
  const [to, setTo] = useState("")
  const ref = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    setTo("")
    if (id) requestAnimationFrame(() => ref.current?.focus())
  }, [id])
  useEffect(() => {
    if (!id) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.stopPropagation()
      e.preventDefault()
      patch({ deleteId: null })
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [id])
  if (!q) return null

  const tasks = ws.tasks.filter((t) => t.questId === q.id)
  const open = tasks.filter((t) => !t.done).length
  const repeating = ws.series.filter((s) => s.questId === q.id).length
  const ms = aimTotal(entries, q.id).ms
  const others = ws.quests.filter((x) => x.id !== q.id).sort((a, b) => a.order - b.order)
  const active = others.filter((x) => x.status === "active")
  const completed = others.filter((x) => x.status === "completed")
  const nothing = !tasks.length && !repeating && !ms
  const parts = [tasks.length ? `${plural(tasks.length, "task")}${open && open !== tasks.length ? ` (${open} open)` : ""}` : "", repeating ? `${plural(repeating, "repeating task")}` : "", ms ? `${dur(ms)} of logged time` : ""].filter(Boolean)

  const close = () => patch({ deleteId: null })
  const confirm = async () => {
    const moveTo = to || null
    const target = moveTo ? (ws.quests.find((x) => x.id === moveTo)?.title ?? "?") : NO_AIM
    close()
    const r = await send({ _tag: "DeleteQuest", id: q.id, moveTo })
    if (!r.ok) return
    const v = view.get()
    if (v.aimFilter === q.id) setAimFilter(null)
    if (aimUi.get().editId === q.id || aimUi.get().done?.id === q.id) patch({ editId: null, done: null })
    toast(nothing ? `Deleted “${q.title}”` : `Deleted “${q.title}”. Its tasks and time are now under ${target}.`, { action: undoAction })
  }

  return (
    <div className="sheetwrap show aimdel-wrap" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet aimdel" role="dialog" aria-modal="true" aria-label={`Delete ${q.title}`}>
        <h2>
          Delete “{q.title}”?
        </h2>
        <p>{nothing ? "Nothing is logged or planned on it." : `It has ${listParts(parts)}.`}</p>
        {!nothing && (
          <label className="ad-move">
            <span>Move its tasks and logged time to</span>
            <select ref={ref} className="set-select" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">{NO_AIM} (no {AIM.one})</option>
              {active.length > 0 && (
                <optgroup label={cap(AIM.many)}>
                  {active.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {completed.length > 0 && (
                <optgroup label="Completed">
                  {completed.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
        <div className="ad-foot">
          <span className="ad-note">{nothing ? "You can undo this." : "No time is lost. You can undo this."}</span>
          <button className="chip" onClick={close}>
            Cancel
          </button>
          <button className="chip on danger" onClick={() => void confirm()}>
            Delete {AIM.one}
          </button>
        </div>
      </div>
    </div>
  )
}

const listParts = (p: string[]) => (p.length <= 1 ? p.join("") : `${p.slice(0, -1).join(", ")} and ${p[p.length - 1]}`)
