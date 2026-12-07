'use strict'

/**
 * Callable functions for the interview plan: start a workspace (or the next round), generate a
 * plan with Gemini, save recruiter edits as new versions, and approve a version.
 */
const { callable } = require('./callable')
const { fail, AppError } = require('../lib/appError')
const {
  requireDocumentId,
  requireInterviewConfiguration,
  requirePositiveInteger,
} = require('../lib/validation')
const { uniqueTextItems } = require('../lib/text')
const { interviewDocumentId } = require('../lib/crypto')
const { normalizeInterviewPlan, applyPlanEdits } = require('../lib/plan')
const { generateWithValidationRetry } = require('../lib/validationRetry')
const { INTERVIEW_STATUS } = require('../lib/statuses')
const prompts = require('../lib/prompts')
const { MODELS, FALLBACK_MODELS, USE_GEMINI_MOCK, PROMPT_VERSIONS, FUNCTION_TIMEOUTS } = require('../config')
const { mockPlan } = require('../gemini/mock')
const { db, FieldValue, logger } = require('../services/firebase')
const { gemini, recordInvalidResponse } = require('../services/gemini')
const { ENCRYPTION_SECRET, getApiKey } = require('../services/keys')
const { enforceRateLimit } = require('../services/rateLimit')
const { loadOwnedJob, loadOwnedCandidates, downloadPdf } = require('../services/documents')
const { recordCandidateEvent } = require('../services/candidateEvents')
const { acquireGenerationLock, setGenerationStage, assertLockOwner, failGenerationLock } = require('../services/generationLock')
const { isLockActive } = require('../lib/generationLock')

const EDITABLE_STATUSES = new Set([INTERVIEW_STATUS.PLAN_NEEDED, INTERVIEW_STATUS.PLAN_READY, INTERVIEW_STATUS.PLAN_APPROVED])

function suggestedSeniority(...values) {
  const text = values.filter(Boolean).join(' ').toLowerCase()
  if (/\b(principal|staff|lead|senior|head|director|manager)\b/.test(text)) return 'Senior'
  if (/\b(junior|entry|graduate|trainee|intern|associate)\b/.test(text)) return 'Junior'
  return 'Mid'
}

function suggestedTopics(job, candidate, result) {
  return uniqueTextItems([
    result?.skills?.missingMandatory || [],
    result?.skills?.matched || [],
    result?.skills?.missingPreferred || [],
    job.additionalCriteria || [],
    candidate.skills || [],
  ], 8)
}

async function loadOwnedInterview(uid, interviewId) {
  const ref = db.collection('interviews').doc(interviewId)
  const snapshot = await ref.get()
  if (!snapshot.exists || snapshot.get('ownerId') !== uid) fail('permission-denied', 'This interview is unavailable.')
  return { ref, interview: { id: interviewId, ...snapshot.data() } }
}

/** Refuses manual plan changes while a generated plan is about to replace the current one. */
function assertNoPlanGeneration(interview) {
  if (isLockActive(interview.planGeneration, Date.now())) {
    fail('failed-precondition', 'A new plan is being generated for this interview. Wait for it to finish, then try again.')
  }
}

/** Plans may change until a transcript is submitted; an approved plan only with explicit confirmation. */
function assertPlanCanChange(interview, replaceApproved) {
  if (!EDITABLE_STATUSES.has(interview.status || INTERVIEW_STATUS.PLAN_NEEDED)) {
    fail('failed-precondition', 'A transcript has already been added for this interview, so its plan can no longer change.')
  }
  if (interview.status === INTERVIEW_STATUS.PLAN_APPROVED && !replaceApproved) {
    fail('failed-precondition', 'This plan is already approved. Confirm that you want to replace the approved plan.')
  }
}

// ---------------------------------------------------------------------------
// startInterviewPlan — creates (or reuses) the interview workspace for a candidate
// ---------------------------------------------------------------------------

