import type { CSSProperties } from "react"
import type { Task, Workspace } from "../../shared/domain.ts"
import { useNow } from "../hooks/useNow.ts"
import { toggleTimer } from "../lib/actions.ts"
import { openDetail } from "../lib/detail.ts"
import { dayBounds, lastEnded, msBetween, type QuestMap, taskLoggedMs } from "../lib/derive.ts"
import { dur } from "../lib/format.ts"
import { NO_AIM } from "../words.ts"
import { DotBar, DotClock, DotIdle } from "./DotClock.tsx"
import { I } from "./TaskRow.tsx"

/** Dots in the progress row toward an estimate. */
const BAR_DOTS = 24
/** Dot pitch for the inline readouts: 7 rows come to about the cap height of the summary text. */
const PITCH = 1.5

/**
 * Today's timer as one quiet status row under the day summary: a small glyph, the task, and a
 * dot-matrix readout on the right. Idle: a play glyph and the suggested next task, with a dim
 * counter of time since the last block ended. Running: a pulsing aim dot, the task, a lit clock
 * and a small stop control; a thin progress row only when the task has an estimate.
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
    return (
      <div className="nowline run rise" style={{ "--c": q?.color ?? "var(--ok)" } as CSSProperties} aria-label="Running timer">
        <div className="nr">
          <span className="nic" title={q ? q.title : NO_AIM}>
            <span className="pulse" />
          </span>
          <span className="nt" role="button" tabIndex={0} title="Open details" onClick={() => openDetail(t.id)}>
            {t.title}
          </span>
          <span className="nclock" title={`${dur(total)} on this task in total`}>
            <DotClock ms={elapsed} pitch={PITCH} />
          </span>
          <button className="nstop" onClick={() => void toggleTimer(t.id)} title="Stop the timer (S)" aria-label="Stop">
            <i className="stopdot" />
            <kbd className="nkey">S</kbd>
          </button>
        </div>
        {est !== null && (
          <div className="nr2" title={`Estimate ${dur(est * 60000)}`}>
            <DotBar frac={total / (est * 60000)} n={BAR_DOTS} pitch={PITCH * 2} />
            <span className="nfb">
              {dur(total)} of {dur(est * 60000)}
              {earlier >= 60000 && ` · +${dur(earlier)} earlier today`}
            </span>
          </div>
        )}
      </div>
    )
  }

  const last = lastEnded(ws.entries, from, now)
  if (!next && !last) return null
  const lastTitle = last ? (last.taskId && ws.tasks.find((x) => x.id === last.taskId)?.title) || last.title || "untitled" : ""
  const nq = next ? quests.get(next.questId ?? "") : undefined
  // Only worth saying when it isn't the task offered right here.
  const lastHint = last && (!next || last.taskId !== next.id) ? `Last: ${lastTitle}` : undefined
  return (
    <div className="nowline idle rise" style={{ "--c": nq?.color ?? "var(--ink-3)" } as CSSProperties}>
      <div className="nr" title={lastHint}>
        {next ? (
          <button className="nplay" onClick={() => void toggleTimer(next.id)} title={`Start the timer (S)${nq ? ` · ${nq.title}` : ""}`}>
            <span className="nic">{I.play}</span>
            <span className="nt">{next.title}</span>
            <kbd className="nkey">S</kbd>
          </button>
        ) : (
          <span className="nt quiet">Nothing up next</span>
        )}
        {last && (
          <span className="nclock">
            <DotIdle ms={now - last.end} pitch={PITCH} label={`Idle ${dur(now - last.end)}${lastHint ? `, last: ${lastTitle}` : ""}`} />
          </span>
        )}
      </div>
    </div>
  )
}
