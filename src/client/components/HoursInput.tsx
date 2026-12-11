import { useEffect, useRef } from "react"
import { hoursMessage, inRange, WEEK_HOURS } from "../../shared/limits.ts"
import { toast } from "../ui.ts"

/** Keep only what an hours value can hold while typing: digits and one decimal mark. */
export const hoursChars = (v: string) => v.replace(/[^0-9.,]/g, "").replace(/([.,].*)[.,]/g, "$1").slice(0, 5)

/**
 * A small hours field that saves on blur or Enter and reverts on Escape. Empty means "none".
 * Used for the weekly target and per-aim goals, which are guides, not scores.
 */
export function HoursInput(props: {
  value: number | null
  onSave: (hours: number | null) => void
  label: string
  placeholder?: string
  allowEmpty?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  const shown = props.value ? String(props.value) : ""
  // Follow outside changes (another tab, an agent) unless the field is being edited.
  useEffect(() => {
    const el = ref.current
    if (el && document.activeElement !== el) el.value = shown
  }, [shown])
  const commit = (el: HTMLInputElement) => {
    const raw = el.value.trim().replace(",", ".")
    if (raw === "") {
      if (props.allowEmpty) {
        if (props.value) props.onSave(null)
      } else el.value = shown
      return
    }
    const v = Number(raw)
    if (!inRange(v, WEEK_HOURS)) {
      el.value = shown
      toast(hoursMessage, { tone: "error" })
      return
    }
    const next = Math.round(v * 10) / 10
    el.value = next ? String(next) : ""
    if (next !== (props.value ?? 0)) props.onSave(next === 0 && props.allowEmpty ? null : next)
  }
  return (
    <span className="hrs-in">
      <input
        ref={ref}
        type="text"
        inputMode="decimal"
        defaultValue={shown}
        placeholder={props.placeholder ?? "–"}
        aria-label={props.label}
        onFocus={(e) => e.currentTarget.select()}
        onInput={(e) => {
          const el = e.currentTarget
          const clean = hoursChars(el.value)
          if (clean !== el.value) el.value = clean
        }}
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur()
          if (e.key === "Escape") {
            e.currentTarget.value = shown
            e.stopPropagation()
            e.currentTarget.blur()
          }
        }}
      />
      <span className="u">h</span>
    </span>
  )
}
