// Waymark service worker. Emitted to dist/sw.js by the vite plugin in vite.config.ts,
// which fills in the build id and the hashed shell assets. Each build changes this
// file, so the browser installs the new worker and old caches get dropped.
//
// Scope of interception, on purpose narrow:
//   navigations  -> network first, cached index.html when offline
//   /assets/*    -> cache first (hashed, immutable)
//   everything else, and all of /api/* (SSE included) and /mcp -> not touched

const BUILD = "__WAYMARK_BUILD__"
const PRECACHE = __WAYMARK_PRECACHE__
const CACHE = `waymark-${BUILD}`
const SHELL = "/index.html"

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      await cache.addAll([new Request("/", { cache: "reload" }), ...PRECACHE])
      // Store the shell under one key so any SPA route can fall back to it.
      const shell = await cache.match("/")
      if (shell) await cache.put(SHELL, shell)
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith("waymark-") && key !== CACHE) await caches.delete(key)
      await self.clients.claim()
    })(),
  )
})

const bypass = (url) => url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")

self.addEventListener("fetch", (event) => {
  const req = event.request
  if (req.method !== "GET") return
  const url = new URL(req.url)
  if (bypass(url) || req.headers.get("accept")?.includes("text/event-stream")) return

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req)
          if (res.ok) {
            const cache = await caches.open(CACHE)
            await cache.put(SHELL, res.clone())
          }
          return res
        } catch {
          return (await caches.match(SHELL, { cacheName: CACHE })) ?? Response.error()
        }
      })(),
    )
    return
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE)
        const hit = await cache.match(req)
        if (hit) return hit
        const res = await fetch(req)
        if (res.ok) await cache.put(req, res.clone())
        return res
      })(),
    )
  }
})
