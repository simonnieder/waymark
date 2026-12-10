import { setOverlay } from "../state.ts"

/** Back to the day: the Esc hint on a desktop, a plain button on touch. */
export function BackHint({ keys = ["Esc"] }: { keys?: string[] }) {
  return (
    <button className="wesc" onClick={() => setOverlay(null)}>
      <span className="khint">
        {keys.map((k, i) => (
          <span key={k}>
            {i > 0 && " or "}
            <kbd>{k}</kbd>
          </span>
        ))}{" "}
        back to the day
      </span>
      <span className="thint">Back to the day</span>
    </button>
  )
}
