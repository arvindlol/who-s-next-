'use strict'

const { onSchedule } = require('firebase-functions/v2/scheduler')
const { callable } = require('./callable')
const { fail } = require('../lib/appError')
const { requireDocumentId } = require('../lib/validation')
const { FUNCTIONS_REGION } = require('../params')
const { logger } = require('../services/firebase')
const { purgeSoftDeletedCandidates, applyInterviewRetention, removeStaleScreeningRuns } = require('../services/cleanup')
const { deleteCandidateData, deleteJobData, deleteAccountData } = require('../services/deletion')

// Deleting one's own data stays possible for every signed-in account, verified or not.
const deleteCandidate = callable('deleteCandidate', { timeoutSeconds: 300, verifiedEmail: false }, async (data, { uid }) => {
  const candidateId = requireDocumentId(data.candidateId, 'candidate ID')
  return deleteCandidateData(uid, candidateId)
})

/** Deletes a job with its file, screenings and interviews. Input: `{ jobId }`. */
const deleteJob = callable('deleteJob', { timeoutSeconds: 300, verifiedEmail: false }, async (data, { uid }) => {
  const jobId = requireDocumentId(data.jobId, 'job ID')
  return deleteJobData(uid, jobId)
})

// Irreversible, so it needs a fresh sign-in: a forgotten open session cannot wipe the account.
const deleteAccount = callable('deleteAccount', { timeoutSeconds: 540, memory: '512MiB', verifiedEmail: false, recentLogin: true }, async (data, { uid }) => {
  if (data.confirm !== 'DELETE') fail('invalid-argument', 'Type DELETE to confirm that your account should be removed.')
  return deleteAccountData(uid)
})

/**
 * Nightly clean-up, 03:15 UTC:
 *  - finishes deleting candidates soft-deleted more than a day ago (the browser normally does this
 *    after the undo window, but may have been closed first);
 *  - retention: deletes interview plans, transcripts and reports 3 months after the hiring decision;
 *  - removes screening runs that crashed and stayed "running".
 */
const nightlyCleanup = onSchedule({
  schedule: '15 3 * * *',
  timeZone: 'Etc/UTC',
  region: FUNCTIONS_REGION,
  timeoutSeconds: 540,
  memory: '512MiB',
}, async () => {
  const now = Date.now()
  const results = {}
  const tasks = {
    softDeletedCandidates: purgeSoftDeletedCandidates,
    interviewRetention: applyInterviewRetention,
    staleScreeningRuns: removeStaleScreeningRuns,
  }
  for (const [name, task] of Object.entries(tasks)) {
    try {
      results[name] = await task(now)
    } catch (error) {
      results[name] = { error: error?.message?.slice(0, 200) || 'failed' }
      logger.error('Nightly clean-up task failed.', { task: name, error: results[name].error })
    }
  }
  logger.info('Nightly clean-up finished.', results)
})

module.exports = { deleteCandidate, deleteJob, deleteAccount, nightlyCleanup }
