'use strict'

/**
 * Pure converters used by scripts/migrate-v2.js to bring documents written by older versions of
 * the app to the current data model. Each takes a document's data and returns the fields to
 * update (an empty object or null when nothing changes). A field set to DELETE_FIELD is removed.
 *
 * All converters are idempotent: running the migration twice changes nothing the second time.
 */

const { candidateResumePath, displayFileName } = require('./storagePaths')
const { normalizeCandidateStage, DECISIONS } = require('./statuses')
const { uniqueTextItems } = require('./text')

/** Marker for "remove this field"; the script turns it into FieldValue.delete(). */
const DELETE_FIELD = Symbol('DELETE_FIELD')

// Interview statuses written by older versions → current status.
const LEGACY_INTERVIEW_STATUSES = Object.freeze({
  draft: 'plan_needed',
  approved: 'plan_approved',
  scheduled: 'plan_approved',
  invited: 'plan_approved',
  in_progress: 'plan_approved',
  awaiting_transcript: 'plan_approved',
  transcript_ready: 'plan_approved',
  completed: 'transcript_submitted',
  report_generating: 'transcript_submitted',
  reviewed: 'decided',
})

// Decision labels stored by older versions → decision value.
const LEGACY_DECISION_VALUES = Object.freeze({
  'move to offer': 'offer',
  'move to next stage': 'another',
  'another interview': 'another',
  'do not progress': 'reject',
})

/** Decision value for a stored value or label; '' when unknown. */
function decisionValue(value) {
  const text = String(value || '').trim()
  if (DECISIONS[text]) return text
  return LEGACY_DECISION_VALUES[text.toLowerCase()] || ''
}

/** First timestamp-like value in the list (Firestore Timestamp, Date or millis), else null. */
function firstTime(...values) {
  return values.find(value => value && (typeof value.toMillis === 'function' || value instanceof Date || typeof value === 'number')) || null
}

/**
 * Candidates: one resume field format (`resumePath`), no stored download links, skills as a list,
 * stage names normalised, rating counters present.
 */
function migrateCandidate(data, id) {
  const update = {}
  const path = candidateResumePath(data)

  if (path && data.resumePath !== path) update.resumePath = path
  if (path && !data.resumeName) update.resumeName = displayFileName(path, id)
  // Download links never expire, so they are no longer stored; the app fetches one on demand.
  if ('resumeUrl' in data) update.resumeUrl = DELETE_FIELD
  if (path && 'resume' in data) update.resume = DELETE_FIELD

  if (typeof data.skills === 'string') update.skills = uniqueTextItems(data.skills.split(/[·,]/), 30, 80)

  const stage = normalizeCandidateStage(data.status)
  if (data.status !== stage) update.status = stage

  if (typeof data.ratingSum !== 'number') update.ratingSum = 0
  if (typeof data.ratingCount !== 'number') update.ratingCount = 0
  return update
}

