// Tooltips. Any element with `data-tip="…"` gets one, styled like the rail's (see .tip in styles.css).
//
// One floating element for the whole app, driven by document-level listeners, so components only set an
// attribute. It shows after a short hover delay (at once while moving between tips), for keyboard focus
// too, never for touch, and hides on click, key press, scroll or when the target goes away. Placement is
// in lib/tip.ts: preferred side from the element's `--tip-side` CSS variable (default top), flipped to
// stay inside the viewport and off the target. The tip is aria-hidden: targets carry their own
// aria-label, the tip only repeats it for sighted mouse users.

import { placeTip, type TipSide } from "./lib/tip.ts"

const SHOW_DELAY = 450
/** After a tip hides, the next one shows without the delay for this long (scanning along a toolbar). */
const WARM_MS = 400
const SIDES = new Set<TipSide>(["top", "bottom", "right", "left"])

const hover = window.matchMedia("(hover: hover) and (pointer: fine)")

let tip: HTMLDivElement | null = null
let current: Element | null = null
/** The element whose show delay is running. */
let pending: Element | null = null
/** The element a click just dismissed the tip on; it stays quiet until the pointer leaves it. */
let muted: Element | null = null
let timer = 0
let watch = 0
let hiddenAt = 0

function node(): HTMLDivElement {
  if (tip?.isConnected) return tip
  tip = document.createElement("div")
  tip.className = "tip"
  tip.setAttribute("aria-hidden", "true")
  document.body.append(tip)
  return tip
}

const textOf = (el: Element) => el.getAttribute("data-tip")?.trim() ?? ""

function sideOf(el: Element): TipSide {
  const v = getComputedStyle(el).getPropertyValue("--tip-side").trim() as TipSide
  return SIDES.has(v) ? v : "top"
}

function place(el: Element) {
  const t = node()
  const text = textOf(el)
  if (!text || !el.isConnected) return hide()
  if (t.textContent !== text) t.textContent = text
  const r = el.getBoundingClientRect()
  if (r.width === 0 && r.height === 0) return hide()
  const p = placeTip(r, { width: t.offsetWidth, height: t.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, sideOf(el))
  t.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`
  t.dataset.side = p.side
}

function show(el: Element) {
  clearTimeout(timer)
  pending = null
  current = el
  const t = node()
  t.classList.remove("on")
  place(el)
  if (current !== el) return
  // Next frame, so the entrance transition runs from the new spot instead of sliding from the last one.
  requestAnimationFrame(() => current === el && t.classList.add("on"))
  clearInterval(watch)
  // Cheap guard for targets that re-render, move or unmount under a still pointer.
  watch = window.setInterval(() => current && place(current), 300)
}

function hide() {
  clearTimeout(timer)
  pending = null
  clearInterval(watch)
  if (current) hiddenAt = performance.now()
  current = null
  tip?.classList.remove("on")
}

function schedule(el: Element) {
  if (el === current || el === pending) return
  if (current) hide()
  clearTimeout(timer)
  if (performance.now() - hiddenAt < WARM_MS) return show(el)
  pending = el
  timer = window.setTimeout(() => show(el), SHOW_DELAY)
}

const tipTarget = (t: EventTarget | null) => (t instanceof Element ? t.closest("[data-tip]") : null)

document.addEventListener("pointerover", (e) => {
  if (e.pointerType !== "mouse" || !hover.matches) return
  const el = tipTarget(e.target)
  if (el === muted) return
  muted = null
  if (el && textOf(el)) schedule(el)
  else if (current || pending) hide()
})

document.addEventListener("pointerout", (e) => {
  if (e.pointerType !== "mouse") return
  const to = e.relatedTarget
  if (to instanceof Node && (current?.contains(to) || pending?.contains(to) || muted?.contains(to))) return
  if (!(to instanceof Node) || !tipTarget(to)) {
    muted = null
    hide()
  }
})

// Keyboard focus shows the tip right away; a focus that came from a click does not.
document.addEventListener("focusin", (e) => {
  const el = tipTarget(e.target)
  if (!el || el !== e.target || !textOf(el) || !hover.matches) return
  if ((el as HTMLElement).matches(":focus-visible")) show(el)
})
document.addEventListener("focusout", (e) => {
  if (current && current === e.target) hide()
})

document.addEventListener(
  "pointerdown",
  (e) => {
    muted = tipTarget(e.target)
    hide()
  },
  true,
)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" || !current?.matches(":focus-visible")) hide()
}, true)
document.addEventListener("scroll", () => hide(), true)
document.addEventListener("wheel", () => hide(), { passive: true, capture: true })
window.addEventListener("blur", () => hide())
window.addEventListener("resize", () => hide())
