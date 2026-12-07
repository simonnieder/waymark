import { useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { label } from "../../shared/dates.ts"
import type { Workspace } from "../../shared/domain.ts"
import { send } from "../api.ts"

/**
 * "How did today go?" at the foot of a day's list, for today and past days. It saves as
 * you type (and on blur). Once written it reads as a quiet note with an Edit link.
 */
export function DayReflection({ ws, day, today }: { ws: Workspace; day: string; today: string }) {
  const saved = ws.reflections[day] ?? ""
  const [text, setText] = useState(saved)
  const [editing, setEditing] = useState(false)
  // Phone: an empty reflection is a one-line prompt until tapped (CSS keeps it open on wider screens).
  const [expanded, setExpanded] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const last = useRef(saved)
  const timer = useRef(0)
  const pending = useRef<string | null>(null)

  // Take changes from elsewhere (MCP, another tab) unless there's an unsaved draft here.
  useEffect(() => {
    setText((cur) => (cur === last.current ? saved : cur))
    last.current = saved
  }, [saved])

  const flush = () => {
    window.clearTimeout(timer.current)
    const v = pending.current
    pending.current = null
    if (v === null || v === last.current) return
    last.current = v
    void send({ _tag: "SetReflection", day, text: v })
  }
  useEffect(() => () => flush(), [day])

  if (day > today) return null
  const isToday = day === today
  const prompt = isToday ? "How did today go?" : `How did ${label.weekdayLong(day)} go?`

  if (saved.trim() && !editing) {
    return (
      <section className="refl read" aria-label="Reflection">
        <div className="lbl">
          {prompt}
          <span className="r">
            <button
              className="linkish"
              onClick={() => {
                setEditing(true)
                requestAnimationFrame(() => {
                  const el = ref.current
                  if (!el) return
                  el.focus()
                  el.setSelectionRange(el.value.length, el.value.length)
                })
              }}
            >
              Edit
            </button>
          </span>
        </div>
        <p className="refl-text" onDoubleClick={() => setEditing(true)}>
          {saved}
        </p>
      </section>
    )
  }

  const collapsed = !text && !editing && !expanded
  return (
    <section className={`refl${collapsed ? " collapsed" : ""}`} aria-label="Reflection">
      {collapsed && (
        <button
          type="button"
          className="refl-open"
          onClick={() => {
            // Synchronously, so iOS still counts the focus as part of the tap and raises the keyboard.
            flushSync(() => setExpanded(true))
            ref.current?.focus()
          }}
        >
          {prompt}
        </button>
      )}
      <textarea
        ref={ref}
        className="refl-input"
        rows={2}
        placeholder={prompt}
        aria-label={prompt}
        value={text}
        onChange={(e) => {
          const v = e.currentTarget.value
          setText(v)
          pending.current = v
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(flush, 900)
        }}
        onBlur={(e) => {
          flush()
          setEditing(false)
          if (!e.currentTarget.value.trim()) setExpanded(false)
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
      />
      {editing || text ? <div className="refl-hint">Saves as you type</div> : null}
    </section>
  )
}
