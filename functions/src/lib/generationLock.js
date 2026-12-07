'use strict'

/**
 * Pure rules for the generation locks stored on interview documents (`planGeneration`,
 * `reportGeneration`). The Firestore transactions that use them are in services/generationLock.js.
 *
 * A lock looks like:
 *   { status: 'running' | 'failed', stage?, runId, startedAt, expiresAt, message?, finishedAt? }
 *
 * - `runId` identifies one function run. Only that run may finish or fail the lock, so a run whose
 *   lock was replaced (for example because a new transcript was saved meanwhile) cannot overwrite
 *   newer data.
 * - `expiresAt` is set when the lock is taken. A function killed by its timeout never clears its
 *   lock, so an expired `running` lock counts as free; the web app shows it as a failed attempt.
 */

const { GENERATION_LOCK_GRACE_MS } = require('../config')

// Locks written before `expiresAt` existed are treated as expired this long after `startedAt`.
const LEGACY_LOCK_MS = 16 * 60 * 1000

/**
 * Milliseconds since the epoch for a Firestore Timestamp, a Date or a number; 0 otherwise.
 *
 * @param {unknown} value
 * @returns {number}
 */
function toMillis(value) {
  if (!value) return 0
  if (typeof value === 'number') return value
  if (typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return 0
}

/**
 * How long a lock is held for a function with the given timeout.
 *
 * @param {number} timeoutSeconds The function's server timeout.
 * @returns {number} Lock duration in milliseconds.
 */
function lockDurationMs(timeoutSeconds) {
  return timeoutSeconds * 1000 + GENERATION_LOCK_GRACE_MS
}

/**
 * True while a lock blocks a new run: status `running` and not yet expired.
 *
 * @param {object|undefined} lock The stored lock object.
 * @param {number} nowMs Current time in milliseconds.
 * @returns {boolean}
 */
function isLockActive(lock, nowMs) {
  if (lock?.status !== 'running') return false
  const expiresAt = toMillis(lock.expiresAt)
  if (expiresAt) return expiresAt > nowMs
  const startedAt = toMillis(lock.startedAt)
  return Boolean(startedAt) && nowMs - startedAt < LEGACY_LOCK_MS
}

/**
 * True when the stored lock still belongs to the run with `runId`.
 *
 * @param {object|undefined} lock
 * @param {string} runId
 * @returns {boolean}
 */
function ownsLock(lock, runId) {
  return Boolean(runId) && lock?.runId === runId
}

module.exports = { LEGACY_LOCK_MS, toMillis, lockDurationMs, isLockActive, ownsLock }
