import { type CSSProperties, type PointerEvent as ReactPointerEvent, useLayoutEffect, useRef, useState } from "react"
import { addDays, dayStart, formatDuration, minuteLabel } from "../../shared/dates.ts"
import { dur, shortDate } from "../lib/format.ts"
import type { Entry, Workspace } from "../../shared/domain.ts"
import { isPendingId } from "../api.ts"
import { updateEntry } from "../lib/actions.ts"
import { entriesOnDay, type QuestMap } from "../lib/derive.ts"
import { gapAround } from "../../shared/entries.ts"
import { PhoneTools } from "../components/PhoneTools.tsx"
import { CAL_ZOOMS, patchView, useView, zoomCalendar } from "../state.ts"
import { startHold } from "../lib/hold.ts"
import { ledClockText } from "../lib/dotmatrix.ts"

/**
 * The selected day as a vertical calendar of logged time. Only entries live here (tasks never
 * get a time of day). Drag empty space to log, drag a block to move it, drag its bottom edge
 * to resize, click it to edit. Everything snaps to 15 minutes, stops at "now", and stops at
 * the neighbouring blocks: logged time never overlaps.
 *
 * On a touch screen a swipe always scrolls. A tap on empty space offers a block to log, a tap
 * on a block edits it; creating, moving or resizing by drag needs a long-press first.
 */

/** Long-press before a touch picks up a block or starts a new one, ms. */
export const CAL_HOLD_MS = 400

const FIRST_HOUR = 6
const TIMER_ID = "__timer__"
const DRAFT_ID = "__draft__"

interface Props {
  ws: Workspace
  quests: QuestMap
  entries: readonly Entry[]
  now: number
  today: string
}

interface Item {
  id: string
  s: number
  e: number
  title: string
  color: string | undefined
  live: boolean
  quiet: boolean
  editable: boolean
  dim: boolean
}

type Drag = (
  | { kind: "new"; a: number; b: number; y0: number }
  | { kind: "move"; id: string; s0: number; e0: number; m0: number; y0: number; s: number; e: number; moved: boolean; el: Element }
  | { kind: "resize"; edge: "start" | "end"; id: string; s0: number; e0: number; m0: number; s: number; e: number }
) & { lift?: boolean }

