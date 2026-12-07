import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"
import { SERVER_INFO } from "./mcp.ts"

/**
 * stdio MCP entry for clients that can't speak Streamable HTTP. It does not
 * open the workspace itself: it forwards every request to the running Waymark
 * server's /mcp endpoint, so the HTTP server stays the only writer and the UI
 * updates live.
 */

const host = process.env.WAYMARK_HOST || "127.0.0.1"
const port = Number(process.env.WAYMARK_PORT || 5180)
const url = new URL(process.env.WAYMARK_URL || `http://${host}:${port}/mcp`)

const upstream = new Client({ name: "waymark-stdio", version: SERVER_INFO.version })
try {
  await upstream.connect(new StreamableHTTPClientTransport(url))
} catch (e) {
  process.stderr.write(
    `waymark-mcp: cannot reach the Waymark server at ${url} (${(e as Error).message}).\n` +
      `Start it first: cd apps/waymark && pnpm start (or systemctl --user start waymark).\n`,
  )
  process.exit(1)
}

const server = new Server(SERVER_INFO, {
  capabilities: { tools: {} },
  instructions: upstream.getInstructions(),
})
server.setRequestHandler(ListToolsRequestSchema, (req) => upstream.listTools(req.params))
server.setRequestHandler(CallToolRequestSchema, (req) => upstream.callTool(req.params))

await server.connect(new StdioServerTransport())
