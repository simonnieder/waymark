import { useLayoutEffect, useRef, useState } from "react"
import type { Workspace } from "../../shared/domain.ts"
import { deleteTask } from "../lib/actions.ts"
import { patchView, useView } from "../state.ts"

/** Asks how much of a repeating task to delete. Normal tasks never see this; they get an Undo toast. */
export function DeleteMenu({ ws }: { ws: Workspace }) {
  const del = useView((s) => s.del)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    if (!del || !ref.current) return setPos(null)
    const r = ref.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(window.innerWidth - r.width - 8, del.x - r.width))
    let top = del.y + 6
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, del.y - r.height - 40)
    setPos({ left, top })
  }, [del])
  if (!del) return null
  const t = ws.tasks.find((x) => x.id === del.taskId)
  if (!t) return null
  const close = () => patchView({ del: null })
  const go = (scope: "this" | "future" | "all") => {
    close()
    void deleteTask(t.id, { scope })
  }
  return (
    <>
      <div className="popscrim" onClick={close} />
      <div
        className="pop"
        ref={ref}
        style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden", left: 0, top: 0 }}
        role="menu"
        aria-label="Delete repeating task"
      >
        <div className="ph">Delete repeating “{t.title.length > 24 ? `${t.title.slice(0, 23)}…` : t.title}”</div>
        <button role="menuitem" autoFocus onClick={() => go("this")}>
          Only this one
          <span className="r">1</span>
        </button>
        <button role="menuitem" onClick={() => go("future")}>
          This and later ones
          <span className="r">2</span>
        </button>
        <button role="menuitem" className="danger" onClick={() => go("all")}>
          Every repeat
          <span className="r">3</span>
        </button>
      </div>
    </>
  )
}
