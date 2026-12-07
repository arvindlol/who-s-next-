// Run with: npm test. Rules for reading the backend's generation locks (utils/generation.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { generationState, lockExpiry, STOPPED_MESSAGE } from '../src/utils/generation.js'
import { callableErrorMessage } from '../src/services/errorMessages.js'

const NOW = 1_800_000_000_000
const timestamp = ms => ({ toMillis: () => ms })

test('no lock means idle', () => {
  assert.equal(generationState(undefined, NOW).state, 'idle')
  assert.equal(generationState({}, NOW).state, 'idle')
})

test('a running lock before its expiry is running, with its stage', () => {
  const state = generationState({ status: 'running', stage: 'reading', expiresAt: timestamp(NOW + 60_000) }, NOW)
  assert.equal(state.state, 'running')
  assert.equal(state.stage, 'reading')
  assert.equal(state.expiresAt, NOW + 60_000)
})

test('a running lock past its expiry is shown as a stopped, retryable attempt', () => {
  const state = generationState({ status: 'running', expiresAt: timestamp(NOW - 1) }, NOW)
  assert.equal(state.state, 'failed')
  assert.equal(state.message, STOPPED_MESSAGE)
})

test('older locks without expiresAt expire 16 minutes after they started', () => {
  const startedAt = timestamp(NOW - 17 * 60_000)
  assert.equal(lockExpiry({ status: 'running', startedAt }), NOW - 60_000)
  assert.equal(generationState({ status: 'running', startedAt }, NOW).state, 'failed')
  assert.equal(generationState({ status: 'running', startedAt: timestamp(NOW - 60_000) }, NOW).state, 'running')
})

test('a lock with no server timestamps yet still counts as running', () => {
  assert.equal(generationState({ status: 'running', startedAt: null }, NOW).state, 'running')
})

test('a failed lock keeps the server message', () => {
  const state = generationState({ status: 'failed', message: 'Gemini is temporarily busy.' }, NOW)
  assert.deepEqual([state.state, state.message], ['failed', 'Gemini is temporarily busy.'])
})

test('aborted errors from the server are shown as written', () => {
  const message = 'The transcript changed while the report was being generated. Generate the report again.'
  assert.equal(callableErrorMessage({ code: 'functions/aborted', message }), message)
})

test('a running lock reports when it started, for the elapsed-time display', () => {
  const state = generationState({ status: 'running', startedAt: timestamp(NOW - 5_000), expiresAt: timestamp(NOW + 60_000) }, NOW)
  assert.equal(state.startedAt, NOW - 5_000)
})