/** All rounds for one candidate and job, newest round first. */
async function loadRounds(uid, jobId, candidateId) {
  const snapshot = await db.collection('interviews')
    .where('ownerId', '==', uid)
    .where('candidateId', '==', candidateId)
    .get()
  return snapshot.docs
    .filter(doc => doc.get('jobId') === jobId)
    .sort((first, second) => (second.get('round') || 1) - (first.get('round') || 1))
}

/** True when the round's recorded decision asks for a further interview. */
function wantsAnotherRound(roundSnapshot) {
  return roundSnapshot?.get('status') === INTERVIEW_STATUS.DECIDED && roundSnapshot.get('decision') === 'another'
}

/**
 * Creates the interview document for `round` unless it already exists (deterministic ID, so two
 * clicks create one round). Returns `{ interviewId, created }`.
 */
async function createRound(uid, { job, candidate, round, screening, settings }) {
  const interviewId = interviewDocumentId(uid, job.id, candidate.id, round)
  const ref = db.collection('interviews').doc(interviewId)

  const created = await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref)
    if (snapshot.exists) {
      if (snapshot.get('ownerId') !== uid) fail('permission-denied', 'This interview is unavailable.')
      return false
    }
    transaction.create(ref, {
      schemaVersion: 2,
      ownerId: uid,
      candidateId: candidate.id,
      candidateName: candidate.name || 'Unnamed candidate',
      role: candidate.role || job.title,
      jobId: job.id,
      jobTitle: job.title,
      round,
      screeningReportId: screening.reportId || null,
      screeningScore: Number(screening.score || 0),
      screeningRecommendation: screening.recommendation || '',
      status: INTERVIEW_STATUS.PLAN_NEEDED,
      currentStep: 1,
      settings,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })
    return true
  })

  if (created) {
    await recordCandidateEvent(uid, candidate.id, {
      event: 'advanced_to_interview',
      text: `Advanced to interview for ${job.title}${round > 1 ? ` (round ${round})` : ''}.`,
    })
  }
  return { interviewId, created }
}

/** Starts the round after `previousInterviewId`, reusing its job, candidate, screening and settings. */
async function startNextRound(uid, previousInterviewId) {
  const previousRef = db.collection('interviews').doc(previousInterviewId)
  const previous = await previousRef.get()
  if (!previous.exists || previous.get('ownerId') !== uid) fail('permission-denied', 'This interview is unavailable.')
  if (!wantsAnotherRound(previous)) {
    fail('failed-precondition', 'Record the decision “Another interview” before planning the next round.')
  }

  const jobId = requireDocumentId(previous.get('jobId'), 'job ID')
  const candidateId = requireDocumentId(previous.get('candidateId'), 'candidate ID')
  const [job, [candidate], rounds] = await Promise.all([
    loadOwnedJob(uid, jobId, { requireReady: false }),
    loadOwnedCandidates(uid, [candidateId], { requireResume: false }),
    loadRounds(uid, jobId, candidateId),
  ])

  // A later round already exists (second click, or another tab): open it instead of creating one.
  const latest = rounds[0]
  if (latest && latest.id !== previousInterviewId) return { interviewId: latest.id, created: false }

  return createRound(uid, {
    job,
    candidate,
    round: (previous.get('round') || 1) + 1,
    screening: {
      reportId: previous.get('screeningReportId'),
      score: previous.get('screeningScore'),
      recommendation: previous.get('screeningRecommendation'),
    },
    settings: { ...previous.get('settings'), additionalInstructions: '' },
  })
}

/**
 * Opens the interview workspace for a candidate, creating it when needed.
 *
 * Input, one of:
 *   - `{ screeningId, candidateId }` — from a screening report. Reuses the candidate's current round
 *     for that job, or starts the next round when the latest one was decided "Another interview".
 *   - `{ previousInterviewId }` — "Plan next round" on a report decided "Another interview".
 * Returns `{ interviewId, created }`.
 *
 * @throws {HttpsError} invalid-argument | permission-denied | failed-precondition
 */
