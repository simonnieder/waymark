import { useEffect, useState } from "react"
import type { RecurrenceRule } from "../../shared/domain.ts"
import { describe } from "../../shared/recurrence.ts"
import { shortDate } from "../lib/format.ts"
import { nextOccurrences, PRESETS, type Preset, presetOf, ruleForPreset, type RuleDraft, toggleWeekday } from "../lib/repeat.ts"

const WD = ["M", "T", "W", "T", "F", "S", "S"]
const WD_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
const UNITS: Array<[RuleDraft["freq"], string, string]> = [
  ["daily", "day", "days"],
  ["weekly", "week", "weeks"],
  ["monthly", "month", "months"],
  ["yearly", "year", "years"],
]

/**
 * "Repeat: Never / Every day / …" for one task. Controlled: `value` is the draft rule and every
 * change goes to `onChange`; the task panel sends one SetRecurrence when it saves. `day` is the
 * task's day (today for a task on its later list): a new weekly repeat lands on its weekday.
 * `preview` is the rule and skipped days the server will store (see previewRule); the summary,
 * the next dates and the end date's lower bound come from it.
 */
export function RepeatEditor({
  value: draft,
  day,
  preview,
  today,
  onChange: change,
}: {
  value: RuleDraft | null
  day: string
  preview: { rule: RecurrenceRule; skipped: readonly string[] } | null
  today: string
  onChange: (next: RuleDraft | null) => void
}) {
  // Custom stays picked while its interval is still 1 (e.g. "every 1 week on Mon, Thu").
  const [custom, setCustom] = useState(presetOf(draft) === "custom")
  const key = JSON.stringify(draft)
  useEffect(() => {
    if (!draft) setCustom(false)
    else if (presetOf(draft) === "custom") setCustom(true)
  }, [key])

  const preset: Preset = custom && draft ? "custom" : presetOf(draft)
  const rule = draft ? (preview?.rule ?? null) : null
  const start = rule?.start ?? day
  const next = rule ? nextOccurrences(rule, today, 3, preview?.skipped) : []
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
              change(ruleForPreset(p, day, draft))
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
                  change(freq === "weekly" ? { ...rest, freq, weekdays: draft.weekdays?.length ? draft.weekdays : ruleForPreset("weekly", day, null)!.weekdays } : { ...rest, freq })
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
                      data-tip={WD_LONG[i]}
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
              <button type="button" role="radio" aria-checked={!draft.until} className={!draft.until ? "on" : undefined} onClick={() => change({ ...draft, until: null })}>
                Never
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!!draft.until}
                className={draft.until ? "on" : undefined}
                onClick={() => !draft.until && change({ ...draft, until: nextMonthEnd(start < today ? today : start) })}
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