export function DayCalendar({ ws, quests, entries, now, today }: Props) {
  const zoom = useView((s) => s.calZoom)
  const HOUR = CAL_ZOOMS[zoom] ?? 48
  const PX = HOUR / 60
  // Zoomed in far enough to see 5-minute steps, drags snap to them.
  const SNAP = HOUR >= 160 ? 5 : 15
  const snap = (m: number) => Math.round(m / SNAP) * SNAP
  const floorSnap = (m: number) => Math.floor(m / SNAP) * SNAP
  const day = useView((s) => s.day)
  const pop = useView((s) => s.cal)
  const filter = useView((s) => s.aimFilter)
  const scrollRef = useRef<HTMLDivElement>(null)
  const laneRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const holdRef = useRef<(() => void) | null>(null)
  const [drag, setDragState] = useState<Drag | null>(null)
  const setDrag = (d: Drag | null) => {
    dragRef.current = d
    setDragState(d)
  }

  const base = dayStart(day)
  const dayMins = Math.round((dayStart(addDays(day, 1)) - base) / 60000)
  const nowMin = (now - base) / 60000
  const limit = Math.min(dayMins, nowMin) // latest minute that can be logged
  const isToday = day === today
  const future = day > today

  const byId = new Map(ws.tasks.map((t) => [t.id, t]))
  const items: Item[] = entriesOnDay(entries, day).map(({ entry, start, end }) => {
    const t = entry.taskId ? byId.get(entry.taskId) : undefined
    const live = entry.id === TIMER_ID
    return {
      id: entry.id,
      s: (start - base) / 60000,
      e: (end - base) / 60000,
      title: t?.title ?? entry.title,
      color: entry.questId ? quests.get(entry.questId)?.color : undefined,
      live,
      // All of this is logged fact; fading imported or done work made most history look disabled.
      quiet: false,
      editable: !live && !isPendingId(entry.id) && entry.start === start && entry.end === end,
      dim: filter !== null && (entry.questId ?? "") !== filter,
    }
  })

  // Apply the drag preview and the "new" draft.
  let shown = items.map((it) => (drag && drag.kind !== "new" && drag.id === it.id ? { ...it, s: drag.s, e: drag.e } : it))
  const draft =
    drag?.kind === "new"
      ? { s: Math.min(drag.a, drag.b), e: Math.max(drag.a, drag.b) }
      : pop?.mode === "new" && pop.start >= base && pop.start < base + dayMins * 60000
        ? { s: (pop.start - base) / 60000, e: (pop.end - base) / 60000 }
        : null
  if (draft) shown = [...shown, { id: DRAFT_ID, ...draft, title: "", color: undefined, live: false, quiet: false, editable: false, dim: false }]
  /** The free gap (in minutes) around `at`, between neighbouring blocks and within [0, limit]. */
  const spans = items.map((i) => ({ id: i.id, start: i.s, end: i.e }))
  const gap = (at: number, except?: string) => gapAround(spans, at, 0, limit, except)

  const earliest = Math.min(FIRST_HOUR * 60, ...items.map((i) => i.s))
  const fromH = Math.max(0, Math.floor(earliest / 60))
  const toH = Math.ceil(dayMins / 60)
  const fromM = fromH * 60
  const height = (toH - fromH) * HOUR
  const y = (m: number) => (m - fromM) * PX
  const total = items.reduce((ms, it) => ms + (it.e - it.s) * 60000, 0)
  // Today with nothing running: the stretch since the last block ended, shaded with faint dots.
  const lastEnd = items.length ? Math.max(...items.map((i) => i.e)) : null
  const idleMin = isToday && !ws.timer && lastEnd !== null ? nowMin - lastEnd : 0

  // Scroll near now on today, else to the first block (or the morning).
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const first = items.length ? Math.min(...items.map((i) => i.s)) : 8 * 60
    const target = isToday ? nowMin - 150 : first - 45
    // Land on a whole hour with its label in full (grid margin 8px, label 6px above the line).
    const apply = () => (el.scrollTop = Math.max(0, y(Math.floor(target / 60) * 60) + 8 - 12))
    if (el.clientHeight) return void apply()
    // On a phone the calendar is a hidden tab; scroll once it is shown.
    const ro = new ResizeObserver(() => {
      if (!el.clientHeight) return
      apply()
      ro.disconnect()
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [day])

  // Zooming keeps the minute in the middle of the view where it was.
  // The scroll offset is remembered from scroll events: by the time this runs, a shorter grid
  // (zooming out) has already clamped scrollTop.
  const pxRef = useRef(PX)
  const topRef = useRef(0)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const prev = pxRef.current
    pxRef.current = PX
    if (!el || prev === PX) return
    const mid = el.clientHeight / 2
    el.scrollTop = Math.max(0, ((topRef.current + mid - 8) / prev) * PX + 8 - mid)
    topRef.current = el.scrollTop
  }, [PX])

  const minuteAt = (clientY: number) => {
    const r = laneRef.current!.getBoundingClientRect()
    return (clientY - r.top) / PX + fromM
  }

  function track(onMove: (ev: PointerEvent) => void, onUp: (ev: PointerEvent) => void) {
    const move = (ev: PointerEvent) => onMove(ev)
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancel)
      onUp(ev)
    }
    const cancel = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancel)
      setDrag(null)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", cancel)
  }

  function onLaneDown(ev: ReactPointerEvent<HTMLDivElement>) {
    if (ev.button !== 0 || ev.target !== ev.currentTarget) return
    if (pop) return patchView({ cal: null })
    const m = minuteAt(ev.clientY)
    if (m >= limit) return // the hatched part: nothing to log there yet
    const [lo, hi] = gap(m)
    if (hi - lo <= 0) return
    const a = Math.max(lo, floorSnap(m))
    const y0 = ev.clientY
    /** The first slot stays anchored; the other edge follows the pointer. */
    const extend = (clientY: number) => {
      const d = dragRef.current
      if (d?.kind !== "new") return
      const cur = minuteAt(clientY)
      const start = cur < a ? Math.max(lo, fromM, Math.min(a, snap(cur))) : a
      const end = cur < a ? Math.min(a + SNAP, hi) : Math.min(hi, Math.max(a + SNAP, snap(cur)))
      setDrag({ ...d, a: start, b: end })
    }
    const offer = (s: number, en: number) => {
      en = Math.min(en, hi)
      if (en <= s) return
      const r = laneRef.current!.getBoundingClientRect()
      patchView({ cal: { mode: "new", start: base + s * 60000, end: base + en * 60000, x: r.right, y: r.top + y(s), left: r.left } })
    }
    const finish = (clientY: number) => {
      const d = dragRef.current
      setDrag(null)
      if (d?.kind !== "new") return
      // A click (or a hold without dragging) logs a 30-minute block that ends at the slot, or at now.
      if (Math.abs(clientY - y0) < 4) return offer(a, a + 30)
      offer(Math.min(d.a, d.b), Math.max(d.a, d.b))
    }
    if (ev.pointerType === "touch") {
      holdRef.current?.()
      holdRef.current = startHold(
        { clientX: ev.clientX, clientY: ev.clientY, pointerId: ev.pointerId },
        {
          onHold: () => setDrag({ kind: "new", a, b: Math.min(a + SNAP, hi), y0, lift: true }),
          onMove: (p) => extend(p.clientY),
          onDrop: (p) => finish(p.clientY),
          onTap: () => offer(a, a + 30),
          onAbort: () => setDrag(null),
        },
        CAL_HOLD_MS,
      )
      return
    }
    ev.preventDefault()
    setDrag({ kind: "new", a, b: Math.min(a + SNAP, hi), y0 })
    track((e) => extend(e.clientY), (e) => finish(e.clientY))
  }

  function onBlockDown(ev: ReactPointerEvent<HTMLDivElement>, it: Item) {
    if (ev.button !== 0) return
    ev.stopPropagation()
    if (!it.editable) return
    const touch = ev.pointerType === "touch"
    const el = ev.currentTarget
    const m0 = minuteAt(ev.clientY)
    const box = el.getBoundingClientRect()
    // A fingertip can't find the 7px handle: on touch the bottom 14px of a tall enough block resize it.
    const target = ev.target as Element
    const top = target.classList.contains("rz-top") || (touch && box.height >= 36 && ev.clientY < box.top + 12)
    const resize = top || target.classList.contains("rz") || (touch && box.height >= 36 && ev.clientY > box.bottom - 14)
    const pick = (lift: boolean): Drag =>
      resize
        ? { kind: "resize", edge: top ? "start" : "end", id: it.id, s0: it.s, e0: it.e, m0, s: it.s, e: it.e, lift }
        : { kind: "move", id: it.id, s0: it.s, e0: it.e, m0, y0: ev.clientY, s: it.s, e: it.e, moved: false, el, lift }
    const follow = (clientY: number) => {
      const d = dragRef.current
      if (!d || d.kind === "new") return
      const dm = minuteAt(clientY) - d.m0
      // Snap against the neighbours on either side of where the block sits now.
      const [lo, hi] = gap(d.s0, d.id)
      if (d.kind === "resize" && d.edge === "start") {
        const start = Math.max(lo, fromM, Math.min(d.e0 - SNAP, snap(d.s0 + dm)))
        setDrag({ ...d, s: start })
      } else if (d.kind === "resize") {
        const end = Math.min(hi, Math.max(d.s0 + SNAP, snap(d.e0 + dm)))
        setDrag({ ...d, e: end })
      } else {
        const len = d.e0 - d.s0
        const s = Math.max(lo, Math.min(hi - len, snap(d.s0 + dm)))
        setDrag({ ...d, s, e: s + len, moved: d.moved || Math.abs(clientY - d.y0) > 3 })
      }
    }
    const edit = () => {
      const r = el.getBoundingClientRect()
      patchView({ cal: { mode: "edit", id: it.id, x: r.right, y: r.top, left: r.left } })
    }
    const commit = () => {
      const d = dragRef.current
      setDrag(null)
      if (!d || d.kind === "new") return
      if (d.kind === "move" && !d.moved) return d.lift ? undefined : edit()
      if (d.s === d.s0 && d.e === d.e0) return
      let start = base + Math.round(d.s * 60000)
      let end = Math.min(Date.now(), base + Math.round(d.e * 60000))
      // Minutes are floats: a block snapped against a neighbour can land a millisecond inside it.
      // Pull the edges back onto the neighbour's exact edge (a move keeps its length).
      for (const o of entries) {
        if (o.id === d.id || o.start >= end || o.end <= start) continue
        if (o.end - start <= 1000) {
          if (d.kind === "move") end += o.end - start
          start = o.end
        } else if (end - o.start <= 1000) {
          if (d.kind === "move") start -= end - o.start
          end = o.start
        }
      }
      const span = `${minuteLabel(Math.round(d.s))}–${minuteLabel(Math.round(d.e) % 1440)}`
      void updateEntry(
        d.id,
        d.kind === "move" ? { start, end } : d.edge === "start" ? { start } : { end },
        d.kind === "move" ? `Moved “${it.title}” to ${span}` : `“${it.title}” now ${formatDuration(end - start)}`,
      )
    }
    if (touch) {
      holdRef.current?.()
      holdRef.current = startHold(
        { clientX: ev.clientX, clientY: ev.clientY, pointerId: ev.pointerId },
        {
          onHold: () => setDrag(pick(true)),
          onMove: (p) => follow(p.clientY),
          onDrop: commit,
          onTap: edit,
          onAbort: () => setDrag(null),
        },
        CAL_HOLD_MS,
      )
      return
    }
    ev.preventDefault()
    setDrag(pick(false))
    track((e) => follow(e.clientY), commit)
  }

  /**
   * Double-click an edge: the end grows to the next block's start (or now, or the day's end),
   * the start reaches back to the previous block's end.
   */
  function joinEdge(ev: { stopPropagation: () => void }, it: Item, edge: "start" | "end") {
    ev.stopPropagation()
    const [lo, hi] = gap(it.s, it.id)
    if (edge === "end") {
      if (hi <= it.e) return
      const end = Math.min(Date.now(), base + Math.round(hi * 60000))
      void updateEntry(it.id, { end }, `“${it.title}” now ${formatDuration(end - (base + it.s * 60000))}`)
    } else {
      // Only join an actual block before it, never stretch back to midnight.
      if (lo >= it.s || !items.some((o) => o.id !== it.id && o.e === lo)) return
      const start = base + Math.round(lo * 60000)
      void updateEntry(it.id, { start }, `“${it.title}” now ${formatDuration(base + it.e * 60000 - start)}`)
    }
  }

  const hours = []
  for (let h = fromH; h < toH; h++) hours.push(h)
  // Finer lines once there is room: quarters from 108 px/h, else halves from 72 px/h.
  const step = HOUR >= 108 ? 15 : HOUR >= 72 ? 30 : 60
  const ticks: number[] = []
  if (step < 60) for (let m = fromM; m < toH * 60; m += step) if (m % 60) ticks.push(m)
  const popId = pop?.mode === "edit" ? pop.id : null

  return (
    <div className="cal">
      <div className="cal-head">
        <span>
          Logged <span className="cal-day">{isToday ? "today" : `on ${shortDate(day)}`}</span>
        </span>
        <span className="r num">{total ? dur(total) : "–"}</span>
        <span className="cal-zoom">
          <button type="button" onClick={() => zoomCalendar(-1)} disabled={zoom <= 0} aria-label="Zoom out" data-tip="Zoom out (−)">
            −
          </button>
          <button type="button" onClick={() => zoomCalendar(1)} disabled={zoom >= CAL_ZOOMS.length - 1} aria-label="Zoom in" data-tip="Zoom in (+)">
            +
          </button>
        </span>
        <PhoneTools />
      </div>
      <div className="cal-scroll scroll" ref={scrollRef} onScroll={(e) => (topRef.current = e.currentTarget.scrollTop)}>
        <div className="cal-grid" style={{ height }}>
          {hours.map((h) => (
            <div key={h} className="cal-hour" style={{ top: y(h * 60) }}>
              <span className="mono">{minuteLabel(h * 60, ws.settings.clock24)}</span>
            </div>
          ))}
          {ticks.map((m) => (
            <div key={m} className="cal-tick" style={{ top: y(m) }}>
              {HOUR >= 160 && <span className="mono">{minuteLabel(m, ws.settings.clock24)}</span>}
            </div>
          ))}
          <div
            ref={laneRef}
            className={`cal-lane${future ? " future" : ""}${drag?.kind === "new" ? " creating" : ""}`}
            onPointerDown={onLaneDown}
          >
            {limit < toH * 60 && (
              <div className="cal-future" style={{ top: Math.max(0, y(Math.max(limit, fromM))) }} aria-hidden="true" />
            )}
            {shown.map((it) => {
              const h = Math.max(10, (it.e - it.s) * PX - 2)
              const style = { top: y(it.s) + 1, height: h, "--c": it.color ?? "var(--ink)" } as CSSProperties
              if (it.id === DRAFT_ID)
                return (
                  <div key={it.id} className={`cb draft${drag?.lift ? " lift" : ""}`} style={style}>
                    <span className="cd mono">
                      {minuteLabel(Math.round(it.s))}–{minuteLabel(Math.round(it.e) % 1440)}
                    </span>
                  </div>
                )
              const dragging = drag && drag.kind !== "new" && drag.id === it.id
              const cls = ["cb", it.quiet && "quiet", it.dim && "dim", it.live && "live", h < 36 && "short", h < 16 && "tiny", dragging && "dragging", dragging && drag.lift && "lift", popId === it.id && "sel", it.editable && "edit"]
                .filter(Boolean)
                .join(" ")
              return (
                <div
                  key={it.id}
                  className={cls}
                  style={style}
                  data-entry={it.id}
                  onPointerDown={(e) => onBlockDown(e, it)}
                  data-tip={`${it.title} · ${minuteLabel(Math.round(it.s), ws.settings.clock24)}–${minuteLabel(Math.round(it.e) % 1440, ws.settings.clock24)} · ${dur((it.e - it.s) * 60000)}`}
                >
                  {it.live && <span className="pulse" />}
                  <span className="ct">{it.title}</span>
                  {it.live && ws.timer ? (
                    <span className="cd mono">{ledClockText(now - ws.timer.start)}</span>
                  ) : (
                    <span className="cd num">{dur((it.e - it.s) * 60000)}</span>
                  )}
                  {it.editable && (
                    <>
                      <i className="rz rz-top" aria-hidden="true" data-tip="Drag to move the start · double-click to join the block before" onDoubleClick={(e) => joinEdge(e, it, "start")} />
                      <i className="rz" aria-hidden="true" data-tip="Drag to resize · double-click to join the next block (or now)" onDoubleClick={(e) => joinEdge(e, it, "end")} />
                    </>
                  )}
                </div>
              )
            })}
            {idleMin >= 5 && lastEnd !== null && (
              <div className="cal-idle" style={{ top: y(lastEnd) + 2, height: idleMin * PX - 4 }} aria-hidden="true">
                {idleMin * PX >= 22 && <span>idle {dur(Math.floor(idleMin) * 60000)}</span>}
              </div>
            )}
            {isToday && nowMin >= fromM && nowMin <= toH * 60 && <div className="cal-now" style={{ top: y(nowMin) }} />}
          </div>
        </div>
        {!items.length && <div className="cal-empty">{future ? "You can log time here once the day starts." : "Nothing logged. Drag on the grid to add time."}</div>}
      </div>
    </div>
  )
}
