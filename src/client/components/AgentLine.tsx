import { timeOfDay } from "../../shared/dates.ts"
import { activity } from "../lib/activity.ts"
import { useStore } from "../lib/createStore.ts"

/** The last change that didn't come from this tab, in one quiet line. */
export function AgentLine() {
  const a = useStore(activity)
  if (!a) return null
  return (
    <div className="foot agentline" data-tip="A change made outside this tab: an MCP agent, the API, another window, or the daily rollover">
      <span className="dot" />
      <span className="who">{a.who}</span>
      <span className="what">{a.text}</span>
      <span className="when">{timeOfDay(a.at)}</span>
    </div>
  )
}
