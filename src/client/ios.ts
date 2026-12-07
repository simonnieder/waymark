// iPhone home-screen app (standalone, black-translucent, viewport-fit=cover) quirks.
//
// 1. Shell height. Standalone iOS (17–26, varying by build) can make the layout viewport, which is what
//    `position: fixed; inset: 0`, `100%`, `100dvh` and innerHeight resolve against, shorter than the
//    screen, so a fixed shell stops above the home indicator and leaves a dead band under the tab bar.
//    The app always owns the whole screen there, so we size the shell ourselves (--app-h, see ios.css):
//    - page under the status bar (safe-area top > 0, the normal black-translucent case): the page starts
//      at the screen's top edge, so the shell is exactly as tall as the screen.
//    - no top inset (iOS 26.1+ regression, WebKit bug 301994, where iOS paints its own block behind the
//      status bar and starts the page below it): we can't know where the page starts on screen, so we
//      take the tallest viewport measure (innerHeight, clientHeight, 100lvh) instead of the screen.
//    Engaging only needs "iPhone + standalone"; nothing depends on the inset being reported.
// 2. Home indicator. Once the shell reaches the screen's bottom edge, the tab bar has to clear the home
//    indicator even when iOS reports a zero bottom inset, so --ios-sab-min floors it at 34px on Face ID
//    iPhones (only in the "screen" case, where we know the shell reaches that edge).
// 3. Keyboard. iOS pans the page up under the keyboard instead of resizing it, pushing the ribbon off
//    screen. While the keyboard is up we pin the shell to the visual viewport (--vv-h/--vv-top).
// 4. `?safe=59,34` fakes top/bottom safe-area insets for testing on a desktop browser (off by default;
//    it sticks for the tab session, `?safe=off` clears it).
//
// What happened and why is kept in `iosShell` for the on-device screen info overlay (ScreenInfo.tsx).

const root = document.documentElement

export interface IosShell {
  /** Whether the shell sizing is active (html.ios-pwa). */
  engaged: boolean
  /** "screen": sized from screen; "viewport": tallest viewport measure; "debug": ?safe= emulation; "off". */
  mode: "screen" | "viewport" | "debug" | "off"
  reason: string
  appH: number | null
  sabMin: number
  keyboard: boolean
  fits: number
}

export const iosShell: IosShell = { engaged: false, mode: "off", reason: "not run yet", appH: null, sabMin: 0, keyboard: false, fits: 0 }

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

/** Measures a CSS length by laying out a hidden fixed probe with it as its height. */
export function measure(css: string) {
  const probe = document.createElement("div")
  probe.style.cssText = `position:fixed;top:0;left:0;width:1px;visibility:hidden;pointer-events:none;height:${css}`
  document.body.appendChild(probe)
  const h = probe.getBoundingClientRect().height
  probe.remove()
  return h
}

export const isIphone = () => /iPhone|iPod/.test(navigator.userAgent)
export const isStandalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  matchMedia("(display-mode: standalone)").matches ||
  matchMedia("(display-mode: fullscreen)").matches

let debug = false

const screenLong = () => Math.max(screen.width, screen.height)
const portrait = () => matchMedia("(orientation: portrait)").matches
/** The screen's height in the current orientation. */
const screenH = () => (portrait() ? screenLong() : Math.min(screen.width, screen.height))
/** Tallest of the viewport measures iOS gives us; they disagree between builds. */
const viewportH = () => Math.max(window.innerHeight, root.clientHeight, measure("100lvh"), measure("100vh"))

/** The shell height for the current state, plus how it was picked. */
function shellHeight(): { h: number; mode: IosShell["mode"]; reason: string } {
  if (debug) return { h: window.innerHeight, mode: "debug", reason: "?safe= emulation: innerHeight" }
  const sat = measure("env(safe-area-inset-top, 0px)")
  if (sat > 0) return { h: Math.max(screenH(), viewportH()), mode: "screen", reason: `top inset ${sat}px: page starts at the screen edge, sized from screen` }
  return { h: viewportH(), mode: "viewport", reason: "top inset 0: iOS starts the page below the status bar, sized from the tallest viewport measure" }
}

/** When the shell reaches the screen's bottom edge on a Face ID iPhone (tall screen) in portrait, that edge belongs to the home indicator. */
const homeIndicatorMin = (mode: IosShell["mode"]) => (mode === "screen" && portrait() && screenLong() >= 812 ? 34 : 0)

function setup() {
  debug = debugInsets()
  if (!debug && !isIphone()) {
    iosShell.reason = "not an iPhone"
    return
  }
  if (!debug && !isStandalone()) {
    iosShell.reason = "iPhone, but not a home-screen app (Safari tab)"
    return
  }
  const fit = () => {
    const { h, mode, reason } = shellHeight()
    const sabMin = homeIndicatorMin(mode)
    root.classList.add("ios-pwa")
    root.style.setProperty("--app-h", `${Math.round(h)}px`)
    root.style.setProperty("--ios-sab-min", `${sabMin}px`)
    Object.assign(iosShell, { engaged: true, mode, reason, appH: Math.round(h), sabMin, fits: iosShell.fits + 1 })
  }
  fit()
  window.addEventListener("resize", fit)
  window.addEventListener("orientationchange", () => setTimeout(fit, 250))
  // iOS settles the standalone viewport late on a cold start; measure again once it has.
  window.addEventListener("load", () => setTimeout(fit, 50), { once: true })
  window.addEventListener("pageshow", () => setTimeout(fit, 50))

  const vv = window.visualViewport
  if (!vv) return
  let raf = 0
  let wasOpen = false
  const track = () => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      const full = iosShell.appH ?? window.innerHeight
      const open = full - vv.height > 120
      root.classList.toggle("kb", open)
      iosShell.keyboard = open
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
