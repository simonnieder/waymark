import { useEffect, useRef, useState } from "react"
import type { Task, Workspace } from "../../shared/domain.ts"
import { describe } from "../../shared/recurrence.ts"
import { send, undo } from "../api.ts"
import { shortDate } from "../lib/format.ts"
import { draftOf, nextOccurrences, PRESETS, type Preset, presetOf, ruleForPreset, type RuleDraft, sameDraft, toggleWeekday } from "../lib/repeat.ts"
import { toast } from "../ui.ts"

const WD = ["M", "T", "W", "T", "F", "S", "S"]
const WD_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
const UNITS: Array<[RuleDraft["freq"], string, string]> = [
  ["daily", "day", "days"],
  ["weekly", "week", "weeks"],
  ["monthly", "month", "months"],
  ["yearly", "year", "years"],
]

/**
 * "Repeat: Never / Every day / …" for one task. Each change is one SetRecurrence; the
 * server starts the series on the task's day (today for a task on its later list).
 */
export function RepeatEditor({ ws, task, today }: { ws: Workspace; task: Task; today: string }) {
  const series = task.seriesId ? ws.series.find((s) => s.id === task.seriesId) : undefined
  const saved: RuleDraft | null = series ? draftOf(series.rule) : null
  const [draft, setDraft] = useState<RuleDraft | null>(saved)
  // Custom stays picked while its interval is still 1 (e.g. "every 1 week on Mon, Thu").
  const [custom, setCustom] = useState(presetOf(saved) === "custom")
  const timer = useRef(0)
  const savedKey = JSON.stringify(saved)
  useEffect(() => {
    window.clearTimeout(timer.current)
    setDraft(saved)
    if (!saved) setCustom(false)
    else if (presetOf(saved) === "custom") setCustom(true)
  }, [savedKey, task.id])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const start = task.day ?? today
  const commit = async (next: RuleDraft | null) => {
    window.clearTimeout(timer.current)
    if (sameDraft(next, saved)) return
    const r = await send({ _tag: "SetRecurrence", taskId: task.id, rule: next ? { ...draftOf(next) } : null })
    if (r.ok && !next) toast("Stopped repeating. Later copies are gone.", { action: { label: "Undo", run: () => void undo() } })
  }
  const change = (next: RuleDraft | null, now = false) => {
    setDraft(next)
    window.clearTimeout(timer.current)
    if (now) void commit(next)
    else timer.current = window.setTimeout(() => void commit(next), 600)
  }

  const preset: Preset = custom && draft ? "custom" : presetOf(draft)
  const rule = draft ? { ...draftOf(draft), start } : null
  const next = rule ? nextOccurrences(rule, start < today ? today : start, 3) : []
  const showDays = draft?.freq === "weekly" && preset !== "weekdays"
  const unit = UNITS.find((u) => u[0] === draft?.freq) ?? UNITS[0]

  return (
    <div className="rep-ed">
      <div className="td-row">
        <span className="td-k">Repeat</span>
        <span className="td-v">
          <select
            className="td-select"
            aria-label="Repeat"
            value={preset}
            onChange={(e) => {
              const p = e.currentTarget.value as Preset
              setCustom(p === "custom")
              change(ruleForPreset(p, start, draft), true)
            }}
          >
            {PRESETS.map(([p, l]) => (
              <option key={p} value={p}>
                {l}
              </option>
            ))}
          </select>
        </span>
      </div>
      {draft && (
        <div className="rep-more">
          {preset === "custom" && (
            <div className="rep-line">
              <span className="rep-w">Every</span>
              <input
                className="td-num mono"
                type="number"
                min={1}
                max={99}
                aria-label="Interval"
                value={draft.interval}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(99, Math.floor(Number(e.currentTarget.value) || 1)))
                  change({ ...draft, interval: n })
                }}
              />
              <select
                className="td-select"
                aria-label="Unit"
                value={draft.freq}
                onChange={(e) => {
                  const freq = e.currentTarget.value as RuleDraft["freq"]
                  const { weekdays: _w, ...rest } = draft
                  change(freq === "weekly" ? { ...rest, freq, weekdays: draft.weekdays?.length ? draft.weekdays : ruleForPreset("weekly", start, null)!.weekdays } : { ...rest, freq }, true)
                }}
              >
                {UNITS.map(([f, one, many]) => (
                  <option key={f} value={f}>
                    {draft.interval === 1 ? one : many}
                  </option>
                ))}
              </select>
            </div>
          )}
          {showDays && (
            <div className="rep-line">
              <span className="rep-w">On</span>
              <span className="rep-days" role="group" aria-label="Weekdays">
                {WD.map((l, i) => {
                  const on = draft.weekdays?.includes(i) ?? false
                  return (
                    <button
                      key={i}
                      type="button"
                      className={on ? "on" : undefined}
                      aria-pressed={on}
                      aria-label={WD_LONG[i]}
                      title={WD_LONG[i]}
                      onClick={() => change({ ...draft, weekdays: toggleWeekday(draft.weekdays ?? [], i) })}
                    >
                      {l}
                    </button>
                  )
                })}
              </span>
            </div>
          )}
          <div className="rep-line">
            <span className="rep-w">Ends</span>
            <span className="seg td-seg" role="radiogroup" aria-label="Ends">
              <button type="button" role="radio" aria-checked={!draft.until} className={!draft.until ? "on" : undefined} onClick={() => change({ ...draft, until: null }, true)}>
                Never
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!!draft.until}
                className={draft.until ? "on" : undefined}
                onClick={() => !draft.until && change({ ...draft, until: nextMonthEnd(start) }, true)}
              >
                On a date
              </button>
            </span>
            {draft.until && (
              <input
                className="td-date mono"
                type="date"
                aria-label="Last day"
                min={start}
                value={draft.until}
                onChange={(e) => e.currentTarget.value && e.currentTarget.value >= start && change({ ...draft, until: e.currentTarget.value })}
              />
            )}
          </div>
          <div className="rep-sum">
            <span className="rep-desc">{describe(rule)}.</span>{" "}
            {next.length ? (
              <span className="rep-next">
                Next: {next.map((d) => (d === today ? "today" : shortDate(d))).join(", ")}
              </span>
            ) : (
              <span className="rep-next">No more repeats after the end date.</span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** A sensible first end date: the last day of next month. */
function nextMonthEnd(day: string): string {
  const [y, m] = day.split("-").map(Number)
  const d = new Date(y, m + 1, 0)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
