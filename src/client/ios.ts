// iPhone home-screen app (standalone, black-translucent, viewport-fit=cover) quirks.
//
// 1. Shell height. In standalone mode iOS sizes the initial containing block (what `position: fixed;
//    inset: 0`, `100%`, `100dvh` and innerHeight resolve against) shorter than the screen, so a fixed
//    shell stops well above the home indicator and leaves a dead band under the tab bar. The app always
//    owns the whole screen there, so we size the shell from `screen` instead (--app-h, see ios.css).
// 2. Keyboard. iOS pans the page up under the keyboard instead of resizing it, pushing the ribbon off
//    screen. While the keyboard is up we pin the shell to the visual viewport (--vv-h/--vv-top).
// 3. `?safe=59,34` fakes top/bottom safe-area insets for testing on a desktop browser (off by default;
//    it sticks for the tab session, `?safe=off` clears it).

const root = document.documentElement

/** Fakes insets and forces the iOS shell path, so it can be exercised in a desktop browser. */
function debugInsets() {
  let raw: string | null = null
  try {
    raw = new URLSearchParams(location.search).get("safe") ?? sessionStorage.getItem("waymark-safe")
    if (raw === "off") sessionStorage.removeItem("waymark-safe")
    else if (raw !== null) sessionStorage.setItem("waymark-safe", raw)
  } catch {}
  if (raw === "off") return false
  if (!raw) return false
  const [t = 0, b = 0] = raw.split(",").map((n) => Number(n) || 0)
  root.style.setProperty("--dbg-sat", `${t}px`)
  root.style.setProperty("--dbg-sab", `${b}px`)
  return true
}

/** Top inset as the page sees it. Zero means the page doesn't run under the status bar, so leave sizing alone. */
function safeTop() {
  const probe = document.createElement("div")
  probe.style.cssText = "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;height:env(safe-area-inset-top,0px)"
  document.body.appendChild(probe)
  const h = probe.getBoundingClientRect().height
  probe.remove()
  return h
}

function iosStandalone() {
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
  // iPad web apps can live in resizable windows; only the iPhone is always full screen.
  return standalone && /iPhone|iPod/.test(navigator.userAgent)
}

let debug = false

function fullScreenHeight() {
  if (debug) return window.innerHeight
  const portrait = matchMedia("(orientation: portrait)").matches
  const s = portrait ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height)
  return Math.max(s, window.innerHeight)
}

function setup() {
  debug = debugInsets()
  if (!iosStandalone() && !debug) return
  const fit = () => {
    if (!debug && safeTop() <= 0) {
      root.classList.remove("ios-pwa")
      return
    }
    root.classList.add("ios-pwa")
    root.style.setProperty("--app-h", `${fullScreenHeight()}px`)
  }
  fit()
  window.addEventListener("resize", fit)
  window.addEventListener("orientationchange", () => setTimeout(fit, 250))

  const vv = window.visualViewport
  if (!vv) return
  let raf = 0
  let wasOpen = false
  const track = () => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      const full = fullScreenHeight()
      const open = full - vv.height > 120
      root.classList.toggle("kb", open)
      if (open) {
        root.style.setProperty("--vv-h", `${vv.height}px`)
        root.style.setProperty("--vv-top", `${vv.offsetTop}px`)
        // Once per opening: bring the field into the middle of its (now shorter) pane.
        const el = document.activeElement as HTMLElement | null
        if (!wasOpen && el?.matches?.("input, textarea, [contenteditable]")) el.scrollIntoView({ block: "center" })
      }
      wasOpen = open
    })
  }
  vv.addEventListener("resize", track)
  vv.addEventListener("scroll", track)
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setup, { once: true })
else setup()
