import { useEffect, useState } from 'react'
import { generationState } from '../utils/generation.js'

/**
 * Live state of a generation lock (see utils/generation.js). Re-renders when a running lock
 * expires, so a run the server stopped turns into a retryable failure without a page reload.
 *
 * @param {object|undefined} lock `interview.planGeneration` or `interview.reportGeneration`.
 * @returns {ReturnType<typeof generationState>}
 */
export function useGenerationState(lock) {
  const [now, setNow] = useState(() => Date.now())
  const current = generationState(lock, now)

  useEffect(() => {
    if (current.state !== 'running' || !current.expiresAt) return undefined
    const delay = Math.max(0, current.expiresAt - Date.now()) + 1000
    const timer = window.setTimeout(() => setNow(Date.now()), delay)
    return () => window.clearTimeout(timer)
  }, [current.state, current.expiresAt])

  return current
}
