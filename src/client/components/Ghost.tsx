import { type CSSProperties, useRef } from "react"
import { dayStart, minuteLabel, timeOfDay } from "../../shared/dates.ts"
import { dur } from "../lib/format.ts"
import type { Entry, Workspace } from "../../shared/domain.ts"
import { entriesOnDay, type QuestMap } from "../lib/derive.ts"
import { useSize } from "../hooks/useSize.ts"

/**
 * "What you did" as a faded timeline: logged entries (and the running timer)
 * as quiet blocks, done tasks without logged time as small ticks.
 */

interface Block {
  id: string
  title: string
  color: string | undefined
  s: number
  e: number
  live: boolean
}

interface GhostData {
  ws: Workspace
  quests: QuestMap
  entries: readonly Entry[]
  day: string
  now: number
}

function blocksFor({ ws, quests, entries, day }: GhostData): Block[] {
  const base = dayStart(day)
  const byId = new Map(ws.tasks.map((t) => [t.id, t]))
  return entriesOnDay(entries, day)
    .map(({ entry, start, end }) => {
      const t = entry.taskId ? byId.get(entry.taskId) : undefined
      return {
        id: entry.id,
        title: t?.title ?? entry.title,
        color: entry.questId ? quests.get(entry.questId)?.color : undefined,
        s: (start - base) / 60000,
        e: (end - base) / 60000,
        live: entry.id === "__timer__",
      }
    })
    .sort((a, b) => a.s - b.s)
}

function ticksFor({ ws, entries, day }: GhostData) {
  const base = dayStart(day)
  const timed = new Set(entries.map((e) => e.taskId))
  return ws.tasks
    .filter((t) => t.done && t.doneAt && t.day === day && !timed.has(t.id))
    .map((t) => ({ id: t.id, title: t.title, m: (t.doneAt! - base) / 60000 }))
    .filter((t) => t.m >= 0 && t.m <= 1440)
}

function range(blocks: Block[], startHour: number, nowMin: number | null): [number, number] {
  let from = Math.min(startHour, 7) * 60
  let to = 23 * 60
  for (const b of blocks) {
    from = Math.min(from, Math.floor(b.s / 60) * 60)
    to = Math.max(to, Math.ceil(b.e / 60) * 60)
  }
  if (nowMin != null) from = Math.min(from, Math.floor(nowMin / 60) * 60)
  return [Math.max(0, from), Math.min(1440, to)]
}

/** Remember when each block first appeared, so new ones keep a brief highlight across re-renders. */
function useFresh(ids: string[]) {
  const seen = useRef<Map<string, number> | null>(null)
  const first = !seen.current
  const map = (seen.current ??= new Map())
  const now = Date.now()
  const fresh = new Set<string>()
  for (const id of ids) {
    if (!map.has(id)) map.set(id, first || id === "__timer__" ? 0 : now)
    if (now - map.get(id)! < 1800) fresh.add(id)
  }
  return fresh
}

const hm = (m: number) => minuteLabel(Math.round(m))