const startInterviewPlan = callable('startInterviewPlan', {}, async (data, { uid }) => {
  if (data.previousInterviewId !== undefined) {
    return startNextRound(uid, requireDocumentId(data.previousInterviewId, 'interview ID'))
  }

  const screeningId = requireDocumentId(data.screeningId, 'screening report ID')
  const candidateId = requireDocumentId(data.candidateId, 'candidate ID')

  const screeningSnapshot = await db.collection('screeningReports').doc(screeningId).get()
  if (!screeningSnapshot.exists || screeningSnapshot.get('ownerId') !== uid) {
    fail('permission-denied', 'The screening report is unavailable.')
  }
  const screening = screeningSnapshot.data()
  if ((screening.status || 'completed') !== 'completed') fail('failed-precondition', 'This screening has not finished yet.')

  const result = (screening.results || []).find(item => item.candidateId === candidateId)
  if (!result) fail('failed-precondition', 'This candidate is not part of the screening report.')

  const jobId = requireDocumentId(screening.jobId, 'job ID')
  const [job, [candidate], rounds] = await Promise.all([
    loadOwnedJob(uid, jobId, { requireReady: false }),
    loadOwnedCandidates(uid, [candidateId], { requireResume: false }),
    loadRounds(uid, jobId, candidateId),
  ])
  const latest = rounds[0]

  if (latest && !wantsAnotherRound(latest)) {
    // Keep the workspace linked to the newest screening while the plan is still being prepared.
    const status = latest.get('status')
    if ((status === INTERVIEW_STATUS.PLAN_NEEDED || status === INTERVIEW_STATUS.PLAN_READY)
      && latest.get('screeningReportId') !== screeningId) {
      await latest.ref.update({
        screeningReportId: screeningId,
        screeningScore: Number(result.matchScore || 0),
        screeningRecommendation: result.recommendation || '',
        updatedAt: FieldValue.serverTimestamp(),
      })
    }
    return { interviewId: latest.id, created: false }
  }

  return createRound(uid, {
    job,
    candidate: { ...candidate, name: candidate.name || result.candidateName },
    round: latest ? (latest.get('round') || 1) + 1 : 1,
    screening: { reportId: screeningId, score: result.matchScore, recommendation: result.recommendation },
    settings: {
      lengthMinutes: 45,
      seniority: suggestedSeniority(job.title, candidate.role),
      questionTypes: ['role_skill', 'situational', 'behavioural'],
      topics: suggestedTopics(job, candidate, result),
      additionalInstructions: '',
    },
  })
})

// ---------------------------------------------------------------------------
// generateInterviewPlan
// ---------------------------------------------------------------------------
/**
 * Generates a new interview plan version from the job description, resume and screening result.
 *
 * Input: `{ interviewId, configuration, replaceApproved? }`. Returns `{ interviewId, planVersion, status }`.
 * Only one run per interview at a time (`planGeneration` lock); progress is written to
 * `planGeneration.stage` (preparing → reading → generating).
 *
 * @throws {HttpsError} invalid-argument | permission-denied | failed-precondition | resource-exhausted |
 *   aborted | any Gemini error from gemini/errors.js
 */
