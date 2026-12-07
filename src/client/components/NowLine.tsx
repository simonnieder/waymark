import type { CSSProperties } from "react"
import type { Task, Workspace } from "../../shared/domain.ts"
import { useNow } from "../hooks/useNow.ts"
import { toggleDone, toggleTimer } from "../lib/actions.ts"
import { openDetail } from "../lib/detail.ts"
import { dayBounds, lastEnded, msBetween, type QuestMap, taskLoggedMs } from "../lib/derive.ts"
import { dur } from "../lib/format.ts"
import { NO_AIM } from "../words.ts"
import { DotBar, DotClock, DotIdle } from "./DotClock.tsx"
import { Glyph } from "./Glyph.tsx"
import { I } from "./TaskRow.tsx"

/** Dots in the progress row toward an estimate. */
const BAR_DOTS = 24

const ago = (ms: number) => (ms < 60000 ? "stopped just now" : `stopped ${dur(ms)} ago`)

/**
 * Today's timer as one quiet line under the day summary (no card). Idle: the suggested next
 * task with a start button, and a dim counter of time since the last block ended. Running: the
 * task, a live LED clock, Stop, and progress dots when the task has an estimate.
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
          <span className="ic">
            <span className="pulse" />
          </span>
          <span className="ntx">
            <span className="nt" role="button" tabIndex={0} title="Open details" onClick={() => openDetail(t.id)}>
              {t.title}
            </span>
            <span className="nmeta">
              {q ? q.title : NO_AIM} · {earlier >= 60000 ? `+${dur(earlier)} earlier today` : "first session today"}
            </span>
          </span>
          <span className="nclock" title={`${dur(total)} on this task in total`}>
            <DotClock ms={elapsed} pitch={4} />
          </span>
          <button className="chip nstop" onClick={() => void toggleTimer(t.id)}>
            <i className="stopdot" />
            Stop <kbd>S</kbd>
          </button>
          <button className="chip ndone" onClick={() => void toggleDone(t.id)}>
            Done
          </button>
        </div>
        {est !== null && (
          <div className="nr2" title={`Estimate ${dur(est * 60000)}`}>
            <DotBar frac={total / (est * 60000)} n={BAR_DOTS} pitch={4} />
            <span className="nfb">
              {dur(total)} of {dur(est * 60000)}
            </span>
          </div>
        )}
      </div>
    )
  }

  const last = lastEnded(ws.entries, from, now)
  const lastTitle = last ? ((last.taskId && ws.tasks.find((x) => x.id === last.taskId)?.title) || last.title || "untitled") : ""
  const nq = next ? quests.get(next.questId ?? "") : undefined
  const nextLast = next ? lastEnded(ws.entries, from, now, next.id) : undefined
  return (
    <div className="nowline idle rise" style={{ "--c": nq?.color ?? "var(--ink-3)" } as CSSProperties}>
      {next && (
        <div className="nr">
          <button className="nplay" onClick={() => void toggleTimer(next.id)} title="Start the timer (S)">
            <span className="ic">{I.play}</span>
            <span className="nt">{next.title}</span>
          </button>
          <span className="nmeta">
            <Glyph quest={nq} size={11} />
            <span className="naim">{nq ? nq.title : NO_AIM}</span>
            {nextLast && (
              <span className="nago">
                <span className="nsep">· </span>
                {ago(now - nextLast.end)}
              </span>
            )}
          </span>
          <kbd className="nkey">S</kbd>
        </div>
      )}
      <div className="nidle">
        {last ? (
          <>
            <DotIdle ms={now - last.end} pitch={3} />
            <span className="tx">
              idle · last: <b>{lastTitle}</b>
            </span>
          </>
        ) : (
          <span className="tx">Nothing logged yet today</span>
        )}
      </div>
    </div>
  )
}
