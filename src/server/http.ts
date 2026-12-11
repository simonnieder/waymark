import { createReadStream, existsSync, statSync } from "node:fs"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { extname, join, normalize, resolve, sep } from "node:path"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { Cause, type Context, Effect, Exit, Fiber, Stream } from "effect"
import type { CommandResult } from "../shared/commands.ts"
import type { Workspace } from "../shared/domain.ts"
import { isDay } from "../shared/dates.ts"
import { wireTag } from "./errors.ts"
import { createMcpServer, type Services } from "./mcp.ts"
import { Planner } from "./planner.ts"

/**
 * A thin node:http adapter. Each route runs an Effect against the Planner via
 * the captured Context. We use node:http directly (instead of effect's
 * HttpRouter) because the MCP SDK's transport and SSE both want the raw
 * IncomingMessage/ServerResponse.
 */

export interface HttpOptions {
  readonly host: string
  readonly port: number
  /** Built client (vite outDir). Served with SPA fallback when it contains index.html. */
  readonly staticDir?: string
}

const HEARTBEAT = "25 seconds"
const MAX_BODY = 16_000_000 // room for a bulk ImportEntries

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body)
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" })
  res.end(text)
}

const fail = (res: ServerResponse, status: number, _tag: string, message: string) =>
  sendJson(res, status, { ok: false, error: { _tag, message } } satisfies CommandResult)

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, ko) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on("data", (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        ko(new Error("Request body too large"))
        req.destroy()
      } else chunks.push(c)
    })
    req.on("end", () => ok(Buffer.concat(chunks).toString("utf8")))
    req.on("error", ko)
  })
}

const sseEvent = (ws: Workspace) => `event: workspace\ndata: ${JSON.stringify(ws)}\n\n`

export function makeRequestHandler(context: Context.Context<Services>, options: Pick<HttpOptions, "staticDir"> = {}) {
  const runExit = Effect.runPromiseExitWith(context)
  const runFork = Effect.runForkWith(context)
  const staticRoot = options.staticDir && existsSync(join(options.staticDir, "index.html")) ? resolve(options.staticDir) : undefined

  async function workspace(url: URL, res: ServerResponse) {
    const from = url.searchParams.get("from")
    const to = url.searchParams.get("to")
    if ((from && !isDay(from)) || (to && !isDay(to)) || (!from !== !to))
      return fail(res, 400, "InvalidQuery", "from and to must both be calendar days, YYYY-MM-DD")
    const exit = await runExit(Planner.Service.use((p) => p.materialize(from ?? undefined, to ?? undefined)))
    if (Exit.isSuccess(exit)) return sendJson(res, 200, exit.value)
    return fail(res, 500, "StorageError", Cause.pretty(exit.cause))
  }

  async function command(req: IncomingMessage, res: ServerResponse) {
    let input: unknown
    try {
      input = JSON.parse(await readBody(req))
    } catch (e) {
      return fail(res, 400, "DecodeError", `Body must be a JSON command: ${(e as Error).message}`)
    }
    const exit = await runExit(Planner.Service.use((p) => p.executeUnknown(input)))
    if (Exit.isSuccess(exit)) return sendJson(res, 200, { ok: true, ...exit.value } satisfies CommandResult)
    const error = Exit.findErrorOption(exit)
    if (error._tag === "None") return fail(res, 500, "Defect", Cause.pretty(exit.cause))
    return fail(res, error.value._tag === "WorkspaceStore.StorageError" ? 500 : 400, wireTag(error.value._tag), error.value.message)
  }

  function events(req: IncomingMessage, res: ServerResponse) {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    })
    res.write("retry: 2000\n\n")
    const write = (chunk: string) => Effect.sync(() => void res.write(chunk))
    const fiber = runFork(
      Effect.scoped(
        Effect.gen(function* () {
          yield* write("event: ping\ndata: \n\n").pipe(Effect.delay(HEARTBEAT), Effect.forever, Effect.forkScoped)
          const planner = yield* Planner.Service
          const sub = yield* planner.changes // subscribe first, so nothing slips between snapshot and stream
          yield* write(sseEvent(yield* planner.workspace))
          return yield* Stream.fromSubscription(sub).pipe(Stream.runForEach((ws) => write(sseEvent(ws))))
        }),
      ),
    )
    req.on("close", () => Effect.runFork(Fiber.interrupt(fiber)))
  }

  async function mcp(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== "POST") {
      // Stateless mode: no server-initiated streams or sessions.
      res.writeHead(405, { allow: "POST", "content-type": "application/json" })
      return res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }))
    }
    let body: unknown
    try {
      body = JSON.parse(await readBody(req))
    } catch {
      res.writeHead(400, { "content-type": "application/json" })
      return res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }))
    }
    const server = createMcpServer(context)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on("close", () => {
      void transport.close()
      void server.close()
    })
    await server.connect(transport)
    await transport.handleRequest(req, res, body)
  }

  function serveStatic(url: URL, res: ServerResponse): boolean {
    if (!staticRoot) return false
    const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, "")
    let file = resolve(staticRoot, rel)
    if (file !== staticRoot && !file.startsWith(staticRoot + sep)) return false
    if (!existsSync(file) || !statSync(file).isFile()) file = join(staticRoot, "index.html") // SPA fallback
    const immutable = file.startsWith(join(staticRoot, "assets") + sep)
    res.writeHead(200, {
      "content-type": MIME[extname(file)] ?? "application/octet-stream",
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    })
    createReadStream(file).pipe(res)
    return true
  }

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost")
    const route = `${req.method} ${url.pathname}`
    try {
      if (route === "GET /api/health") {
        const exit = await runExit(Planner.Service.use((p) => p.workspace))
        return sendJson(res, 200, { ok: true, revision: Exit.isSuccess(exit) ? exit.value.revision : null })
      }
      if (route === "GET /api/workspace") return await workspace(url, res)
      if (route === "POST /api/commands") return await command(req, res)
      if (route === "GET /api/events") return events(req, res)
      if (url.pathname === "/mcp") return await mcp(req, res)
      if (url.pathname.startsWith("/api/")) return fail(res, 404, "NotFound", `No route ${route}`)
      if ((req.method === "GET" || req.method === "HEAD") && serveStatic(url, res)) return
      return fail(res, 404, "NotFound", `No route ${route}`)
    } catch (e) {
      if (!res.headersSent) fail(res, 500, "Defect", (e as Error).message)
      else res.end()
    }
  }
}

/** Start listening; the server (and open SSE streams) close when the scope closes. */
export const serveHttp = (options: HttpOptions) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<Services>()
    const handler = makeRequestHandler(context, options)
    return yield* Effect.acquireRelease(
      Effect.callback<Server, Error>((resume) => {
        const server = createServer((req, res) => void handler(req, res))
        server.once("error", (e) => resume(Effect.fail(e)))
        server.listen(options.port, options.host, () => resume(Effect.succeed(server)))
      }),
      (server) =>
        Effect.callback<void>((resume) => {
          server.closeAllConnections()
          server.close(() => resume(Effect.void))
        }),
    )
  })
