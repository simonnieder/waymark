import { useStore } from "../lib/createStore.ts"
import { dismissToast, ui } from "../ui.ts"

export function Toasts() {
  const toasts = useStore(ui, (s) => s.toasts)
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast${t.tone === "error" ? " error" : ""}`}>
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
      ))}
    </div>
  )
}