const generateInterviewPlan = callable('generateInterviewPlan', {
  timeoutSeconds: FUNCTION_TIMEOUTS.interviewPlan,
  memory: '512MiB',
  secrets: [ENCRYPTION_SECRET],
}, async (data, { uid }) => {
  const interviewId = requireDocumentId(data.interviewId, 'interview ID')
  const configuration = requireInterviewConfiguration(data.configuration)
  const replaceApproved = data.replaceApproved === true

  const { ref, interview } = await loadOwnedInterview(uid, interviewId)
  assertPlanCanChange(interview, replaceApproved)

  // Lock so two clicks (or two tabs) cannot generate competing versions. The lock is taken before
  // the rate limit is counted, so a refused double click does not use quota.
  const runId = await acquireGenerationLock(ref, 'planGeneration', {
    timeoutSeconds: FUNCTION_TIMEOUTS.interviewPlan,
    busyMessage: 'A plan is already being generated for this interview. Please wait for it to finish.',
    check: current => assertPlanCanChange(current, replaceApproved),
  })

  const setStage = stage => setGenerationStage(ref, 'planGeneration', runId, stage)
  let cleanup = async () => {}
  const model = MODELS.interview
  // The model that actually answered; differs from `model` when a fallback was used.
  let modelUsed = model

  try {
    await enforceRateLimit(uid, 'interviewPlan')

    const screeningSnapshot = interview.screeningReportId
      ? await db.collection('screeningReports').doc(interview.screeningReportId).get()
      : null
    const screeningResult = screeningSnapshot?.exists && screeningSnapshot.get('ownerId') === uid
      ? (screeningSnapshot.get('results') || []).find(result => result.candidateId === interview.candidateId) || null
      : null

    const [job, [candidate]] = await Promise.all([
      loadOwnedJob(uid, interview.jobId),
      loadOwnedCandidates(uid, [interview.candidateId]),
    ])
    const apiKey = await getApiKey(uid)
    const [jobPdf, resumePdf] = await Promise.all([
      downloadPdf(job.storagePath, 'The job description'),
      downloadPdf(candidate.resumePath, `${candidate.name}'s resume`),
    ])

    await setStage('reading')
    const pdf = USE_GEMINI_MOCK
      ? { mode: 'mock', parts: [], cleanup: async () => {} }
      : await gemini.pdfParts({
        apiKey,
        uid,
        documents: [
          { label: 'Job description PDF:', contents: jobPdf.contents },
          { label: 'Candidate resume PDF:', contents: resumePdf.contents },
        ],
      })
    cleanup = pdf.cleanup

    await setStage('generating')
    const task = prompts.buildPlanTask({ interview, configuration, screeningResult })
    const context = { interviewId, jobId: interview.jobId }

    const { value: generated } = await generateWithValidationRetry({
      generate: correction => (USE_GEMINI_MOCK
        ? mockPlan(configuration, interview.candidateName)
        : gemini.generateJson({
          apiKey,
          model,
          fallbackModels: FALLBACK_MODELS.interview,
          onModelUsed: used => { modelUsed = used },
          systemInstruction: prompts.PLAN_SYSTEM_INSTRUCTION,
          parts: [{ text: task + correction }, ...pdf.parts],
          schema: prompts.PLAN_SCHEMA,
          operation: 'interview_plan',
          uid,
          context,
          requestMetadata: { jobPdfBytes: jobPdf.sizeBytes, candidatePdfBytes: resumePdf.sizeBytes, pdfTransport: pdf.mode },
        })),
      normalize: raw => normalizeInterviewPlan(raw, configuration, { candidateName: interview.candidateName }),
      buildCorrection: prompts.correctionNote,
      onInvalid: (error, attempt) => recordInvalidResponse({ uid, operation: 'interview_plan', model: modelUsed, context, message: error.message, attempt }),
    })

    const plan = { ...generated, provider: 'gemini', model: modelUsed, promptVersion: PROMPT_VERSIONS.interviewPlan, edited: false }

    const planVersion = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref)
      const current = snapshot.data()
      // Re-check: the lock may have been replaced, or the status moved on, while Gemini was working.
      assertLockOwner(current.planGeneration, runId)
      assertPlanCanChange(current, replaceApproved)
      const nextVersion = Number(current.planVersion || 0) + 1
      transaction.update(ref, {
        settings: configuration,
        plan,
        planVersion: nextVersion,
        status: INTERVIEW_STATUS.PLAN_READY,
        currentStep: 2,
        approvedAt: null,
        approvedBy: null,
        approvedPlanVersion: null,
        planGeneration: FieldValue.delete(),
        generatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
      return nextVersion
    })

    return { interviewId, planVersion, status: INTERVIEW_STATUS.PLAN_READY }
  } catch (error) {
    await failGenerationLock(ref, 'planGeneration', runId, error, 'The plan could not be generated.')
    if (!(error instanceof AppError)) logger.error('Plan generation failed unexpectedly.', { uid, interviewId, error: error?.message?.slice(0, 300) })
    throw error
  } finally {
    await cleanup()
  }
})

