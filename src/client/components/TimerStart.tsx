import { useState } from "react"
import { timeOfDay } from "../../shared/dates.ts"
import { send } from "../api.ts"
import { latestAt } from "../lib/clock.ts"

/**
 * The running timer's start time. Click it to type another (HH:MM, the latest such moment that
 * has passed: today, or yesterday just after midnight). The server checks it; errors toast.
 */
export function TimerStart({ start, clock24 }: { start: number; clock24: boolean }) {
  const [editing, setEditing] = useState(false)
  if (!editing)
    return (
      <button
        className="linkish tstart"
        data-tip="Started earlier? Change the start"
        onClick={(e) => {
          e.stopPropagation()
          setEditing(true)
        }}
      >
        {timeOfDay(start, clock24)}
      </button>
    )
  const commit = (value: string) => {
    setEditing(false)
    if (!value || value === timeOfDay(start)) return
    const at = latestAt(value, Date.now())
    if (at !== null && at !== start) void send({ _tag: "SetTimerStart", start: at })
  }
  return (
    <input
      type="time"
      className="tstart-in"
      aria-label="Timer started at"
      defaultValue={timeOfDay(start)}
      autoFocus
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => commit(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === "Enter") e.currentTarget.blur()
        else if (e.key === "Escape") {
          e.currentTarget.value = ""
          setEditing(false)
        }
      }}
    />
  )
}
