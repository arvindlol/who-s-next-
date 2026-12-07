'use strict'

// Contract between the web app and the backend. These tests fail when one side is renamed or
// extended without the other: a mismatch here is exactly the kind of bug that sends the web app
// to a function that does not exist, or to an old deployed one.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const backendStatuses = require('../src/lib/statuses')

const ROOT = path.join(__dirname, '..', '..')
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8')

// Exports of functions/index.js that are not called by the web app (scheduled jobs).
const SCHEDULED = new Set(['nightlyCleanup'])

test('every function the web app calls is exported by the backend, and every callable is used', () => {
  const called = [...read('frontend/src/services/api.js').matchAll(/callable\('(\w+)'/g)].map(match => match[1])
  const exported = Object.keys(require('../index.js'))

  assert.ok(called.length > 0, 'no callable names found in api.js')
  assert.deepEqual(called.filter(name => !exported.includes(name)), [], 'called by the web app but not exported')
  assert.deepEqual(
    exported.filter(name => !SCHEDULED.has(name) && !called.includes(name)),
    [],
    'exported callables the web app never calls (remove them or add them to api.js)',
  )
})

test('frontend and backend use the same candidate stages, interview statuses and decisions', async () => {
  const frontend = await import(pathToFileURL(path.join(ROOT, 'frontend/src/constants/statuses.js')).href)

  assert.deepEqual(frontend.CANDIDATE_STAGES, [...backendStatuses.CANDIDATE_STAGES])
  assert.deepEqual(Object.values(frontend.INTERVIEW_STATUS), Object.values(backendStatuses.INTERVIEW_STATUS))
  assert.deepEqual(
    frontend.DECISIONS.map(decision => [decision.value, decision.label]),
    Object.entries(backendStatuses.DECISIONS).map(([value, decision]) => [value, decision.label]),
  )
})

test('the Firestore rules accept exactly the candidate stages the app uses', () => {
  const rule = read('firestore.rules').match(/function knownStage\(value\) \{\s*return value in \[([^\]]+)\]/)
  assert.ok(rule, 'knownStage() not found in firestore.rules')
  const stages = [...rule[1].matchAll(/'([^']+)'/g)].map(match => match[1])
  assert.deepEqual(stages, [...backendStatuses.CANDIDATE_STAGES])
})

test('request fields sent by the web app match what the backend validators read', () => {
  const services = read('frontend/src/services/interviews.js')
  const validation = read('functions/src/lib/validation.js')

  // submitTranscript: { interviewId, transcript, notes, redactContacts }
  for (const field of ['transcript', 'notes', 'redactContacts']) {
    assert.match(validation, new RegExp(`value\\?\\.${field}\\b`), `validator does not read ${field}`)
  }
  assert.match(services, /api\.submitTranscript\(\{\s*interviewId,\s*transcript,\s*notes,\s*redactContacts,\s*\}\)/)

  // saveHiringDecision: { interviewId, decision, reason }
  for (const field of ['decision', 'reason']) {
    assert.match(validation, new RegExp(`value\\?\\.${field}\\b`), `validator does not read ${field}`)
  }
  assert.match(services, /api\.saveHiringDecision\(\{\s*interviewId,\s*decision,\s*reason,\s*\}\)/)
})
