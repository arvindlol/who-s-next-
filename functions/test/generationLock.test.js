'use strict'

// Unit tests for the generation-lock rules in lib/generationLock.js (no Firestore needed).

const test = require('node:test')
const assert = require('node:assert/strict')
const { GENERATION_LOCK_GRACE_MS, FUNCTION_TIMEOUTS } = require('../src/config')
const { LEGACY_LOCK_MS, toMillis, lockDurationMs, isLockActive, ownsLock } = require('../src/lib/generationLock')

const NOW = 1_800_000_000_000
const timestamp = ms => ({ toMillis: () => ms })

test('a lock lasts the function timeout plus the grace period', () => {
  assert.equal(lockDurationMs(900), 900_000 + GENERATION_LOCK_GRACE_MS)
  // The lock must outlive the function, or a second run could start while the first still works.
  for (const seconds of Object.values(FUNCTION_TIMEOUTS)) assert.ok(lockDurationMs(seconds) > seconds * 1000)
})

test('a running lock is active until it expires', () => {
  assert.equal(isLockActive({ status: 'running', expiresAt: timestamp(NOW + 1) }, NOW), true)
  assert.equal(isLockActive({ status: 'running', expiresAt: timestamp(NOW) }, NOW), false)
  assert.equal(isLockActive({ status: 'running', expiresAt: timestamp(NOW - 1) }, NOW), false)
})

test('failed or missing locks are never active', () => {
  assert.equal(isLockActive(undefined, NOW), false)
  assert.equal(isLockActive({ status: 'failed', expiresAt: timestamp(NOW + 60_000) }, NOW), false)
})

test('older locks without expiresAt fall back to startedAt', () => {
  assert.equal(isLockActive({ status: 'running', startedAt: timestamp(NOW - 60_000) }, NOW), true)
  assert.equal(isLockActive({ status: 'running', startedAt: timestamp(NOW - LEGACY_LOCK_MS - 1) }, NOW), false)
  assert.equal(isLockActive({ status: 'running' }, NOW), false)
})

test('only the run that took a lock owns it', () => {
  assert.equal(ownsLock({ runId: 'run-1' }, 'run-1'), true)
  assert.equal(ownsLock({ runId: 'run-2' }, 'run-1'), false)
  assert.equal(ownsLock(undefined, 'run-1'), false)
  assert.equal(ownsLock({ runId: undefined }, undefined), false)
})

test('toMillis accepts Timestamps, Dates and numbers', () => {
  assert.equal(toMillis(timestamp(5)), 5)
  assert.equal(toMillis(new Date(7)), 7)
  assert.equal(toMillis(9), 9)
  assert.equal(toMillis(null), 0)
})
