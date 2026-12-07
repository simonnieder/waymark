import { useEffect, useRef } from "react"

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
    if (!Number.isFinite(v) || v < 0 || v > 168) {
      el.value = shown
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
