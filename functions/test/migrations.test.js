'use strict'

// Unit tests for the data-migration converters in lib/migrations.js.

const test = require('node:test')
const assert = require('node:assert/strict')
const m = require('../src/lib/migrations')
const { storagePathFromValue } = require('../src/lib/storagePaths')

const DELETE = m.DELETE_FIELD
const at = ms => ({ toMillis: () => ms })

test('candidates: stored download links are removed and the path is kept', () => {
  const url = 'https://firebasestorage.googleapis.com/v0/b/bucket/o/resumes%2Fuid%2FAbCdEfGhIjKlMnOpQrSt-1700000000000-cv.pdf?alt=media&token=t'
  const update = m.migrateCandidate({ resumeUrl: url, status: 'Screening', ratingSum: 0, ratingCount: 0 }, 'AbCdEfGhIjKlMnOpQrSt')
  assert.equal(update.resumePath, 'resumes/uid/AbCdEfGhIjKlMnOpQrSt-1700000000000-cv.pdf')
  assert.equal(update.resumeUrl, DELETE)
  assert.equal(update.resumeName, 'cv.pdf')
})

test('candidates: stages and skills are normalised; up-to-date candidates are unchanged', () => {
  assert.deepEqual(m.migrateCandidate({ status: 'Selected', skills: 'Java, SQL', ratingSum: 0, ratingCount: 0 }, 'c'), {
    status: 'Hired',
    skills: ['Java', 'SQL'],
  })
  assert.deepEqual(m.migrateCandidate({ status: 'Offer', skills: [], ratingSum: 1, ratingCount: 1, resumePath: '' }, 'c'), {})
})

test('interviews: older statuses and decision labels are converted', () => {
  assert.deepEqual(m.migrateInterview({ status: 'report_generating', round: 1 }), { status: 'transcript_submitted' })
  assert.deepEqual(m.migrateInterview({ status: 'transcript_ready', round: 2 }), { status: 'plan_approved' })
  assert.deepEqual(m.migrateInterview({ status: 'decided', decision: 'Do not progress', round: 1 }), { decision: 'reject' })
  assert.deepEqual(m.migrateInterview({ status: 'decided', decision: 'offer' }), { round: 1 })
})

test('transcripts: older field names are renamed', () => {
  assert.deepEqual(m.migrateInterviewTranscript({ interviewerNotes: 'Context', removeContactDetails: false }), {
    notes: 'Context',
    interviewerNotes: DELETE,
    redacted: false,
    removeContactDetails: DELETE,
  })
  assert.deepEqual(m.migrateInterviewTranscript({ notes: '', redacted: true }), {})
})

test('reports: an older nested report is flattened, with its decision and a generatedAt', () => {
  const update = m.migrateInterviewReport({
    report: {
      summary: 'Solid answers.',
      overallScore: 3.5,
      aiSuggestion: { decision: 'Move to next stage', reason: 'Good fit' },
      planCoverage: { total: 3, covered: 2 },
      evidenceStrength: { level: 'Medium', reason: 'Two answers short' },
      scoresByArea: [{ area: 'Java', score: 4 }],
      questions: [
        { number: 1, topic: 'Java', status: 'covered', score: 4, whatTheySaid: 'Explained GC', evidenceQuotes: ['I use ZGC'] },
        { number: 2, topic: 'SQL', status: 'not_covered', score: null },
      ],
      strengths: [{ title: 'JVM', description: 'Deep knowledge', quote: 'I use ZGC', question: 1 }],
      concerns: [{ title: 'SQL', explanation: 'Not covered', suggestedFollowUp: 'Ask about joins' }],
    },
    humanDecision: { decision: 'Move to offer', note: 'Strong', recordedBy: 'uid', recordedAt: at(5) },
    createdAt: at(1),
  })

  assert.equal(update.summary, 'Solid answers.')
  assert.equal(update.generatedAt.toMillis(), 1)
  assert.equal(update.plannedQuestions, 3)
  assert.equal(update.askedQuestions, 2)
  assert.deepEqual(update.questions.map(question => [question.number, question.asked, question.score]), [[1, true, 4], [2, false, null]])
  assert.equal(update.questions[0].quote, 'I use ZGC')
  assert.deepEqual(update.suggestion, { label: 'Move to next stage', note: 'Good fit' })
  assert.equal(update.decision.value, 'offer')
  assert.equal(update.decision.label, 'Move to offer')
  assert.deepEqual(update.decisionHistory, [update.decision])
  assert.equal(update.report, DELETE)
  assert.equal(update.humanDecision, DELETE)
})

test('reports: a current report only gains a missing generatedAt; a complete one is unchanged', () => {
  const updatedAt = at(9)
  assert.deepEqual(m.migrateInterviewReport({ summary: 'x', updatedAt }), { generatedAt: updatedAt })
  assert.equal(m.migrateInterviewReport({ summary: 'x' }, { createTime: at(3) }).generatedAt.toMillis(), 3)
  assert.deepEqual(m.migrateInterviewReport({ summary: 'x', generatedAt: at(1), decision: null }), {})
})

test('jobs and screenings keep their earlier rules', () => {
  assert.deepEqual(m.migrateJob({ status: 'ready', originalFilename: 'jd.docx' }, storagePathFromValue), { fileIssue: 'not_pdf' })
  assert.equal(m.migrateJob({ status: 'ready', originalFilename: 'jd.pdf' }, storagePathFromValue), null)
  assert.deepEqual(m.migrateScreening({}), { status: 'completed' })
  assert.equal(m.migrateScreening({ status: 'running' }), null)
})

test('decision values accept values and older labels', () => {
  assert.equal(m.decisionValue('another'), 'another')
  assert.equal(m.decisionValue('Another interview'), 'another')
  assert.equal(m.decisionValue('unknown'), '')
})
