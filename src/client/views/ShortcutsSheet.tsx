import { patchView, useView } from "../state.ts"
import { AIM, cap } from "../words.ts"
import { MOD_KEY } from "./CommandBar.tsx"

export const SHORTCUTS: Array<[string, string[]]> = [
  ["Search, commands, go to a date", [MOD_KEY, "K"]],
  ["Search", ["/"]],
  ["Previous or next day", ["←", "→"]],
  ["Previous or next day (vim)", ["H", "L"]],
  ["Zoom the calendar in or out", ["+", "−"]],
  ["Move between tasks", ["J", "K"]],
  ["Move task down or up", ["Shift", "J", "K"]],
  ["Complete", ["Space", "X"]],
  ["Start or stop timer", ["S"]],
  ["Push task a day later or earlier", ["Shift", "→", "←"]],
  ["Push task (vim)", ["Shift", "L", "H"]],
  ["Move task", ["M", "1–4", "L"]],
  ["Open task details", ["Enter"]],
  ["Rename task inline", ["E"]],
  ["Edit title at start or end", ["I", "A"]],
  ["Delete task", ["Del", "⌫"]],
  ["New task on this day", ["N"]],
  ["Week overview", ["W"]],
  ["Weekly review", ["R"]],
  ["Previous or next week", ["[", "]"]],
  [`${cap(AIM.many)} and later lists`, ["Shift", "A"]],
  [`Move a focused ${AIM.one} up or down`, ["Alt", "↑", "↓"]],
  ["Focus screen", ["F"]],
  ["Undo", ["Z"]],
  ["Theme", ["T"]],
  ["Settings", [","]],
]

export function ShortcutsSheet() {
  const show = useView((s) => s.keys)
  return (
    <div className={`sheetwrap${show ? " show" : ""}`} onClick={(e) => e.target === e.currentTarget && patchView({ keys: false })} aria-hidden={!show}>
      <div className="sheet" role="dialog" aria-label="Keyboard shortcuts">
        <h2>Keyboard shortcuts.</h2>
        <p>Everything here works without the mouse.</p>
        <dl>
          {SHORTCUTS.map(([d, keys]) => (
            <div key={d} className="kv">
              <dt>{d}</dt>
              <dd>
                {keys.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
