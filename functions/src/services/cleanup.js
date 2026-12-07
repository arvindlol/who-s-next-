'use strict'

/**
 * Work done by the nightly clean-up (handlers/deletion.js → nightlyCleanup). Each task handles at
 * most LIMITS.cleanupBatchLimit documents per run, logs only counts and IDs, and never stops the
 * other tasks when one item fails.
 */

const { db, Timestamp, logger, deleteRefs } = require('./firebase')
const { deleteCandidateData, deleteInterviews } = require('./deletion')
const { recordCandidateEvent } = require('./candidateEvents')
const { INTERVIEW_STATUS } = require('../lib/statuses')
const { LIMITS } = require('../config')

/** Finishes deletions of candidates soft-deleted longer ago than the undo window. */
async function purgeSoftDeletedCandidates(nowMs) {
  const cutoff = Timestamp.fromMillis(nowMs - LIMITS.softDeleteRetentionMs)
  const snapshot = await db.collection('candidates').where('deletedAt', '<', cutoff).limit(LIMITS.cleanupBatchLimit).get()

  let purged = 0
  for (const candidate of snapshot.docs) {
    try {
      await deleteCandidateData(candidate.get('ownerId'), candidate.id)
      purged += 1
    } catch (error) {
      logger.warn('Soft-deleted candidate could not be purged.', { candidateId: candidate.id, error: error?.message?.slice(0, 200) })
    }
  }
  return { found: snapshot.size, purged }
}

/**
 * Retention: deletes the plan, transcript, report and diagnostics of interviews decided more than
 * LIMITS.interviewRetentionAfterDecisionMs ago, and notes it on the candidate's timeline.
 * The candidate record itself stays until the recruiter deletes it.
 */
async function applyInterviewRetention(nowMs) {
  const cutoff = Timestamp.fromMillis(nowMs - LIMITS.interviewRetentionAfterDecisionMs)
  const snapshot = await db.collection('interviews')
    .where('status', '==', INTERVIEW_STATUS.DECIDED)
    .where('decidedAt', '<', cutoff)
    .limit(LIMITS.cleanupBatchLimit)
    .get()

  let deleted = 0
  for (const interview of snapshot.docs) {
    const uid = interview.get('ownerId')
    try {
      await deleteInterviews(uid, [interview])
      const round = interview.get('round') || 1
      await recordCandidateEvent(uid, interview.get('candidateId'), {
        event: 'retention',
        text: `Interview plan, transcript and report for ${interview.get('jobTitle') || 'a job'}${round > 1 ? ` (round ${round})` : ''} deleted 3 months after the hiring decision, as set by the retention policy.`,
      })
      deleted += 1
    } catch (error) {
      logger.warn('Interview retention failed.', { interviewId: interview.id, error: error?.message?.slice(0, 200) })
    }
  }
  return { found: snapshot.size, deleted }
}

/** Removes screening runs left "running" by a crash; the web app already hides them. */
async function removeStaleScreeningRuns(nowMs) {
  const cutoff = Timestamp.fromMillis(nowMs - LIMITS.staleScreeningRunMs)
  const snapshot = await db.collection('screeningReports')
    .where('status', '==', 'running')
    .where('createdAt', '<', cutoff)
    .limit(LIMITS.cleanupBatchLimit)
    .get()
  await deleteRefs(snapshot.docs.map(doc => doc.ref))
  return { removed: snapshot.size }
}

module.exports = { purgeSoftDeletedCandidates, applyInterviewRetention, removeStaleScreeningRuns }
