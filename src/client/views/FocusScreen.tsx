import { dur } from "../lib/format.ts"
import { AIM, NO_AIM } from "../words.ts"
import type { Entry, Task, Workspace } from "../../shared/domain.ts"
import { DotClock } from "../components/DotClock.tsx"
import { GhostLine } from "../components/Ghost.tsx"
import { TimerStart } from "../components/TimerStart.tsx"
import { Glyph } from "../components/Glyph.tsx"
import { useNow } from "../hooks/useNow.ts"
import { toggleDone, toggleTimer } from "../lib/actions.ts"
import { type QuestMap, taskLoggedMs, tasksOn } from "../lib/derive.ts"
import { openDetail } from "../lib/detail.ts"
import { setOverlay, useView, view } from "../state.ts"

/** The task Focus (and S/Space on the focus screen) acts on: running, else selected, else first open today. */
export function focusTask(ws: Workspace, today: string, selId = view.get().selId): Task | undefined {
  if (ws.timer) {
    const t = ws.tasks.find((x) => x.id === ws.timer!.taskId)
    if (t) return t
  }
  const sel = selId ? ws.tasks.find((x) => x.id === selId && !x.done) : undefined
  return sel ?? tasksOn(ws, today).find((t) => !t.done)
}

export function FocusScreen({ ws, quests, entries, today }: { ws: Workspace; quests: QuestMap; entries: readonly Entry[]; today: string }) {
  const show = useView((s) => s.overlay === "focus")
  const selId = useView((s) => s.selId)
  const now = useNow(show && ws.timer ? 1000 : 30000)
  const t = show ? focusTask(ws, today, selId) : undefined
  const isRun = !!t && ws.timer?.taskId === t.id
  const q = t ? quests.get(t.questId ?? "") : undefined
  return (
    <div className={`focus${show ? " show" : ""}`} role="dialog" aria-label="Focus" aria-hidden={!show}>
      {show && (
        <>
          <button className="fesc" onClick={() => setOverlay(null)}>
            <span className="khint">
              <kbd>Esc</kbd> back
            </span>
            <span className="thint">Back</span>
          </button>
          {!t ? (
            <div className="fin">
              <div className="ft">Nothing left for today.</div>
              <div className="fsub">Add a task to today, or pull one from an {AIM.one}'s later list.</div>
            </div>
          ) : (
            <div className="fin">
              <div className="fa">
                <Glyph quest={q} size={13} />
                {q ? q.title : NO_AIM}
              </div>
              <div className="ft" role="button" tabIndex={0} data-tip="Open details" style={{ cursor: "pointer" }} onClick={() => openDetail(t.id)}>
                {t.title}
              </div>
              <div className={`fclock${isRun ? "" : " rest"}`}>
                <DotClock ms={isRun ? now - ws.timer!.start : 0} pitch={window.innerWidth < 600 ? 9 : 14} />
              </div>
              <div className="fsub">
                {isRun ? (
                  <>
                    Started <TimerStart start={ws.timer!.start} clock24={ws.settings.clock24} />, {dur(taskLoggedMs(entries, t.id))} on this task in all
                  </>
                ) : taskLoggedMs(entries, t.id) >= 60000
                    ? `${dur(taskLoggedMs(entries, t.id))} on this task so far`
                    : "No time on this task yet"}
              </div>
              <div className="facts">
                <button className="chip on" onClick={() => void toggleTimer(t.id)}>
                  {isRun ? "Stop" : "Start"} <kbd>S</kbd>
                </button>
                <button className="chip" onClick={() => void toggleDone(t.id)}>
                  Done <kbd>Space</kbd>
                </button>
              </div>
            </div>
          )}
          <div className="fghost">
            <GhostLine ws={ws} quests={quests} entries={entries} day={today} now={now} today={today} height={22} labels={false} axis={false} />
          </div>
        </>
      )}
    </div>
  )
}