// ---------------------------------------------------------------------------
// updateInterviewPlan — recruiter edits before approval
// ---------------------------------------------------------------------------
const updateInterviewPlan = callable('updateInterviewPlan', {}, async (data, { uid }) => {
  const interviewId = requireDocumentId(data.interviewId, 'interview ID')
  const planVersion = requirePositiveInteger(data.planVersion, 'plan version')
  const replaceApproved = data.replaceApproved === true
  const ref = db.collection('interviews').doc(interviewId)

  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref)
    if (!snapshot.exists || snapshot.get('ownerId') !== uid) fail('permission-denied', 'This interview is unavailable.')
    const interview = snapshot.data()
    assertPlanCanChange(interview, replaceApproved)
    assertNoPlanGeneration(interview)

    if (Number(interview.planVersion || 0) !== planVersion) {
      fail('failed-precondition', 'This plan changed since you opened it. Reload the page and apply your edits again.')
    }
    if (!Array.isArray(interview.plan?.sections)) fail('failed-precondition', 'Generate a plan before editing it.')

    const updatedPlan = applyPlanEdits(interview.plan, data.sections, interview.settings?.topics || [])
    const nextVersion = planVersion + 1

    transaction.update(ref, {
      plan: {
        ...interview.plan,
        ...updatedPlan,
        edited: true,
        editedAt: FieldValue.serverTimestamp(),
        editedBy: uid,
      },
      planVersion: nextVersion,
      status: INTERVIEW_STATUS.PLAN_READY,
      currentStep: 2,
      approvedAt: null,
      approvedBy: null,
      approvedPlanVersion: null,
      updatedAt: FieldValue.serverTimestamp(),
    })

    return {
      interviewId,
      planVersion: nextVersion,
      status: INTERVIEW_STATUS.PLAN_READY,
      allTopicsCovered: updatedPlan.allTopicsCovered,
      totalMinutes: updatedPlan.totalMinutes,
    }
  })
})

// ---------------------------------------------------------------------------
// approveInterviewPlan
// ---------------------------------------------------------------------------
const approveInterviewPlan = callable('approveInterviewPlan', {}, async (data, { uid }) => {
  const interviewId = requireDocumentId(data.interviewId, 'interview ID')
  const planVersion = requirePositiveInteger(data.planVersion, 'plan version')
  const ref = db.collection('interviews').doc(interviewId)

  const result = await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref)
    if (!snapshot.exists || snapshot.get('ownerId') !== uid) fail('permission-denied', 'This interview is unavailable.')
    const interview = snapshot.data()
    assertNoPlanGeneration(interview)

    const hasQuestions = (interview.plan?.sections || []).some(section => (section.questions || []).length > 0)
    if (!hasQuestions) fail('failed-precondition', 'Generate an interview plan before approving it.')
    if (Number(interview.planVersion || 0) !== planVersion) {
      fail('failed-precondition', 'This plan changed since you opened it. Review the latest version before approving.')
    }
    if (Number(interview.approvedPlanVersion || 0) === planVersion && interview.approvedAt) {
      return { interviewId, planVersion, status: interview.status, alreadyApproved: true, candidateId: interview.candidateId }
    }
    if (interview.status !== INTERVIEW_STATUS.PLAN_READY) {
      fail('failed-precondition', 'This interview plan is not ready for approval.')
    }

    transaction.update(ref, {
      status: INTERVIEW_STATUS.PLAN_APPROVED,
      currentStep: 3,
      approvedPlanVersion: planVersion,
      approvedAt: FieldValue.serverTimestamp(),
      approvedBy: uid,
      updatedAt: FieldValue.serverTimestamp(),
    })
    return { interviewId, planVersion, status: INTERVIEW_STATUS.PLAN_APPROVED, alreadyApproved: false, candidateId: interview.candidateId }
  })

  if (!result.alreadyApproved) {
    await recordCandidateEvent(uid, result.candidateId, { event: 'plan_approved', text: `Interview plan v${planVersion} approved.` })
  }
  const { candidateId, ...response } = result
  return response
})

module.exports = { startInterviewPlan, generateInterviewPlan, updateInterviewPlan, approveInterviewPlan }