export function GhostLine(props: GhostData & { height?: number; labels?: boolean; axis?: boolean; today: string }) {
  const { height: h = 44, labels = true, axis = true, day, now, today } = props
  const [ref, { w }] = useSize<HTMLDivElement>()
  const blocks = blocksFor(props)
  const ticks = ticksFor(props)
  const nowMin = day === today ? (now - dayStart(day)) / 60000 : null
  const [from, to] = range(blocks, props.ws.settings.dayStartHour, nowMin)
  const x = (m: number) => ((Math.max(from, Math.min(to, m)) - from) / (to - from)) * w
  const fresh = useFresh(blocks.map((b) => b.id))
  const top = Math.round(h * 0.14)
  const bh = Math.round(h * 0.72)
  const hours: number[] = []
  for (let m = Math.ceil(from / 60) * 60 + 60; m < to; m += 60) hours.push(m)
  const marks = hours.filter((m) => m % 180 === 0)

  return (
    <div className="ghostline" ref={ref}>
      <div className="gl-track" style={{ height: h }}>
        {w > 0 && (
          <>
            {hours.map((m) => (
              <div key={m} className="gl-hour" style={{ left: x(m) }} />
            ))}
            {blocks.map((b, i) => {
              const left = x(b.s)
              const width = Math.max(3, x(b.e) - left)
              const room = (blocks[i + 1] ? x(blocks[i + 1].s) : w) - left - 10
              const style = { "--c": b.color ?? "var(--ink)", left, width, top, height: bh } as CSSProperties
              return (
                <div key={b.id}>
                  <div
                    className={`gl-block${b.live ? " live" : ""}${fresh.has(b.id) ? " fresh" : ""}`}
                    style={style}
                    data-tip={`${b.title} · ${hm(b.s)}–${hm(b.e)} · ${dur((b.e - b.s) * 60000)}`}
                  />
                  {labels && room > 34 && (
                    <span className={`gl-lbl${b.live ? " live" : ""}`} style={{ left: left + 7, maxWidth: room, top, height: bh, lineHeight: `${bh}px` }}>
                      {b.title}
                    </span>
                  )}
                </div>
              )
            })}
            {ticks.map((t) => (
              <div
                key={t.id}
                className="gl-tick"
                data-tip={`${t.title} · done ${timeOfDay(dayStart(day) + t.m * 60000)}`}
                style={{ left: x(t.m), top: h * 0.2, height: h * 0.6 }}
              />
            ))}
            {nowMin != null && nowMin >= from && nowMin <= to && <div className="gl-now" style={{ left: x(nowMin), top: 0, bottom: 0 }} />}
          </>
        )}
      </div>
      {axis && w > 0 && (
        <div className="gl-axis">
          {marks.map((m) => (
            <span key={m} style={{ left: x(m) }}>
              {hm(m)}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** The hour range a set of days needs, so columns side by side share one time axis. */
export function sharedRange(entries: readonly Entry[], days: readonly string[], startHour: number, nowMin: number | null): [number, number] {
  const blocks: Block[] = []
  for (const day of days) {
    const base = dayStart(day)
    for (const { start, end } of entriesOnDay(entries, day)) blocks.push({ id: "", title: "", color: undefined, s: (start - base) / 60000, e: (end - base) / 60000, live: false })
  }
  return range(blocks, startHour, nowMin)
}

export function GhostColumn(props: GhostData & { today: string; span?: [number, number] }) {
  const { day, now, today } = props
  const [ref, { h }] = useSize<HTMLDivElement>()
  const blocks = blocksFor(props)
  const nowMin = day === today ? (now - dayStart(day)) / 60000 : null
  const [from, to] = props.span ?? range(blocks, props.ws.settings.dayStartHour, nowMin)
  const y = (m: number) => ((Math.max(from, Math.min(to, m)) - from) / (to - from)) * h
  const fresh = useFresh(blocks.map((b) => b.id))
  const hours: number[] = []
  for (let m = Math.ceil(from / 60) * 60 + 60; m < to; m += 60) hours.push(m)
  return (
    <div className="gv" ref={ref}>
      {h > 0 && (
        <>
          {hours.map((m) => (
            <div key={m} className="gv-hour" style={{ top: y(m) }}>
              {m % 180 === 0 && <span>{hm(m)}</span>}
            </div>
          ))}
          {blocks.map((b) => {
            const bh = Math.max(3, y(b.e) - y(b.s))
            return (
              <div
                key={b.id}
                className={`gl-block v${b.live ? " live" : ""}${fresh.has(b.id) ? " fresh" : ""}`}
                data-tip={`${b.title} · ${hm(b.s)}–${hm(b.e)} · ${dur((b.e - b.s) * 60000)}`}
                style={{ "--c": b.color ?? "var(--ink)", top: y(b.s), height: bh } as CSSProperties}
              >
                {bh >= 15 && <span className="gt">{b.title}</span>}
              </div>
            )
          })}
          {nowMin != null && nowMin >= from && nowMin <= to && <div className="gv-now" style={{ top: y(nowMin) }} />}
        </>
      )}
    </div>
  )
}
