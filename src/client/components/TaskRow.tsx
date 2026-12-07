import { type CSSProperties, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from "react"
import { dur } from "../lib/format.ts"
import { estimateLabel } from "../../shared/quickAdd.ts"
import type { Quest, Task } from "../../shared/domain.ts"
import { isPendingId } from "../api.ts"
import { deleteTask, editTask, setTaskAim, toggleDone, toggleTimer } from "../lib/actions.ts"
import { SWIPE_W, swipeIntent, swipeOffset, swipeSettles } from "../lib/swipe.ts"
import { AIM, cap, NO_AIM } from "../words.ts"
import { Glyph } from "./Glyph.tsx"
import { useTagField } from "./QuickAdd.tsx"
import { drag, openMoveMenu, patchView, useView, view } from "../state.ts"
import { useDrop } from "./drop.ts"
import { beginTouchDrag, endTouchDrag, moveTouchDrag, ROW_HOLD_MS, useTouchDragging } from "./touchDrag.ts"
import { eatHeldClick, startHold } from "../lib/hold.ts"
import { Icon } from "./Icon.tsx"
import { cancelOpenSoon, openDetailSoon } from "../lib/detail.ts"

export const I = {
  check: (
    <svg viewBox="0 0 10 10">
      <path d="M2 5.2 4.2 7.3 8 2.9" />
    </svg>
  ),
  play: (
    <svg viewBox="0 0 12 12">
      <path d="M3 1.8v8.4L10 6z" />
    </svg>
  ),
  stop: (
    <svg viewBox="0 0 12 12">
      <rect x="2.5" y="2.5" width="7" height="7" rx="1.2" />
    </svg>
  ),
  move: (
    <svg viewBox="0 0 12 12">
      <path d="M2 6h7.5M6.8 3.2 9.6 6 6.8 8.8" />
    </svg>
  ),
  trash: (
    <svg viewBox="0 0 12 12">
      <path d="M2 3.4h8M4.9 1.8h2.2M3.2 3.4l.5 6.8h4.6l.5-6.8" />
    </svg>
  ),
  plus: (
    <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round">
      <path d="M6 1.5v9M1.5 6h9" />
    </svg>
  ),
}

export interface RowProps {
  task: Task
  quest: Quest | undefined
  running?: boolean
  loggedMs?: number
  showAim?: boolean
  showPlay?: boolean
  flash?: boolean
  /** Stagger index for the rise-in animation. */
  i?: number
  /** Accept drops (insert before this row). */
  droppable?: boolean
}

/** HTML5 drag only for a mouse: on touch screens a held row is dragged by touchDrag instead. */
const mouseDrag = typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches

export function TaskRow({ task: t, quest, running, loggedMs = 0, showAim = true, showPlay = true, flash, i, droppable = true }: RowProps) {
  const selected = useView((s) => s.selId === t.id)
  const editing = useView((s) => s.editId === t.id)
  const { over, props: dropProps } = useDrop(droppable && !t.done ? { before: t } : null)
  const pending = isPendingId(t.id)
  const sw = useSwipe(t.id, !pending && !editing)
  const lifted = useTouchDragging(t.id)
  const style = {
    ...(quest ? { "--c": quest.color } : {}),
    ...(i != null ? { "--i": i } : {}),
    ...(sw.offset ? { "--sx": `${sw.offset}px` } : {}),
  } as CSSProperties
  const cls = [
    "row",
    t.done && "done",
    selected && "sel",
    flash && "flash",
    i != null && "rise",
    over && "drop-before",
    pending && "pending",
    lifted && "dragging",
    sw.offset && "swipe",
    sw.live && "swiping",
  ]
    .filter(Boolean)
    .join(" ")

  return (
    <div
      className={cls}
      style={style}
      data-id={t.id}
      draggable={mouseDrag && !pending && !editing}
      onDragStart={(e) => {
        drag.taskId = t.id
        e.dataTransfer.effectAllowed = "move"
        try {
          e.dataTransfer.setData("text/plain", t.title)
        } catch {}
        e.currentTarget.classList.add("dragging")
        document.documentElement.classList.add("dragging-on")
      }}
      onDragEnd={(e) => {
        drag.taskId = null
        e.currentTarget.classList.remove("dragging")
        document.documentElement.classList.remove("dragging-on")
      }}
      onClick={(e) => {
        if (eatHeldClick() || sw.eatClick()) return
        patchView({ selId: t.id })
        // The title opens the detail panel; a double-click still renames inline.
        if (!pending && !editing && e.detail <= 1 && (e.target as HTMLElement).closest(".title"))
          openDetailSoon(t.id, (e.nativeEvent as PointerEvent).pointerType === "touch")
      }}
      onDoubleClick={() => {
        cancelOpenSoon()
        if (!pending) patchView({ editId: t.id, selId: t.id })
      }}
      {...dropProps}
      {...sw.handlers}
    >
      <button
        className="check"
        aria-label={t.done ? "Mark as not done" : "Complete"}
        tabIndex={-1}
        disabled={pending}
        onClick={(e) => {
          e.stopPropagation()
          void toggleDone(t.id)
        }}
      >
        {I.check}
      </button>
      {editing ? <TitleEditor task={t} quest={quest} /> : <span className="title">{t.title}</span>}
      {t.seriesId && !editing && (
        <span className="rglyph" data-tip="Repeats" aria-label="Repeats">
          <Icon name="recurring" size={13} />
        </span>
      )}
      {running && <span className="pulse" />}
      {loggedMs >= 60000 && !running && <span className="lg num">{dur(loggedMs)}</span>}
      {t.durationMinutes !== null && !t.done && (
        <span className="est mono" data-tip={`Estimate ${dur(t.durationMinutes * 60000)}`}>
          {loggedMs >= 60000 && !running ? "/ " : ""}
          {estimateLabel(t.durationMinutes)}
        </span>
      )}
      {showAim && !editing && quest && (
        <>
          <span className="adot" data-tip={quest.title}>
            <Glyph quest={quest} size={11} />
          </span>
          <span className="aname">{quest.title}</span>
        </>
      )}
      {!pending && !editing && (
        <button
          className="ibtn line del"
          aria-label="Delete task"
          data-tip="Delete (Del)"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation()
            void deleteTask(t.id, { anchor: e.currentTarget })
          }}
        >
          {I.trash}
        </button>
      )}
      {!t.done && !pending && (
        <button
          className="ibtn line mv"
          aria-label="Move to another day"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation()
            openMoveMenu(t.id, e.currentTarget)
          }}
        >
          {I.move}
        </button>
      )}
      {showPlay && !t.done && !pending && (
        <button
          className="ibtn fill play"
          aria-label={running ? "Stop timer" : "Start timer"}
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation()
            void toggleTimer(t.id)
          }}
        >
          {running ? I.stop : I.play}
        </button>
      )}
      {sw.offset < 0 && (
        <button
          className="swdel"
          style={{ width: SWIPE_W }}
          aria-label="Delete task"
          onClick={(e) => {
            e.stopPropagation()
            void deleteTask(t.id, { anchor: e.currentTarget })
          }}
        >
          {I.trash}
          <span>Delete</span>
        </button>
      )}
    </div>
  )
}

