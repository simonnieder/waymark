import { useEffect, useRef } from "react"
import { useStore } from "../lib/createStore.ts"
import { dismissToast, ui } from "../ui.ts"

/** How long a toast stays up. Hovering it pauses the clock. */
export const TOAST_MS = 4000

/** One toast at a time: a new one replaces the last (keyed by id, so it pops in fresh). */
export function Toasts() {
  const t = useStore(ui, (s) => s.toast)
  const left = useRef(TOAST_MS)
  const since = useRef(0)
  const timer = useRef(0)

  const run = (id: number) => {
    window.clearTimeout(timer.current)
    since.current = Date.now()
    timer.current = window.setTimeout(() => dismissToast(id), left.current)
  }
  const pause = () => {
    window.clearTimeout(timer.current)
    left.current = Math.max(800, left.current - (Date.now() - since.current))
  }

  useEffect(() => {
    if (!t) return
    left.current = TOAST_MS
    run(t.id)
    return () => window.clearTimeout(timer.current)
  }, [t?.id])

  return (
    <div className="toasts" aria-live="polite">
      {t && (
        <div key={t.id} className={`toast${t.tone === "error" ? " error" : ""}`} onMouseEnter={pause} onMouseLeave={() => run(t.id)}>
          <span>{t.message}</span>
          {t.action && (
            <button
              className="u"
              onClick={() => {
                t.action!.run()
                dismissToast(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
