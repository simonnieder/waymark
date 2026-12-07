import { Fragment, type ReactNode } from "react"
import { type Block, type Inline, type Item, parseBlocks } from "../lib/markdown.ts"

/** Renders task notes. Checkboxes call `onToggle` with their source line; links open in a new tab. */
export function Markdown({ text, onToggle }: { text: string; onToggle?: (line: number) => void }) {
  return <div className="md">{parseBlocks(text).map((b, i) => renderBlock(b, i, onToggle))}</div>
}

function inl(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return <Fragment key={i}>{n.v}</Fragment>
      case "b":
        return <strong key={i}>{inl(n.c)}</strong>
      case "i":
        return <em key={i}>{inl(n.c)}</em>
      case "code":
        return (
          <code key={i} className="mono">
            {n.v}
          </code>
        )
      case "a":
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
            {inl(n.c)}
          </a>
        )
    }
  })
}

const lines = (ls: Inline[][]) =>
  ls.map((l, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {inl(l)}
    </Fragment>
  ))

function item(it: Item, onToggle?: (line: number) => void) {
  const style = it.indent ? { marginLeft: it.indent * 18 } : undefined
  if (it.check === null) return <li key={it.line} style={style}>{inl(it.c)}</li>
  return (
    <li key={it.line} className={`task${it.check ? " on" : ""}`} style={style}>
      <button
        type="button"
        role="checkbox"
        aria-checked={it.check}
        className="mdcheck"
        disabled={!onToggle}
        onClick={(e) => {
          e.stopPropagation()
          onToggle?.(it.line)
        }}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 5.2 4.2 7.3 8 2.9" />
        </svg>
      </button>
      <span>{inl(it.c)}</span>
    </li>
  )
}

function renderBlock(b: Block, key: number, onToggle?: (line: number) => void) {
  switch (b.t) {
    case "h": {
      const H = (`h${b.level + 2}` as "h3" | "h4" | "h5")
      return <H key={key}>{inl(b.c)}</H>
    }
    case "p":
      return <p key={key}>{lines(b.lines)}</p>
    case "quote":
      return <blockquote key={key}>{lines(b.lines)}</blockquote>
    case "hr":
      return <hr key={key} />
    case "ul":
      return (
        <ul key={key} className={b.items.some((i) => i.check !== null) ? "has-tasks" : undefined}>
          {b.items.map((i) => item(i, onToggle))}
        </ul>
      )
    case "ol":
      return (
        <ol key={key} start={b.start}>
          {b.items.map((i) => item(i, onToggle))}
        </ol>
      )
  }
}
