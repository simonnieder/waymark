import type { Quest } from "../../shared/domain.ts"
import { NO_AIM } from "../words.ts"
import { Glyph } from "./Glyph.tsx"

/**
 * How a task names its aim everywhere: the aim's icon and its name, the same pair the filter
 * chips use. `bare` keeps only the icon (the name goes in the tooltip).
 */
export function AimTag({ quest, bare = false, size = 11 }: { quest: Quest | null | undefined; bare?: boolean; size?: number }) {
  const name = quest ? quest.title : NO_AIM
  return (
    <span className="aimtag" data-tip={bare ? name : undefined}>
      {quest ? <Glyph quest={quest} size={size} /> : <i className="aimtag-none" />}
      {!bare && <span className="aimtag-n">{name}</span>}
    </span>
  )
}
