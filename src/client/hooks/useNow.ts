import { useEffect, useState } from "react"

/** Current epoch ms, re-rendering every `every` ms. */
export function useNow(every = 30000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const id = window.setInterval(() => setNow(Date.now()), every)
    return () => window.clearInterval(id)
  }, [every])
  return now
}
