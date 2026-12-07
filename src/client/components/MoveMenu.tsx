import { useLayoutEffect, useRef, useState } from "react"
import { addDays, relativeDay } from "../../shared/dates.ts"
import type { Workspace } from "../../shared/domain.ts"
import { moveTask } from "../lib/actions.ts"
import { patchView, useView } from "../state.ts"

/** Days offered by the move menu, keyed 1–4. */
export const moveDays = (today: string) => [0, 1, 2, 3].map((n) => addDays(today, n))

export function MoveMenu({ ws, today }: { ws: Workspace; today: string }) {
  const move = useView((s) => s.move)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [pick, setPick] = useState(() => addDays(today, 7))
  useLayoutEffect(() => {
    if (!move || !ref.current) return setPos(null)
    const r = ref.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(window.innerWidth - r.width - 8, move.x - r.width))
    let top = move.y + 6
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, move.y - r.height - 40)
    setPos({ left, top })
  }, [move])
  if (!move) return null
  const t = ws.tasks.find((x) => x.id === move.taskId)
  if (!t) return null
  const quest = ws.quests.find((q) => q.id === t.questId)
  const close = () => patchView({ move: null })
  const go = (day: string | null) => {
    close()
    void moveTask(t.id, day)
  }
  return (
    <>
      <div className="popscrim" onClick={close} />
      <div className="pop" ref={ref} style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden", left: 0, top: 0 }} role="menu">
        <div className="ph">Move “{t.title.length > 26 ? `${t.title.slice(0, 25)}…` : t.title}”</div>
        {moveDays(today).map((d, i) => {
          const open = ws.tasks.filter((x) => x.day === d && !x.done).length
          return (
            <button key={d} role="menuitem" className={t.day === d ? "cur" : ""} disabled={t.day === d} onClick={() => go(d)}>
              {relativeDay(d, today)}
              <span className="r">
                {open} open · {i + 1}
              </span>
            </button>
          )
        })}
        <hr />
        <button role="menuitem" className={t.day === null ? "cur" : ""} disabled={t.day === null} onClick={() => go(null)}>
          Later{quest ? ` for ${quest.title}` : ""}
          <span className="r">L</span>
        </button>
        <hr />
        <div className="pick">
          <input
            type="date"
            aria-label="Pick a date"
            min={today}
            value={pick}
            onChange={(e) => setPick(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && pick >= today) go(pick)
            }}
          />
          <button className="chip" disabled={!pick || pick < today} onClick={() => go(pick)}>
            Move
          </button>
        </div>
      </div>
    </>
  )
}
