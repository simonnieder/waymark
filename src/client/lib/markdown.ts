/**
 * A small markdown reader for task notes: headings, paragraphs, bold/italic/code,
 * links, bullet and numbered lists, `- [ ]` checklists, quotes and rules. It returns
 * a plain tree (no HTML strings), so rendering never injects markup.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "b"; c: Inline[] }
  | { t: "i"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "a"; href: string; c: Inline[] }

export interface Item {
  c: Inline[]
  /** null for a plain bullet; true/false for a checklist item. */
  check: boolean | null
  /** Source line, so a checkbox can toggle it. */
  line: number
  indent: number
}

export type Block =
  | { t: "h"; level: 1 | 2 | 3; c: Inline[] }
  | { t: "p"; lines: Inline[][] }
  | { t: "ul"; items: Item[] }
  | { t: "ol"; items: Item[]; start: number }
  | { t: "quote"; lines: Inline[][] }
  | { t: "hr" }

const CHECK = /^(\s*)[-*+]\s+\[( |x|X)\](?:\s+(.*))?$/
const BULLET = /^(\s*)[-*+]\s+(.*)$/
const ORDERED = /^(\s*)(\d{1,9})[.)]\s+(.*)$/
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const QUOTE = /^\s*>\s?(.*)$/

const indentOf = (s: string) => Math.min(3, Math.floor(s.replace(/\t/g, "  ").length / 2))

export function parseBlocks(text: string): Block[] {
  const out: Block[] = []
  let para: Inline[][] | null = null
  let list: Extract<Block, { t: "ul" | "ol" }> | null = null
  let quote: Inline[][] | null = null
  const close = () => {
    para = null
    list = null
    quote = null
  }
  text.split(/\r?\n/).forEach((raw, line) => {
    if (raw.trim() === "") return close()
    let m: RegExpExecArray | null
    if ((m = HEADING.exec(raw))) {
      close()
      out.push({ t: "h", level: Math.min(3, m[1].length) as 1 | 2 | 3, c: parseInline(m[2]) })
    } else if (RULE.test(raw)) {
      close()
      out.push({ t: "hr" })
    } else if ((m = CHECK.exec(raw))) {
      if (!list || list.t !== "ul") {
        close()
        out.push((list = { t: "ul", items: [] }))
      }
      list.items.push({ c: parseInline(m[3] ?? ""), check: m[2] !== " ", line, indent: indentOf(m[1]) })
    } else if ((m = BULLET.exec(raw))) {
      if (!list || list.t !== "ul") {
        close()
        out.push((list = { t: "ul", items: [] }))
      }
      list.items.push({ c: parseInline(m[2]), check: null, line, indent: indentOf(m[1]) })
    } else if ((m = ORDERED.exec(raw))) {
      if (!list || list.t !== "ol") {
        close()
        out.push((list = { t: "ol", items: [], start: Number(m[2]) }))
      }
      list.items.push({ c: parseInline(m[3]), check: null, line, indent: indentOf(m[1]) })
    } else if ((m = QUOTE.exec(raw))) {
      if (!quote) {
        close()
        out.push({ t: "quote", lines: (quote = []) })
      }
      quote.push(parseInline(m[1]))
    } else if (list && /^\s{2,}\S/.test(raw)) {
      // A continuation line of the last list item.
      const last = list.items[list.items.length - 1]
      last.c = [...last.c, { t: "text", v: " " }, ...parseInline(raw.trim())]
    } else {
      if (!para) {
        close()
        out.push({ t: "p", lines: (para = []) })
      }
      para.push(parseInline(raw.trim()))
    }
  })
  return out
}

const INLINE =
  /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|\*([^*\s](?:[^*]*?[^*\s])?)\*|_([^_\s](?:[^_]*?[^_\s])?)_|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>]*[^\s<>.,;:!?)\]'"])/g

/** Only web and mail links become anchors; anything else (javascript:, data:) stays text. */
export function safeHref(url: string): string | null {
  const u = url.trim()
  if (/^https?:\/\//i.test(u) || /^mailto:/i.test(u)) return u
  if (/^www\./i.test(u)) return `https://${u}`
  return null
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  let last = 0
  const text = (v: string) => {
    if (!v) return
    const prev = out[out.length - 1]
    if (prev?.t === "text") prev.v += v
    else out.push({ t: "text", v })
  }
  // A fresh regex per call: the recursion below would otherwise reset a shared lastIndex.
  const re = new RegExp(INLINE.source, "g")
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const before = s.slice(last, m.index)
    // snake_case and 2*3*4 are not emphasis.
    if ((m[5] !== undefined || m[4] !== undefined) && /\w$/.test(before)) {
      re.lastIndex = m.index + 1
      continue
    }
    text(before)
    last = m.index + m[0].length
    if (m[1] !== undefined) out.push({ t: "code", v: m[1] })
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ t: "b", c: parseInline(m[2] ?? m[3]) })
    else if (m[4] !== undefined || m[5] !== undefined) out.push({ t: "i", c: parseInline(m[4] ?? m[5]) })
    else if (m[6] !== undefined) {
      const href = safeHref(m[7])
      if (href) out.push({ t: "a", href, c: parseInline(m[6]) })
      else text(m[0])
    } else if (m[8] !== undefined) out.push({ t: "a", href: m[8], c: [{ t: "text", v: m[8] }] })
  }
  text(s.slice(last))
  return out
}

/** Flip the checkbox on one line (`- [ ]` ↔ `- [x]`). Other lines and text are untouched. */
export function toggleChecklist(text: string, line: number): string {
  const lines = text.split("\n")
  const l = lines[line]
  if (l === undefined) return text
  const m = /^(\s*[-*+]\s+\[)( |x|X)(\])/.exec(l)
  if (!m) return text
  lines[line] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}${l.slice(m[0].length)}`
  return lines.join("\n")
}

/** Done/total for checklists in a note, for a small "2/5" hint. */
export function checklistCount(text: string): { done: number; total: number } {
  let done = 0
  let total = 0
  for (const l of text.split("\n")) {
    const m = CHECK.exec(l)
    if (!m) continue
    total++
    if (m[2] !== " ") done++
  }
  return { done, total }
}
