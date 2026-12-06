/**
 * Reads the generation locks the backend writes on interview documents (`planGeneration`,
 * `reportGeneration`). The rules mirror functions/src/lib/generationLock.js.
 *
 * A lock is `{ status: 'running' | 'failed', stage?, runId, startedAt, expiresAt, message? }`.
 * A `running` lock past its `expiresAt` means the server run was stopped (timeout, crash or
 * redeploy) before it could record a result; it is shown as a failed attempt so the user can retry.
 */

// Locks written before `expiresAt` existed count as stopped this long after `startedAt`.
const LEGACY_LOCK_MS = 16 * 60 * 1000

/** Shown when a run stopped without recording a result. */
export const STOPPED_MESSAGE = 'The server stopped before it finished. Please try again.'

/** Milliseconds since the epoch for a Firestore Timestamp, Date or number; 0 otherwise. */
export function toMillis(value) {
  if (!value) return 0
  if (typeof value === 'number') return value
  if (typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return 0
}

/** When a `running` lock stops counting as running, in ms since the epoch (0 = unknown). */
export function lockExpiry(lock) {
  const expiresAt = toMillis(lock?.expiresAt)
  if (expiresAt) return expiresAt
  const startedAt = toMillis(lock?.startedAt)
  return startedAt ? startedAt + LEGACY_LOCK_MS : 0
}

/**
 * Current state of a generation lock.
 *
 * @param {object|undefined} lock The lock object from the interview document.
 * @param {number} [nowMs] Current time, for tests.
 * @returns {{ state: 'idle' | 'running' | 'failed', stage: string, message: string, expiresAt: number, startedAt?: number }}
 *   `failed` covers both a recorded failure and a run that stopped without one.
 */
export function generationState(lock, nowMs = Date.now()) {
  const idle = { state: 'idle', stage: '', message: '', expiresAt: 0 }
  if (!lock?.status) return idle

  if (lock.status === 'failed') {
    return { ...idle, state: 'failed', message: lock.message || 'The last attempt failed. Please try again.' }
  }
  if (lock.status === 'running') {
    const expiresAt = lockExpiry(lock)
    // A lock just written from this browser has no server timestamps yet: still running.
    if (!expiresAt || expiresAt > nowMs) {
      return { ...idle, state: 'running', stage: lock.stage || '', expiresAt, startedAt: toMillis(lock.startedAt) }
    }
    return { ...idle, state: 'failed', message: STOPPED_MESSAGE }
  }
  return idle
}
