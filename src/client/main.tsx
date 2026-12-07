import "@fontsource-variable/inter"
import "@fontsource-variable/jetbrains-mono"
import "./styles.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { start } from "./api.ts"
import { App, ErrorBoundary } from "./App.tsx"
// Last, so its phone and iPhone rules win over every view's sheet.
import "./ios.css"
import "./ios.ts"
import "./tip.ts"

start()
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

// Installable app + offline shell. Dev (vite) never registers, so HMR stays untouched.
if (import.meta.env.PROD && "serviceWorker" in navigator)
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch((e) => console.warn("Service worker failed", e)))
