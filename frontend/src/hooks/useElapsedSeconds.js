import { useEffect, useState } from 'react'

/**
 * Seconds since `startMs`, updated every second while `running` is true (0 otherwise).
 * Used to show how long a plan or report has been generating.
 *
 * @param {number} startMs Start time in milliseconds since the epoch (0 = unknown, counts from now).
 * @param {boolean} running
 * @returns {number}
 */
export function useElapsedSeconds(startMs, running) {
  const [now, setNow] = useState(() => Date.now())
  const [localStart, setLocalStart] = useState(0)

  useEffect(() => {
    if (!running) {
      setLocalStart(0)
      return undefined
    }
    setLocalStart(current => current || Date.now())
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])

  if (!running) return 0
  const start = startMs || localStart || now
  return Math.max(0, Math.round((now - start) / 1000))
}
