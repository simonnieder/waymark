import { useEffect, useRef, useState } from "react"
import { iosShell, isIphone, isStandalone, measure } from "../ios.ts"
import { createStore, useStore } from "../lib/createStore.ts"

/**
 * On-device screen diagnostics for the iPhone home-screen app, where there's no URL bar or devtools.
 * Turn it on with Settings → Show screen info, or by tapping the day's date heading five times. It lists
 * what iOS reports about the viewport and safe areas, and what ios.ts did with it. The text is
 * selectable and Copy puts it on the clipboard.
 */

const KEY = "waymark-screen-info"
const read = () => {
  try {
    return localStorage.getItem(KEY) === "1"
  } catch {
    return false
  }
}
const open = createStore(read())
export const useScreenInfoOpen = () => useStore(open)
export function setScreenInfo(on: boolean) {
  open.set(on)
  try {
    if (on) localStorage.setItem(KEY, "1")
    else localStorage.removeItem(KEY)
  } catch {}
}

/** Five quick taps (each within 600ms of the last) toggle the overlay. */
let taps: number[] = []
export function tapForScreenInfo() {
  const now = Date.now()
  taps = [...taps.filter((t) => now - t < 600 * 5), now].slice(-5)
  const quick = taps.length === 5 && taps.every((t, i) => i === 0 || t - taps[i - 1] < 600)
  if (quick) {
    taps = []
    setScreenInfo(!open.get())
  }
}

const px = (n: number | undefined | null) => (n == null || Number.isNaN(n) ? "–" : `${Math.round(n * 10) / 10}`)

function snapshot(): Array<[string, string]> {
  const vv = window.visualViewport
  const app = document.querySelector(".app")?.getBoundingClientRect()
  const rail = document.querySelector(".rail")?.getBoundingClientRect()
  const cs = getComputedStyle(document.documentElement)
  const dm = ["fullscreen", "standalone", "minimal-ui", "browser"].find((m) => matchMedia(`(display-mode: ${m})`).matches) ?? "?"
  const appCs = document.querySelector(".app") ? getComputedStyle(document.querySelector(".app")!) : null
  return [
    ["ios.ts", iosShell.engaged ? `engaged · ${iosShell.mode}` : "not engaged"],
    ["why", iosShell.reason],
    ["--app-h", `${px(iosShell.appH)} (fits ${iosShell.fits}, home-ind. floor ${iosShell.sabMin})`],
    ["keyboard", iosShell.keyboard ? "up" : "down"],
    ["standalone", `navigator ${String((navigator as Navigator & { standalone?: boolean }).standalone)} · display-mode ${dm} · iPhone ${isIphone()} · app ${isStandalone()}`],
    ["screen", `${screen.width}×${screen.height} @${devicePixelRatio}x · ${matchMedia("(orientation: portrait)").matches ? "portrait" : "landscape"}`],
    ["inner", `${window.innerWidth}×${window.innerHeight}`],
    ["clientH", px(document.documentElement.clientHeight)],
    ["visualVP", vv ? `${px(vv.width)}×${px(vv.height)} top ${px(vv.offsetTop)} scale ${px(vv.scale)}` : "–"],
    ["vh/lvh", `${px(measure("100vh"))} / ${px(measure("100lvh"))}`],
    ["svh/dvh", `${px(measure("100svh"))} / ${px(measure("100dvh"))}`],
    [
      "safe env",
      `t ${px(measure("env(safe-area-inset-top, 0px)"))} r ${px(measure("env(safe-area-inset-right, 0px)"))} b ${px(measure("env(safe-area-inset-bottom, 0px)"))} l ${px(measure("env(safe-area-inset-left, 0px)"))}`,
    ],
    ["safe used", appCs ? `t ${px(measure(appCs.getPropertyValue("--sa-t") || "0px"))} b ${px(measure(appCs.getPropertyValue("--sa-b") || "0px"))} · bar ${px(measure(appCs.getPropertyValue("--bar") || "0px"))}` : "–"],
    ["debug", cs.getPropertyValue("--dbg-sat") ? `?safe= ${cs.getPropertyValue("--dbg-sat")},${cs.getPropertyValue("--dbg-sab")}` : "off"],
    ["shell", app ? `top ${px(app.top)} bottom ${px(app.bottom)} h ${px(app.height)}` : "–"],
    ["tab bar", rail ? `top ${px(rail.top)} bottom ${px(rail.bottom)} h ${px(rail.height)}` : "–"],
    ["html class", document.documentElement.className || "–"],
    ["UA", navigator.userAgent],
  ]
}

export function ScreenInfo() {
  const show = useScreenInfoOpen()
  const [rows, setRows] = useState<Array<[string, string]>>([])
  const [copied, setCopied] = useState(false)
  const pre = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!show) return
    const tick = () => setRows(snapshot())
    tick()
    const id = window.setInterval(tick, 1000)
    window.addEventListener("resize", tick)
    window.visualViewport?.addEventListener("resize", tick)
    return () => {
      window.clearInterval(id)
      window.removeEventListener("resize", tick)
      window.visualViewport?.removeEventListener("resize", tick)
    }
  }, [show])
  if (!show) return null
  const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n")
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Older iOS without clipboard access: select it so the system menu can copy.
      const sel = window.getSelection()
      if (pre.current && sel) {
        sel.selectAllChildren(pre.current)
      }
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }
  return (
    <aside className="sinfo" aria-label="Screen info">
      <div className="sinfo-head">
        <span>Screen info</span>
        <button type="button" className="chip" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="chip" onClick={() => setScreenInfo(false)}>
          Close
        </button>
      </div>
      <div className="sinfo-body mono" ref={pre}>
        {rows.map(([k, v]) => (
          <div key={k} className="sinfo-row">
            <span className="k">{k}</span> <span className="v">{v}</span>
          </div>
        ))}
      </div>
    </aside>
  )
}
