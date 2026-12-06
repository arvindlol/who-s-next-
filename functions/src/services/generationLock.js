'use strict'

/**
 * Firestore side of the generation locks on interview documents. See lib/generationLock.js for
 * the rules and the shape of a lock.
 *
 * Typical use in a long-running handler:
 *   const runId = await acquireGenerationLock(ref, 'reportGeneration', { timeoutSeconds, busyMessage })
 *   try {
 *     ...work, calling setGenerationStage(ref, 'reportGeneration', runId, 'generating')...
 *     await db.runTransaction(async t => {
 *       const snapshot = await t.get(ref)
 *       assertLockOwner(snapshot.get('reportGeneration'), runId)   // aborts if replaced
 *       t.update(ref, { ..., reportGeneration: FieldValue.delete() })
 *     })
 *   } catch (error) {
 *     await failGenerationLock(ref, 'reportGeneration', runId, error)
 *     throw error
 *   }
 */

const crypto = require('node:crypto')
const { db, FieldValue, Timestamp, logger } = require('./firebase')
const { fail, AppError } = require('../lib/appError')
const { isLockActive, lockDurationMs, ownsLock } = require('../lib/generationLock')

/**
 * Takes the lock in `field` of the document at `ref`, unless another run holds it.
 *
 * @param {FirebaseFirestore.DocumentReference} ref Interview document.
 * @param {string} field Lock field name, e.g. 'reportGeneration'.
 * @param {object} options
 * @param {number} options.timeoutSeconds Server timeout of the calling function.
 * @param {string} options.busyMessage Error message when another run holds the lock.
 * @param {(data: object) => void} [options.check] Extra precondition, run inside the transaction;
 *   throw an AppError to refuse.
 * @returns {Promise<string>} The new run ID.
 * @throws {AppError} 'failed-precondition' when the lock is held, or whatever `check` throws.
 */
async function acquireGenerationLock(ref, field, { timeoutSeconds, busyMessage, check }) {
  const runId = crypto.randomUUID()
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref)
    if (!snapshot.exists) fail('not-found', 'This interview no longer exists.')
    if (check) check(snapshot.data())
    if (isLockActive(snapshot.get(field), Date.now())) fail('failed-precondition', busyMessage)

    transaction.update(ref, {
      [field]: {
        status: 'running',
        stage: 'preparing',
        runId,
        startedAt: FieldValue.serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + lockDurationMs(timeoutSeconds)),
      },
    })
  })
  return runId
}

/**
 * Records the current stage of a run for the progress display. Best effort: ignored when the
 * lock no longer belongs to this run or the write fails.
 */
async function setGenerationStage(ref, field, runId, stage) {
  try {
    await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref)
      if (ownsLock(snapshot.get(field), runId)) transaction.update(ref, { [`${field}.stage`]: stage })
    })
  } catch (error) {
    logger.warn('Generation stage could not be saved.', { field, stage, error: error?.code || error?.name })
  }
}

/**
 * Use inside the final write transaction: stops when the lock was replaced or removed while this
 * run was working (for example a new transcript or a newer run), so stale results are discarded.
 *
 * @throws {AppError} 'aborted'
 */
function assertLockOwner(lock, runId) {
  if (!ownsLock(lock, runId)) {
    fail('aborted', 'The interview changed while this was being generated, so the result was discarded. Please try again.')
  }
}

/**
 * Marks the lock as failed with a user-facing message, but only if this run still owns it.
 * Never throws.
 *
 * @param {FirebaseFirestore.DocumentReference} ref
 * @param {string} field
 * @param {string} runId
 * @param {unknown} error The error that ended the run.
 * @param {string} [fallbackMessage] Shown when the error is not an AppError.
 */
async function failGenerationLock(ref, field, runId, error, fallbackMessage = 'The request could not be completed.') {
  try {
    await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref)
      if (!snapshot.exists || !ownsLock(snapshot.get(field), runId)) return
      transaction.update(ref, {
        [field]: {
          status: 'failed',
          runId,
          message: error instanceof AppError ? error.message : fallbackMessage,
          finishedAt: FieldValue.serverTimestamp(),
        },
      })
    })
  } catch (writeError) {
    logger.warn('Generation failure could not be saved.', { field, error: writeError?.code || writeError?.name })
  }
}

module.exports = { acquireGenerationLock, setGenerationStage, assertLockOwner, failGenerationLock }
