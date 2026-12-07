import type { Quest } from "../../shared/domain.ts"
import { DEFAULT_QUEST_ICON } from "../../shared/aims.ts"

/** A 5×5 LED dot-matrix glyph per aim, mirrored like an identicon and derived from its id. */
function pattern(seed: string): boolean[] {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619)
  const cells: boolean[] = []
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 5; x++) {
      const col = x < 3 ? x : 4 - x
      cells.push(((h >>> (y * 3 + col)) & 1) === 1 || (x === 2 && y === 2))
    }
  return cells
}

const cache = new Map<string, boolean[]>()

export function Glyph({ quest, size = 15 }: { quest: Quest | null | undefined; size?: number }) {
  // An aim with its own icon (an emoji or symbol picked in the aims drawer) shows that instead.
  if (quest && quest.icon && quest.icon !== DEFAULT_QUEST_ICON)
    return (
      <span className="glyph glyph-icon" style={{ width: size, height: size, fontSize: size * 0.92, color: quest.color }} aria-hidden="true">
        {quest.icon}
      </span>
    )
  const step = size / 5
  const r = step * 0.34
  let cells = quest ? cache.get(quest.id) : undefined
  if (quest && !cells) cache.set(quest.id, (cells = pattern(quest.id)))
  return (
    <svg className="glyph" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {Array.from({ length: 25 }, (_, i) => {
        const x = i % 5
        const y = Math.floor(i / 5)
        const on = cells ? cells[i] : x === 2 && y === 2
        return (
          <circle
            key={i}
            cx={(x + 0.5) * step}
            cy={(y + 0.5) * step}
            r={r}
            fill={on && quest ? quest.color : "currentColor"}
            opacity={on ? (quest ? 1 : 0.7) : 0.14}
          />
        )
      })}
    </svg>
  )
}
