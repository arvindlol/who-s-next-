'use strict'

// Unit tests for the ID-token checks in lib/authChecks.js.

const test = require('node:test')
const assert = require('node:assert/strict')
const { assertVerifiedEmail, assertRecentLogin } = require('../src/lib/authChecks')

const NOW = 1_800_000_000_000

test('verified emails pass; unverified or missing claims are refused with a reason', () => {
  assert.doesNotThrow(() => assertVerifiedEmail({ email_verified: true }))
  for (const token of [{ email_verified: false }, {}, undefined]) {
    assert.throws(() => assertVerifiedEmail(token), error => error.code === 'failed-precondition' && error.details.reason === 'email-not-verified')
  }
})

test('a sign-in within the allowed age passes', () => {
  assert.doesNotThrow(() => assertRecentLogin({ auth_time: NOW / 1000 - 60 }, NOW, 300))
})

test('an old or missing sign-in time is refused with a reason', () => {
  for (const token of [{ auth_time: NOW / 1000 - 301 }, {}, undefined]) {
    assert.throws(() => assertRecentLogin(token, NOW, 300), error => error.details.reason === 'recent-login-required')
  }
})
