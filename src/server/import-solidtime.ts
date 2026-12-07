/**
 * Import logged time from Solidtime into the running Waymark server.
 *
 *   pnpm import:solidtime --dry-run   # fetch and print what would happen
 *   pnpm import:solidtime             # send it as one ImportEntries command (one undo step)
 *
 * Projects become quests (by name, keeping their colour). Time entries become entries titled
 * with their task name, or their description. Re-running skips what is already imported
 * (source "solidtime" + the Solidtime entry id), and entries that would overlap existing
 * logged time are reported and left out.
 *
 * Credentials are read at runtime and never printed: SOLIDTIME_URL / SOLIDTIME_TOKEN, or the
 * files `waybar-api-url` and `waybar-api-token` in $SOLIDTIME_CONFIG_DIR (default
 * ~/.config/solidtime, the same place the momentum agent reads them from).
 */
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { CommandResult } from "../shared/commands.ts"
import type { Workspace } from "../shared/domain.ts"
import { type ImportEntry, type ImportQuest, planImport } from "../shared/entries.ts"

const SOURCE = "solidtime"
type Row = Record<string, unknown>
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v)

async function config() {
  const dir = process.env.SOLIDTIME_CONFIG_DIR || join(homedir(), ".config", "solidtime")
  const read = (name: string) => readFile(join(dir, name), "utf8").then((s) => s.trim(), () => "")
  const url = process.env.SOLIDTIME_URL || (await read("waybar-api-url"))
  const token = process.env.SOLIDTIME_TOKEN || (await read("waybar-api-token"))
  if (!url || !token) throw new Error(`No Solidtime credentials: set SOLIDTIME_URL and SOLIDTIME_TOKEN, or put them in ${dir}`)
  const root = new URL(url.replace(/\/+$/, "") + "/")
  if (!root.pathname.endsWith("/api/")) root.pathname += "api/"
  return { root, token }
}

async function solidtime() {
  const { root, token } = await config()
  const get = async (path: string, params: Record<string, string>): Promise<Row> => {
    const url = new URL(path, root)
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } })
    if (!res.ok) throw new Error(`Solidtime ${path.split("/").slice(-1)[0]}: HTTP ${res.status}`)
    const body: unknown = await res.json()
    if (!isRow(body) || !Array.isArray(body.data)) throw new Error("Unexpected Solidtime response")
    return body
  }
  const pages = async (path: string, params: Record<string, string> = {}) => {
    const rows: Row[] = []
    for (let page = 1; page <= 2000; page++) {
      const r = await get(path, { ...params, page: String(page) })
      rows.push(...(r.data as Row[]))
      const last = isRow(r.meta) && typeof r.meta.last_page === "number" ? r.meta.last_page : 1
      if (page >= last || (r.data as Row[]).length === 0) return rows
    }
    throw new Error("Too many Solidtime pages")
  }

  const quests: ImportQuest[] = []
  const entries: ImportEntry[] = []
  let running = 0
  let breaks = 0
  for (const m of await pages("v1/users/me/memberships")) {
    if (!isRow(m.organization) || typeof m.organization.id !== "string" || typeof m.id !== "string") continue
    const org = m.organization.id
    const base = `v1/organizations/${encodeURIComponent(org)}`
    const [projects, tasks, rows] = await Promise.all([
      pages(`${base}/projects`, { archived: "all" }),
      pages(`${base}/tasks`, { done: "all" }),
      pages(`${base}/time-entries`, { member_id: m.id, limit: "500" }),
    ])
    const projectById = new Map(projects.map((p) => [p.id, p]))
    const taskName = new Map(tasks.map((t) => [t.id, typeof t.name === "string" ? t.name : ""]))
    for (const p of projects)
      if (typeof p.name === "string") quests.push({ title: p.name }) // Waymark picks its own palette colour, not Solidtime's
    for (const r of rows) {
      if (r.end == null) {
        running++
        continue
      }
      const project = projectById.get(r.project_id)
      const desc = typeof r.description === "string" ? r.description.trim() : ""
      const title = taskName.get(r.task_id) || desc || (typeof project?.name === "string" ? project.name : "")
      // No project, task or description = a break timer in Simon's Solidtime use. Not work, so not imported.
      if (!title) {
        breaks++
        continue
      }
      entries.push({
        externalId: `${org}/${String(r.id)}`,
        quest: typeof project?.name === "string" ? project.name : null,
        title,
        start: Date.parse(String(r.start)),
        end: Date.parse(String(r.end)),
      })
    }
  }
  return { quests, entries, running, breaks }
}

const waymark = (process.env.WAYMARK_URL ?? `http://127.0.0.1:${process.env.WAYMARK_PORT ?? 5180}`).replace(/\/mcp$/, "").replace(/\/+$/, "")
const fmt = (ms: number) => new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
const hours = (list: readonly { start: number; end: number }[]) => (list.reduce((s, e) => s + e.end - e.start, 0) / 3_600_000).toFixed(1)

async function main() {
  const dry = process.argv.includes("--dry-run")
  const { quests, entries, running, breaks } = await solidtime()
  const res = await fetch(`${waymark}/api/workspace`)
  if (!res.ok) throw new Error(`Waymark isn't reachable at ${waymark} (HTTP ${res.status})`)
  const ws = (await res.json()) as Workspace
  const plan = planImport(ws, SOURCE, quests, entries, Date.now())

  const span = entries.length ? `${fmt(Math.min(...entries.map((e) => e.start)))} – ${fmt(Math.max(...entries.map((e) => e.end)))}` : "none"
  console.log(`Solidtime: ${entries.length} finished entries (${hours(entries)} h), ${running} running (skipped), ${breaks} untitled breaks (skipped), ${quests.length} projects. Range: ${span}.`)
  console.log(`New aims: ${plan.newQuests.length}${plan.newQuests.length ? ` (${plan.newQuests.map((q) => q.title).join(", ")})` : ""}`)
  console.log(`To import: ${plan.add.length} entries (${hours(plan.add)} h)`)
  console.log(`Already imported: ${plan.duplicates}`)
  console.log(`Invalid: ${plan.invalid.length}`)
  for (const i of plan.invalid.slice(0, 10)) console.log(`  - ${fmt(i.entry.start)} “${i.entry.title}”: ${i.reason}`)
  console.log(`Overlap conflicts (left out): ${plan.conflicts.length}`)
  for (const c of plan.conflicts.slice(0, 20))
    console.log(`  - ${fmt(c.entry.start)}–${new Date(c.entry.end).toTimeString().slice(0, 5)} “${c.entry.title}” overlaps “${c.with.title}” (${fmt(c.with.start)})`)
  if (plan.conflicts.length > 20) console.log(`  … and ${plan.conflicts.length - 20} more`)

  if (dry) return console.log("Dry run: nothing sent.")
  if (!plan.add.length && !plan.newQuests.length) return console.log("Nothing new to import.")
  const r = await fetch(`${waymark}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ _tag: "ImportEntries", source: SOURCE, quests, entries }),
  })
  const result = (await r.json()) as CommandResult
  if (!result.ok) throw new Error(`Import failed: ${result.error.message}`)
  const after = (await (await fetch(`${waymark}/api/workspace`)).json()) as Workspace
  const total = after.entries.filter((e) => e.source === SOURCE).length
  console.log(`Imported. Revision ${result.revision}; ${total} Solidtime entries in Waymark now. One Undo reverts this import.`)
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e))
  process.exit(1)
})