/** Touch only: swipe a row left to reveal its delete button. Vertical drags still scroll. */
function useSwipe(id: string, enabled: boolean) {
  const open = useView((s) => s.swipeId === id)
  const [dragX, setDragX] = useState<number | null>(null)
  const g = useRef<{ x: number; y: number; mode: "swipe" | "scroll" | null; px: number; pt: number; v: number; open: boolean } | null>(null)
  const eat = useRef(false)
  const hold = useRef<(() => void) | null>(null)
  const end = (e: RPointerEvent, cancel: boolean) => {
    const s = g.current
    g.current = null
    if (!s || s.mode !== "swipe") return
    eat.current = true
    const offset = swipeOffset(e.clientX - s.x, s.open)
    const stay = !cancel && swipeSettles(offset, s.v)
    patchView({ swipeId: stay ? id : view.get().swipeId === id ? null : view.get().swipeId })
    setDragX(null)
  }
  return {
    offset: dragX ?? (open ? -SWIPE_W : 0),
    live: dragX !== null,
    eatClick() {
      if (eat.current) {
        eat.current = false
        return true
      }
      if (open) {
        patchView({ swipeId: null })
        return true
      }
      return false
    },
    handlers: {
      onPointerDown(e: RPointerEvent<HTMLDivElement>) {
        eat.current = false
        // A gesture whose pointerup never came (the system took the touch) must not leave the row stuck mid-swipe.
        if (dragX !== null) setDragX(null)
        const other = view.get().swipeId
        if (other && other !== id) patchView({ swipeId: null })
        if (e.pointerType !== "touch" || !enabled) return
        g.current = { x: e.clientX, y: e.clientY, mode: null, px: e.clientX, pt: e.timeStamp, v: 0, open }
        // Hold still to pick the row up and drag it; moving first swipes or scrolls instead.
        if (open || (e.target as Element).closest("button, input")) return
        const row = e.currentTarget
        const at = { clientX: e.clientX, clientY: e.clientY }
        hold.current?.()
        hold.current = startHold(
          { ...at, pointerId: e.pointerId },
          {
            onHold() {
              g.current = null
              setDragX(null)
              beginTouchDrag(row, id, at)
            },
            onMove: moveTouchDrag,
            onDrop: endTouchDrag,
            onAbort: () => endTouchDrag(null),
          },
          ROW_HOLD_MS,
        )
      },
      onPointerMove(e: RPointerEvent<HTMLDivElement>) {
        const s = g.current
        if (!s) return
        if (s.mode === null) {
          s.mode = swipeIntent(e.clientX - s.x, e.clientY - s.y)
          if (s.mode === "swipe") {
            try {
              e.currentTarget.setPointerCapture(e.pointerId)
            } catch {}
          }
        }
        if (s.mode !== "swipe") return
        const dt = e.timeStamp - s.pt
        if (dt > 0) s.v = (e.clientX - s.px) / dt
        s.px = e.clientX
        s.pt = e.timeStamp
        setDragX(swipeOffset(e.clientX - s.x, s.open))
      },
      onPointerUp: (e: RPointerEvent<HTMLDivElement>) => end(e, false),
      onPointerCancel: (e: RPointerEvent<HTMLDivElement>) => end(e, true),
    },
  }
}

