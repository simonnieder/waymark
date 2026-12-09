import type { Workspace } from "../../src/shared/domain.ts"

export function serverAddress(input: string) {
  const value = input.trim()
  if (!value) return ""
  const url = new URL(value)
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Enter an HTTPS server URL, with no path.")
  }
  return url.origin
}

export function workspaceSnapshot(value: unknown): Workspace {
  const ws = value as Workspace | null
  if (!ws || !Number.isSafeInteger(ws.revision) || !Array.isArray(ws.tasks) || !Array.isArray(ws.entries) ||
      !Array.isArray(ws.quests) || !ws.settings || ws.timer === undefined) {
    throw new Error("The server did not return a Waymark workspace.")
  }
  return ws
}

export function eventFrames(buffer: string) {
  const frames = buffer.split(/\r?\n\r?\n/)
  const rest = frames.pop() ?? ""
  const events = frames.map((frame) => {
    const lines = frame.split(/\r?\n/)
    return {
      name: lines.find((line) => line.startsWith("event:"))?.slice(6).trim(),
      data: lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n"),
    }
  })
  return { events, rest }
}
