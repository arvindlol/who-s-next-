'use strict'

/**
 * Callable functions after the interview: save the transcript, generate the final report with
 * Gemini, and record the hiring decision.
 */
const { callable } = require('./callable')
const { fail, AppError } = require('../lib/appError')
const { requireDocumentId, requireTranscriptInput, requireDecisionInput } = require('../lib/validation')
const { redactContactDetails } = require('../lib/redact')
const { normalizeFinalReport } = require('../lib/report')
const { generateWithValidationRetry } = require('../lib/validationRetry')
const { INTERVIEW_STATUS, DECISIONS } = require('../lib/statuses')
const prompts = require('../lib/prompts')
const { MODELS, FALLBACK_MODELS, USE_GEMINI_MOCK, PROMPT_VERSIONS, FUNCTION_TIMEOUTS } = require('../config')
const { mockReport } = require('../gemini/mock')
const { db, FieldValue, Timestamp, logger } = require('../services/firebase')
const { gemini, recordInvalidResponse } = require('../services/gemini')
const { ENCRYPTION_SECRET, getApiKey } = require('../services/keys')
const { enforceRateLimit } = require('../services/rateLimit')
const { recordCandidateEvent } = require('../services/candidateEvents')
const { acquireGenerationLock, assertLockOwner, failGenerationLock } = require('../services/generationLock')

// Statuses in which a transcript may be added or replaced. Once a report exists the round's
// transcript is locked; a further interview is a new round with its own transcript.
const TRANSCRIPT_STATUSES = new Set([
  INTERVIEW_STATUS.PLAN_APPROVED,
  INTERVIEW_STATUS.TRANSCRIPT_SUBMITTED,
])
const REPORT_STATUSES = new Set([INTERVIEW_STATUS.TRANSCRIPT_SUBMITTED, INTERVIEW_STATUS.REPORT_READY])

// ---------------------------------------------------------------------------
// submitTranscript — stores the (optionally redacted) transcript of an approved interview
// ---------------------------------------------------------------------------
const submitTranscript = callable('submitTranscript', {}, async (data, { uid }) => {
  const interviewId = requireDocumentId(data.interviewId, 'interview ID')
  const input = requireTranscriptInput(data)
  const interviewRef = db.collection('interviews').doc(interviewId)
  const transcriptRef = db.collection('interviewTranscripts').doc(interviewId)
  const reportRef = db.collection('interviewReports').doc(interviewId)

  const redaction = input.redactContacts
    ? redactContactDetails(input.transcript)
    : { text: input.transcript, emails: 0, phones: 0 }
  const notes = input.redactContacts ? redactContactDetails(input.notes).text : input.notes

  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(interviewRef)
    if (!snapshot.exists || snapshot.get('ownerId') !== uid) fail('permission-denied', 'This interview is unavailable.')
    const interview = snapshot.data()

    if (interview.status === INTERVIEW_STATUS.DECIDED) {
      fail('failed-precondition', 'A hiring decision has already been recorded for this interview.')
    }
    if (interview.status === INTERVIEW_STATUS.REPORT_READY) {
      fail('failed-precondition', 'A report already exists for this interview, so its transcript can no longer change. To interview the candidate again, record "Another interview" and plan the next round.')
    }
    if (!TRANSCRIPT_STATUSES.has(interview.status)) {
      fail('failed-precondition', 'Approve the interview plan before adding the transcript.')
    }

    transaction.set(transcriptRef, {
      schemaVersion: 1,
      ownerId: uid,
      interviewId,
      candidateId: interview.candidateId,
      transcript: redaction.text,
      speakerAttributionMode: input.speakerAttributionMode,
      notes,
      redacted: input.redactContacts,
      redactions: { emails: redaction.emails, phones: redaction.phones },
      planVersion: interview.planVersion,
      characterCount: redaction.text.length,
      submittedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    // Removing reportGeneration also makes a report run that is still working discard its result.
    transaction.delete(reportRef)
    transaction.update(interviewRef, {
      status: INTERVIEW_STATUS.TRANSCRIPT_SUBMITTED,
      currentStep: 4,
      transcriptSubmittedAt: FieldValue.serverTimestamp(),
      reportGeneration: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    })
  })

  return {
    interviewId,
    status: INTERVIEW_STATUS.TRANSCRIPT_SUBMITTED,
    redactions: { emails: redaction.emails, phones: redaction.phones },
  }
})

// ---------------------------------------------------------------------------
// generateFinalReport — evaluates the transcript against the approved plan
// ---------------------------------------------------------------------------