/** Inline rename. `#aim` and `@day` work as in quick add; the aim button picks one by mouse or touch. */
function TitleEditor({ task, quest }: { task: Task; quest: Quest | undefined }) {
  const ref = useRef<HTMLInputElement>(null)
  const f = useTagField(ref, task.title)
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    const caret = view.get().editCaret
    if (caret === "start") el.setSelectionRange(0, 0)
    else if (caret === "end") el.setSelectionRange(el.value.length, el.value.length)
    else el.select()
  }, [])
  const closed = useRef(false)
  const done = (save: boolean) => {
    if (closed.current) return
    closed.current = true
    if (save && ref.current) void editTask(task.id, ref.current.value)
    patchView({ editId: null })
  }
  const keep = (e: { preventDefault: () => void }) => e.preventDefault()
  return (
    <span className={`tedit${f.open || menu ? " open" : ""}`} onClick={(e) => e.stopPropagation()}>
      <input
        ref={ref}
        className="title-edit"
        defaultValue={task.title}
        aria-label="Task title"
        {...f.inputProps}
        onBlur={() => done(true)}
        onKeyDown={(e) => {
          if (f.onKey(e)) return
          if (e.key === "Enter") done(true)
          else if (e.key === "Escape") {
            e.stopPropagation()
            done(false)
          }
        }}
      />
      {f.chips}
      <button
        className="aimpick"
        tabIndex={-1}
        aria-haspopup="listbox"
        aria-expanded={menu}
        data-tip={`Change ${AIM.one}`}
        onMouseDown={keep}
        onClick={() => setMenu((m) => !m)}
      >
        <Glyph quest={quest} size={10} />
        <span>{quest ? quest.title : NO_AIM}</span>
      </button>
      <button
        className="ibtn line tdel"
        tabIndex={-1}
        aria-label="Delete task"
        data-tip="Delete task"
        onMouseDown={keep}
        onClick={(e) => {
          closed.current = true
          void deleteTask(task.id, { anchor: e.currentTarget })
          patchView({ editId: null })
        }}
      >
        {I.trash}
      </button>
      {f.list}
      {menu && !f.open && (
        <div className="qsug aimmenu" role="listbox" aria-label={cap(AIM.one)}>
          {[...f.quests, null].map((q) => (
            <button
              key={q?.id ?? ""}
              role="option"
              aria-selected={(q?.id ?? null) === task.questId}
              className={(q?.id ?? null) === task.questId ? "hi" : ""}
              tabIndex={-1}
              onMouseDown={keep}
              onClick={() => {
                setMenu(false)
                void setTaskAim(task.id, q?.id ?? null)
              }}
            >
              <Glyph quest={q} size={10} />
              <span className="t">{q ? q.title : NO_AIM}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
