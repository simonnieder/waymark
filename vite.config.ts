import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"

const api = `http://127.0.0.1:${process.env.WAYMARK_PORT ?? 5180}`

/** Emits dist/sw.js from src/client/sw.js, stamped with a build id and the hashed JS/CSS to precache. */
function serviceWorker(): Plugin {
  const source = new URL("./src/client/sw.js", import.meta.url)
  return {
    name: "waymark-sw",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter((f) => f.startsWith("assets/") && /\.(js|css)$/.test(f)).sort()
      const build = createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 12)
      const code = readFileSync(source, "utf8")
        .replace('"__WAYMARK_BUILD__"', JSON.stringify(build))
        .replace("__WAYMARK_PRECACHE__", JSON.stringify(files.map((f) => `/${f}`)))
      this.emitFile({ type: "asset", fileName: "sw.js", source: code })
    },
  }
}

export default defineConfig({
  root: "src/client",
  build: { outDir: "../../dist", emptyOutDir: true },
  plugins: [react(), serviceWorker()],
  server: { host: "0.0.0.0", port: 5181, proxy: { "/api/": api, "/mcp": api } },
})