/** Throws unless the interview can receive a (new) report: transcript saved, plan still approved. */
function assertReportCanBeGenerated(interview) {
  if (!REPORT_STATUSES.has(interview.status)) {
    fail('failed-precondition', 'Add the interview transcript before generating the report.')
  }
  if (Number(interview.approvedPlanVersion || 0) !== Number(interview.planVersion || 0)) {
    fail('failed-precondition', 'The interview plan is no longer the approved version.')
  }
}

/**
 * Scores the saved transcript against the approved plan and stores the report.
 *
 * Input: `{ interviewId }`. Returns `{ interviewId, status: 'report_ready' }`.
 * Only one run per interview at a time (`reportGeneration` lock). The result is saved only if the
 * lock still belongs to this run, so a transcript replaced mid-run never receives a stale report.
 *
 * @throws {HttpsError} permission-denied | failed-precondition | resource-exhausted | aborted |
 *   any Gemini error from gemini/errors.js
 */
const generateFinalReport = callable('generateFinalReport', {
  timeoutSeconds: FUNCTION_TIMEOUTS.finalReport,
  memory: '512MiB',
  secrets: [ENCRYPTION_SECRET],
}, async (data, { uid }) => {
  const interviewId = requireDocumentId(data.interviewId, 'interview ID')
  const interviewRef = db.collection('interviews').doc(interviewId)
  const transcriptRef = db.collection('interviewTranscripts').doc(interviewId)

  const interviewSnapshot = await interviewRef.get()
  if (!interviewSnapshot.exists || interviewSnapshot.get('ownerId') !== uid) {
    fail('permission-denied', 'This interview is unavailable.')
  }
  assertReportCanBeGenerated(interviewSnapshot.data())

  // Lock first, then count the rate limit, so a double click is refused without using quota.
  const runId = await acquireGenerationLock(interviewRef, 'reportGeneration', {
    timeoutSeconds: FUNCTION_TIMEOUTS.finalReport,
    busyMessage: 'The report is already being generated. Please wait for it to finish.',
    check: assertReportCanBeGenerated,
  })

  const model = MODELS.report
  // The model that actually answered; differs from `model` when a fallback was used.
  let modelUsed = model
  try {
    await enforceRateLimit(uid, 'finalReport')

    // Read after taking the lock, so the plan and transcript are the ones this run is allowed to use.
    const [lockedSnapshot, transcriptSnapshot] = await Promise.all([interviewRef.get(), transcriptRef.get()])
    const interview = { id: interviewId, ...lockedSnapshot.data() }
    if (!transcriptSnapshot.exists || transcriptSnapshot.get('ownerId') !== uid) {
      fail('failed-precondition', 'The transcript for this interview is missing. Add it again.')
    }
    const transcript = transcriptSnapshot.data()

    const apiKey = await getApiKey(uid)
    const task = prompts.buildReportTask({
      interview,
      plan: interview.plan,
      transcript: transcript.transcript,
      notes: transcript.notes,
    })
    const context = { interviewId }

    const { value: report } = await generateWithValidationRetry({
      generate: correction => (USE_GEMINI_MOCK
        ? mockReport(interview.plan, transcript.transcript)
        : gemini.generateJson({
          apiKey,
          model,
          fallbackModels: FALLBACK_MODELS.report,
          onModelUsed: used => { modelUsed = used },
          systemInstruction: prompts.REPORT_SYSTEM_INSTRUCTION,
          parts: [{ text: task + correction }],
          schema: prompts.REPORT_SCHEMA,
          operation: 'final_report',
          uid,
          context,
          requestMetadata: { transcriptChars: transcript.transcript.length },
        })),
      normalize: raw => normalizeFinalReport(raw, interview.plan, transcript.transcript, { candidateName: interview.candidateName }),
      buildCorrection: prompts.correctionNote,
      onInvalid: (error, attempt) => recordInvalidResponse({ uid, operation: 'final_report', model: modelUsed, context, message: error.message, attempt }),
    })

    await db.runTransaction(async transaction => {
      const [current, currentTranscript] = await Promise.all([transaction.get(interviewRef), transaction.get(transcriptRef)])
      assertLockOwner(current.get('reportGeneration'), runId)
      assertReportCanBeGenerated(current.data())
      if (!currentTranscript.exists || !currentTranscript.get('submittedAt')?.isEqual?.(transcript.submittedAt)) {
        fail('aborted', 'The transcript changed while the report was being generated. Generate the report again.')
      }

      transaction.set(db.collection('interviewReports').doc(interviewId), {
        ...report,
        ownerId: uid,
        interviewId,
        candidateId: interview.candidateId,
        candidateName: interview.candidateName,
        role: interview.role || interview.jobTitle,
        jobId: interview.jobId,
        jobTitle: interview.jobTitle,
        round: interview.round || 1,
        planVersion: interview.planVersion,
        interviewedAt: transcript.submittedAt || null,
        provider: 'gemini',
        model: modelUsed,
        promptVersion: PROMPT_VERSIONS.finalReport,
        decision: null,
        decisionHistory: [],
        generatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
      transaction.update(interviewRef, {
        status: INTERVIEW_STATUS.REPORT_READY,
        currentStep: 5,
        reportGeneration: FieldValue.delete(),
        reportGeneratedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    })

    return { interviewId, status: INTERVIEW_STATUS.REPORT_READY }
  } catch (error) {
    await failGenerationLock(interviewRef, 'reportGeneration', runId, error, 'The report could not be generated.')
    if (!(error instanceof AppError)) logger.error('Report generation failed unexpectedly.', { uid, interviewId, error: error?.message?.slice(0, 300) })
    throw error
  }
})

// ---------------------------------------------------------------------------
// saveHiringDecision — the recruiter's decision, kept with a history
// ---------------------------------------------------------------------------
/**
 * Records (or changes) the recruiter's decision, keeps every change in `decisionHistory`, and
 * moves the candidate's stage. Input: `{ interviewId, decision: 'offer' | 'another' | 'reject', reason }`.
 * Once a later round exists for the same candidate and job, this round's decision is final.
 */
const saveHiringDecision = callable('saveHiringDecision', {}, async (data, { uid, token }) => {
  const interviewId = requireDocumentId(data.interviewId, 'interview ID')
  const { decision, reason } = requireDecisionInput(data)
  const interviewRef = db.collection('interviews').doc(interviewId)
  const reportRef = db.collection('interviewReports').doc(interviewId)
  const decidedByName = String(token.name || token.email || 'Recruiter').slice(0, 120)

  const result = await db.runTransaction(async transaction => {
    const [interviewSnapshot, reportSnapshot] = await Promise.all([transaction.get(interviewRef), transaction.get(reportRef)])
    if (!interviewSnapshot.exists || interviewSnapshot.get('ownerId') !== uid) fail('permission-denied', 'This interview is unavailable.')
    if (!reportSnapshot.exists) fail('failed-precondition', 'Generate the final report before recording a decision.')

    const status = interviewSnapshot.get('status')
    if (![INTERVIEW_STATUS.REPORT_READY, INTERVIEW_STATUS.DECIDED].includes(status)) {
      fail('failed-precondition', 'This interview is not ready for a decision.')
    }

    // A later round was started because of this decision; changing it now would contradict that round.
    const round = interviewSnapshot.get('round') || 1
    const rounds = await transaction.get(db.collection('interviews')
      .where('ownerId', '==', uid)
      .where('candidateId', '==', interviewSnapshot.get('candidateId')))
    const laterRound = rounds.docs.find(doc => doc.get('jobId') === interviewSnapshot.get('jobId') && (doc.get('round') || 1) > round)
    if (laterRound) {
      fail('failed-precondition', `Round ${laterRound.get('round')} has already started, so the decision for round ${round} can no longer change.`)
    }

    const previous = reportSnapshot.get('decision')
    const entry = {
      value: decision,
      label: DECISIONS[decision].label,
      reason,
      decidedBy: uid,
      decidedByName,
    }

    transaction.update(reportRef, {
      decision: { ...entry, decidedAt: FieldValue.serverTimestamp() },
      decisionHistory: FieldValue.arrayUnion({ ...entry, decidedAt: Timestamp.now() }),
      updatedAt: FieldValue.serverTimestamp(),
    })
    transaction.update(interviewRef, {
      status: INTERVIEW_STATUS.DECIDED,
      decision,
      decidedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    return {
      candidateId: interviewSnapshot.get('candidateId'),
      changed: previous?.value !== decision || previous?.reason !== reason,
    }
  })

  if (result.changed) {
    await recordCandidateEvent(uid, result.candidateId, {
      event: 'decision',
      decision,
      text: `Decision recorded: ${DECISIONS[decision].label}.`,
    })
  }

  return { interviewId, status: INTERVIEW_STATUS.DECIDED, decision }
})

module.exports = { submitTranscript, generateFinalReport, saveHiringDecision }
