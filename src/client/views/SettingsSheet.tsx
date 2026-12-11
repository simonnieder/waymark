import { type CSSProperties, useEffect } from "react"
import { Glyph } from "../components/Glyph.tsx"
import { minuteLabel } from "../../shared/dates.ts"
import { DAY_START_HOUR } from "../../shared/limits.ts"
import type { Settings, Workspace } from "../../shared/domain.ts"
import { send } from "../api.ts"
import { HoursInput } from "../components/HoursInput.tsx"
import { setScreenInfo, useScreenInfoOpen } from "../components/ScreenInfo.tsx"
import { createStore, useStore } from "../lib/createStore.ts"
import { activeQuests } from "../lib/derive.ts"
import { AIM, cap } from "../words.ts"
import "../settings.css"

/** Settings: a small sheet that saves every change at once. Opened from the rail gear or ",". */

const open = createStore(false)
export const useSettingsOpen = () => useStore(open)
export const toggleSettings = (next = !open.get()) => open.set(next)

const save = (patch: Partial<Settings>) => void send({ _tag: "UpdateSettings", patch })

function Seg<T extends string | boolean>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <span className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={v === value} className={v === value ? "on" : undefined} onClick={() => v !== value && onChange(v)}>
          {text}
        </button>
      ))}
    </span>
  )
}

export function SettingsSheet({ ws }: { ws: Workspace }) {
  const show = useSettingsOpen()
  const st = ws.settings
  const aims = activeQuests(ws)
  const screenInfo = useScreenInfoOpen()

  // Esc closes, ahead of the app's own Escape handling (which would close the view underneath).
  useEffect(() => {
    if (!show) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.stopImmediatePropagation()
      e.preventDefault()
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      toggleSettings(false)
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [show])

  return (
    <div className={`sheetwrap${show ? " show" : ""}`} onClick={(e) => e.target === e.currentTarget && toggleSettings(false)} aria-hidden={!show}>
      <div className="sheet settings" role="dialog" aria-label="Settings">
        <h2>Settings.</h2>
        <p>Changes save as you make them.</p>

        <section className="set-sec">
          <h3>Time</h3>
          <div className="set-row">
            <label htmlFor="set-target">
              Weekly target
              <small>Hours on {AIM.many} per week. A guide, not a score.</small>
            </label>
            <HoursInput value={st.weeklyTargetHours || null} label="Weekly target in hours" placeholder="0" onSave={(h) => save({ weeklyTargetHours: h ?? 0 })} allowEmpty />
          </div>
          <div className="set-row stack">
            <span className="set-l">
              {cap(AIM.one)} goals
              <small>Optional hours per week for each {AIM.one}. Leave empty for none.</small>
            </span>
            {aims.length ? (
              <div className="set-goals">
                {aims.map((q) => (
                  <div key={q.id} className="set-goal">
                    <Glyph quest={q} size={11} />
                    <span className="nm">{q.title}</span>
                    <HoursInput
                      value={q.weeklyGoalHours ?? null}
                      label={`Weekly goal for ${q.title}, in hours`}
                      allowEmpty
                      onSave={(h) => void send({ _tag: "UpdateQuest", id: q.id, weeklyGoalHours: h })}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="set-empty">No active {AIM.many} yet.</div>
            )}
          </div>
        </section>

        <section className="set-sec">
          <h3>Look</h3>
          <div className="set-row">
            <span className="set-l">Theme</span>
            <Seg label="Theme" value={st.theme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} onChange={(theme) => save({ theme })} />
          </div>
          <div className="set-row">
            <span className="set-l">Clock</span>
            <Seg label="Clock" value={st.clock24} options={[[true, "24-hour"], [false, "12-hour"]]} onChange={(clock24) => save({ clock24 })} />
          </div>
        </section>

        <section className="set-sec">
          <h3>Days</h3>
          <div className="set-row">
            <span className="set-l">New tasks go</span>
            <Seg label="New tasks go" value={st.newTaskPosition} options={[["top", "On top"], ["bottom", "At the bottom"]]} onChange={(newTaskPosition) => save({ newTaskPosition })} />
          </div>
          <div className="set-row">
            <label htmlFor="set-daystart">
              Calendar starts at
              <small>First hour on the day calendar.</small>
            </label>
            <select id="set-daystart" className="set-select" value={st.dayStartHour} onChange={(e) => save({ dayStartHour: Number(e.currentTarget.value) })}>
              {Array.from({ length: DAY_START_HOUR.max - DAY_START_HOUR.min + 1 }, (_, i) => DAY_START_HOUR.min + i).map((h) => (
                <option key={h} value={h}>
                  {minuteLabel(h * 60, st.clock24)}
                </option>
              ))}
            </select>
          </div>
        </section>

        <section className="set-sec">
          <h3>This device</h3>
          <div className="set-row">
            <span className="set-l">
              Screen info
              <small>Viewport and safe-area numbers, for fixing layout on this phone.</small>
            </span>
            <Seg label="Screen info" value={screenInfo} options={[[false, "Off"], [true, "Show"]]} onChange={setScreenInfo} />
          </div>
        </section>
        <div className="set-foot">
          <kbd>,</kbd> opens settings · <kbd>Esc</kbd> closes
        </div>
      </div>
    </div>
  )
}
