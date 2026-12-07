import type { CSSProperties, KeyboardEvent } from "react"
import type { Task, Workspace } from "../../shared/domain.ts"
import { useNow } from "../hooks/useNow.ts"
import { toggleTimer } from "../lib/actions.ts"
import { openDetail } from "../lib/detail.ts"
import { dayBounds, lastEnded, msBetween, type QuestMap, taskLoggedMs } from "../lib/derive.ts"
import { dur } from "../lib/format.ts"
import { NO_AIM } from "../words.ts"
import { DotBar, DotClock, DotIdle } from "./DotClock.tsx"

/** Dots in the progress row toward an estimate. */
const BAR_DOTS = 24
/** Dot pitch for the running clock (7 rows, about 17px tall). */
const CLOCK_PITCH = 2.5
/** Dot pitch for the dim idle counter: smaller than the clock, still 3+ device pixels per dot. */
const IDLE_PITCH = 2

const PLAY = (
  <svg viewBox="0 0 20 20" aria-hidden>
    <path d="M7 4.6v10.8c0 .8.9 1.3 1.6.8l8-5.4a1 1 0 0 0 0-1.6l-8-5.4C7.9 3.3 7 3.8 7 4.6z" />
  </svg>
)
const STOP = (
  <svg viewBox="0 0 20 20" aria-hidden>
    <rect x="5" y="5" width="10" height="10" rx="2" />
  </svg>
)

/** Enter/Space on the card body opens the task, like a click. */
const activate = (open: () => void) => (e: KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return
  e.preventDefault()
  open()
}

/**
 * Today's timer as a filled card under the day summary. The body opens the task; one big round
 * button on the right starts or stops. Idle: 'Start "task"?' with a dim dot-matrix counter of time
 * since the last block ended (only once something was logged today). Running: aim dot and title,
 * the lit clock, and estimate dots only when the task has an estimate.
 */
export function NowLine({ ws, quests, next, today }: { ws: Workspace; quests: QuestMap; next: Task | undefined; today: string }) {
  const timer = ws.timer
  const now = useNow(timer ? 1000 : 20000)
  const [from] = dayBounds(today)
  const t = timer ? ws.tasks.find((x) => x.id === timer.taskId) : undefined

  if (timer && t) {
    const q = quests.get(t.questId ?? "")
    const elapsed = now - timer.start
    const earlier = msBetween(
      ws.entries.filter((e) => e.taskId === t.id),
      from,
      now,
    )
    const total = taskLoggedMs(ws.entries, t.id) + elapsed
    const est = t.durationMinutes
    const open = () => openDetail(t.id)
    return (
      <div className="nowcard run rise" style={{ "--c": q?.color ?? "var(--ok)" } as CSSProperties} aria-label="Running timer">
        <div className="nbody" role="button" tabIndex={0} data-tip="Open details" onClick={open} onKeyDown={activate(open)}>
          <div className="nhead">
            <span className="pulse" data-tip={q ? q.title : NO_AIM} />
            <span className="nt">{t.title}</span>
          </div>
          <div className="nread" data-tip={`${dur(total)} on this task in total`}>
            <DotClock ms={elapsed} pitch={CLOCK_PITCH} />
            {est !== null && (
              <span className="nest" data-tip={`Estimate ${dur(est * 60000)}`}>
                <DotBar frac={total / (est * 60000)} n={BAR_DOTS} pitch={CLOCK_PITCH * 1.2} />
                <span className="nfb">
                  {dur(total)} of {dur(est * 60000)}
                  {earlier >= 60000 && ` · +${dur(earlier)} earlier`}
                </span>
              </span>
            )}
          </div>
        </div>
        <kbd className="nkey">S</kbd>
        <button className="nbig" onClick={() => void toggleTimer(t.id)} data-tip="Stop the timer (S)" aria-label="Stop the timer">
          {STOP}
        </button>
      </div>
    )
  }

  const last = lastEnded(ws.entries, from, now)
  if (!next && !last) return null
  const lastTitle = last ? (last.taskId && ws.tasks.find((x) => x.id === last.taskId)?.title) || last.title || "untitled" : ""
  const nq = next ? quests.get(next.questId ?? "") : undefined
  // Only worth saying when it isn't the task offered right here.
  const lastHint = last && (!next || last.taskId !== next.id) ? `Last: ${lastTitle}` : undefined
  const idle = last && (
    <div className="nread">
      <DotIdle ms={now - last.end} pitch={IDLE_PITCH} label={`Idle ${dur(now - last.end)}${lastHint ? `, last: ${lastTitle}` : ""}`} />
    </div>
  )

  if (!next)
    return (
      <div className="nowcard idle rise">
        <div className="nbody quiet" data-tip={lastHint}>
          <div className="nhead">
            <span className="nq">Nothing up next</span>
          </div>
          {idle}
        </div>
      </div>
    )

  const open = () => openDetail(next.id)
  return (
    <div className="nowcard idle rise" style={{ "--c": nq?.color ?? "var(--ink-2)" } as CSSProperties}>
      <div className="nbody" role="button" tabIndex={0} data-tip={lastHint ?? "Open details"} onClick={open} onKeyDown={activate(open)}>
        <div className="nhead">
          <span className="nq">
            Start “<span className="nt">{next.title}</span>”?
          </span>
        </div>
        {idle}
      </div>
      <kbd className="nkey">S</kbd>
      <button className="nbig" onClick={() => void toggleTimer(next.id)} data-tip={`Start the timer (S)${nq ? ` · ${nq.title}` : ""}`} aria-label={`Start ${next.title}`}>
        {PLAY}
      </button>
    </div>
  )
}