/** Interviews: current status names, decision stored as its value, `round` present. */
function migrateInterview(data) {
  const update = {}
  const key = String(data.status || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (LEGACY_INTERVIEW_STATUSES[key]) update.status = LEGACY_INTERVIEW_STATUSES[key]
  if (data.decision && !DECISIONS[data.decision]) {
    const value = decisionValue(data.decision)
    update.decision = value || DELETE_FIELD
  }
  if (!data.round) update.round = 1
  return update
}

function migrateScreening(data) {
  return data.status ? null : { status: 'completed' }
}

function migrateJob(data, storagePathFromValue) {
  if (data.status !== 'ready' || data.fileIssue) return null
  const name = String(data.originalFilename || storagePathFromValue(data.storagePath) || '').toLowerCase()
  return name.endsWith('.pdf') ? null : { fileIssue: 'not_pdf' }
}

/** Transcripts: `interviewerNotes` → `notes`, `removeContactDetails` → `redacted`. */
function migrateInterviewTranscript(data) {
  const update = {}
  if ('interviewerNotes' in data) {
    if (data.notes === undefined) update.notes = String(data.interviewerNotes || '')
    update.interviewerNotes = DELETE_FIELD
  }
  if ('removeContactDetails' in data) {
    if (data.redacted === undefined) update.redacted = data.removeContactDetails !== false
    update.removeContactDetails = DELETE_FIELD
  }
  return update
}

/** Converts an older decision record (`humanDecision`) to the current decision object. */
function convertLegacyDecision(humanDecision) {
  const value = decisionValue(humanDecision?.decision)
  if (!value) return null
  return {
    value,
    label: DECISIONS[value].label,
    reason: String(humanDecision.note || ''),
    decidedBy: String(humanDecision.recordedBy || ''),
    decidedByName: 'Recruiter',
    decidedAt: firstTime(humanDecision.recordedAt),
  }
}

/**
 * Interview reports. Older reports kept everything under a nested `report` object and the
 * decision under `humanDecision`; they are flattened into the current shape. Every report gets
 * a `generatedAt`, which the Reports list sorts by (reports without it were hidden).
 *
 * @param {object} data Report document data.
 * @param {{ createTime?: unknown }} [meta] Document metadata, used when no date field exists.
 */
function migrateInterviewReport(data, meta = {}) {
  const update = {}
  const legacy = data.report && typeof data.report === 'object' ? data.report : null

  if (!data.generatedAt) {
    const generatedAt = firstTime(legacy?.generatedAt, data.createdAt, data.updatedAt, meta.createTime)
    if (generatedAt) update.generatedAt = generatedAt
  }

  if (legacy) {
    const questions = (legacy.questions || []).map(question => {
      const asked = question.status !== 'not_covered'
      return {
        questionId: String(question.number),
        number: Number(question.number) || 0,
        topic: question.topic || question.area || 'Interview question',
        question: String(question.question || ''),
        asked,
        score: asked && Number.isFinite(Number(question.score)) && question.score !== null ? Number(question.score) : null,
        evidence: question.whatTheySaid || (asked ? '' : 'Not asked in the interview.'),
        quote: (question.evidenceQuotes || [])[0] || '',
      }
    })
    const askedQuestions = Number(legacy.planCoverage?.covered ?? questions.filter(question => question.asked).length)

    Object.assign(update, {
      schemaVersion: 1,
      summary: String(legacy.summary || ''),
      overallScore: legacy.overallScore ?? null,
      areaScores: (legacy.scoresByArea || []).map(area => ({ area: area.area, score: area.score ?? null })),
      questions,
      plannedQuestions: Number(legacy.planCoverage?.total || questions.length || 0),
      askedQuestions,
      strengths: (legacy.strengths || []).map(item => ({
        title: item.title || '',
        text: item.description || '',
        quote: item.quote || '',
        questionNumber: item.question ?? null,
      })),
      concerns: (legacy.concerns || []).map(item => ({
        title: item.title || '',
        text: item.explanation || '',
        followUpQuestion: item.suggestedFollowUp || '',
      })),
      suggestion: { label: legacy.aiSuggestion?.decision || 'Hold for further review', note: legacy.aiSuggestion?.reason || '' },
      evidenceStrength: { level: legacy.evidenceStrength?.level || 'Low', note: legacy.evidenceStrength?.reason || '' },
      report: DELETE_FIELD,
    })
  }

  if ('humanDecision' in data) {
    const decision = convertLegacyDecision(data.humanDecision)
    if (decision && !data.decision) {
      update.decision = decision
      update.decisionHistory = [decision]
    }
    update.humanDecision = DELETE_FIELD
  } else if (legacy && data.decision === undefined) {
    update.decision = null
    update.decisionHistory = []
  }

  return update
}

module.exports = {
  DELETE_FIELD,
  LEGACY_INTERVIEW_STATUSES,
  decisionValue,
  migrateCandidate,
  migrateInterview,
  migrateScreening,
  migrateJob,
  migrateInterviewTranscript,
  migrateInterviewReport,
}
