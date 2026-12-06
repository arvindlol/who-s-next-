/**
 * Interview workflow: callable wrappers (plan → approve → transcript → report → decision)
 * and live Firestore subscriptions for interviews, transcripts and reports.
 *
 * Request field names here must match the backend validators in
 * `functions/src/lib/validation.js` and the handlers in `functions/src/handlers/`.
 */
import { collection, doc, onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { db } from '../firebase.js'
import { api } from './api.js'
import { callableErrorMessage } from './errorMessages.js'
import { timestampMs } from '../utils/format.js'

/** Creates (or reuses) the interview workspace for a screened candidate. Resolves to `{ interviewId, created }`. */
export const startInterviewPlan = (screeningId, candidateId) => api.startInterviewPlan({ screeningId, candidateId })

/**
 * Starts the next round after a round decided "Another interview", reusing its job, candidate and
 * plan settings. Resolves to `{ interviewId, created }`; an existing next round is reused.
 */
export const startNextRound = previousInterviewId => api.startInterviewPlan({ previousInterviewId })

/** Generates a new plan version; `replaceApproved` must be true to replace an approved plan. */
export const generateInterviewPlan = (interviewId, configuration, replaceApproved = false) =>
  api.generateInterviewPlan({ interviewId, configuration, replaceApproved })

/** Saves recruiter edits as a new plan version; `planVersion` is the version the edits were made on. */
export const updateInterviewPlan = (interviewId, planVersion, sections, replaceApproved = false) =>
  api.updateInterviewPlan({ interviewId, planVersion, sections, replaceApproved })

/** Approves exactly `planVersion`; fails if the plan changed in the meantime. */
export const approveInterviewPlan = (interviewId, planVersion) => api.approveInterviewPlan({ interviewId, planVersion })

/**
 * Stores the interview transcript. Resolves to `{ interviewId, status, redactions: { emails, phones } }`.
 *
 * @param {object} input
 * @param {string} input.interviewId
 * @param {string} input.transcript Full transcript text (200–200,000 characters).
 * @param {string} [input.notes] Recruiter notes, kept separate from transcript evidence.
 * @param {boolean} [input.redactContacts] Remove emails and phone numbers before saving (default true).
 */
export const submitTranscript = ({ interviewId, transcript, notes, redactContacts }) => api.submitTranscript({
  interviewId,
  transcript,
  notes,
  redactContacts,
})

/** Evaluates the saved transcript against the approved plan. Resolves to `{ interviewId, status }`. */
export const generateFinalReport = interviewId => api.generateFinalReport({ interviewId })

/**
 * Records the recruiter's hiring decision.
 *
 * @param {string} interviewId
 * @param {'offer'|'another'|'reject'} decision Decision value (not its label).
 * @param {string} reason Free-text reason, up to 2,000 characters.
 */
export const saveHiringDecision = (interviewId, decision, reason) => api.saveHiringDecision({
  interviewId,
  decision,
  reason,
})

/** User-facing message for an error thrown by one of the interview callables. */
export function interviewErrorMessage(error, fallback = 'Could not complete this interview step. Please try again.') {
  return callableErrorMessage(error, fallback)
}

/** Live single interview owned by the user; calls onMissing when absent or not theirs. */
export function subscribeToInterview(uid, interviewId, { onChange, onMissing, onError }) {
  return onSnapshot(
    doc(db, 'interviews', interviewId),
    snapshot => {
      if (!snapshot.exists() || snapshot.get('ownerId') !== uid) onMissing()
      else onChange({ id: snapshot.id, ...snapshot.data() })
    },
    onError,
  )
}

/** Live list of the user's interviews, most recently updated first. */
export function subscribeToInterviews(uid, onChange, onError) {
  return onSnapshot(
    query(collection(db, 'interviews'), where('ownerId', '==', uid)),
    snapshot => onChange(snapshot.docs
      .map(item => ({ id: item.id, ...item.data() }))
      .sort((a, b) => timestampMs(b.updatedAt || b.createdAt) - timestampMs(a.updatedAt || a.createdAt))),
    onError,
  )
}

/** Key matching the backend's interview identity (one workspace per job + candidate). */
export const interviewKey = (jobId, candidateId) => `${jobId}:${candidateId}`

/** Map of `jobId:candidateId` → latest interview, for "already advanced" checks. */
export function latestInterviewsByCandidate(interviews) {
  const map = new Map()
  interviews.forEach(interview => {
    if (!interview.jobId || !interview.candidateId) return
    const key = interviewKey(interview.jobId, interview.candidateId)
    const existing = map.get(key)
    if (!existing || (interview.round || 1) > (existing.round || 1)) map.set(key, interview)
  })
  return map
}

/** Live transcript of one interview (`null` when none has been saved). */
export function subscribeToTranscript(interviewId, onChange, onError) {
  return onSnapshot(
    doc(db, 'interviewTranscripts', interviewId),
    snapshot => onChange(snapshot.exists() ? snapshot.data() : null),
    onError,
  )
}

/** Live final report of one interview (`null` before it is generated). */
export function subscribeToReport(interviewId, onChange, onError) {
  return onSnapshot(
    doc(db, 'interviewReports', interviewId),
    snapshot => onChange(snapshot.exists()
      ? { id: snapshot.id, ...snapshot.data() }
      : null),
    onError,
  )
}

/** Live list of the user's final reports, newest first. */
export function subscribeToReports(uid, onChange, onError) {
  return onSnapshot(
    query(collection(db, 'interviewReports'), where('ownerId', '==', uid), orderBy('generatedAt', 'desc')),
    snapshot => onChange(snapshot.docs.map(item => ({ id: item.id, ...item.data() }))),
    onError,
  )
}
