import type { CSSProperties } from "react"
import type { Task, Workspace } from "../../shared/domain.ts"
import { useNow } from "../hooks/useNow.ts"
import { toggleDone, toggleTimer } from "../lib/actions.ts"
import { openDetail } from "../lib/detail.ts"
import { dayBounds, lastEnded, type QuestMap, taskLoggedMs } from "../lib/derive.ts"
import { dur } from "../lib/format.ts"
import { NO_AIM } from "../words.ts"
import { DotClock } from "./DotClock.tsx"
import { Glyph } from "./Glyph.tsx"

/** Dot pitch for the big clock: 7 rows, about 35px tall. */
const CLOCK_PITCH = 5

/**
 * Today's timer card (the first version). Idle: "Nothing running", 'Start "task"?', the time
 * since the last block ended as a dim clock, and a Start chip. Running: "Now · aim", the task,
 * a big live clock, and Stop / Done.
 */
export function NowLine({ ws, quests, next, today }: { ws: Workspace; quests: QuestMap; next: Task | undefined; today: string }) {
  const timer = ws.timer
  const now = useNow(1000)
  const t = timer ? ws.tasks.find((x) => x.id === timer.taskId) : undefined

  if (!timer || !t) {
    const [from] = dayBounds(today)
    const last = lastEnded(ws.entries, from, now)
    const idle = last ? now - last.end : 0
    // On a phone this collapses to one row (task and Start); the clock only shows while running.
    return (
      <div className={`now idle${next ? "" : " clear"}`}>
        <div className="nl">
          <div className="na">Nothing running</div>
          <div className="nt" style={{ color: "var(--ink-2)" }}>
            {next ? `Start “${next.title}”?` : "All clear."}
          </div>
        </div>
        <div className="nclock" data-tip={last ? "Since the last block ended" : undefined}>
          <DotClock ms={idle} pitch={CLOCK_PITCH} className="idle" />
        </div>
        {next && (
          <div className="nb">
            <button className="chip on" onClick={() => void toggleTimer(next.id)}>
              Start <kbd>S</kbd>
            </button>
          </div>
        )}
      </div>
    )
  }
  const q = quests.get(t.questId ?? "")
  const elapsed = now - timer.start
  const total = taskLoggedMs(ws.entries, t.id) + elapsed
  return (
    <div className="now" style={{ "--c": q?.color ?? "var(--ok)" } as CSSProperties}>
      <div className="nl">
        <div className="na">
          <span className="nglyph">
            <Glyph quest={q} size={11} />
          </span>
          {q ? q.title : NO_AIM}
        </div>
        <div className="nt" onClick={() => openDetail(t.id)}>
          {t.title}
        </div>
      </div>
      <div className="nclock" data-tip={`${dur(total)} on this task in total`}>
        <DotClock ms={elapsed} pitch={CLOCK_PITCH} />
      </div>
      <div className="nb">
        <button className="chip on" onClick={() => void toggleTimer(t.id)}>
          <i className="stopdot" />
          Stop
        </button>
        <button className="chip" onClick={() => void toggleDone(t.id)}>
          Done
        </button>
      </div>
    </div>
  )
}
