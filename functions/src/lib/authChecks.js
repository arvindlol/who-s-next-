'use strict'

/**
 * Checks on the caller's Firebase ID token claims. Pure functions, so they can be unit-tested.
 * `details.reason` lets the web app react (show the verification banner, ask for the password).
 */

const { fail } = require('./appError')

/**
 * Refuses callers whose email address has not been verified.
 *
 * @param {{ email_verified?: boolean }} token Decoded ID token.
 * @throws {AppError} 'failed-precondition' with details.reason 'email-not-verified'.
 */
function assertVerifiedEmail(token) {
  if (token?.email_verified !== true) {
    fail('failed-precondition', 'Verify your email address first: open the link we sent you, then choose “I’ve verified”.', { reason: 'email-not-verified' })
  }
}

/**
 * Refuses callers who signed in longer ago than `maxAgeSeconds`.
 *
 * @param {{ auth_time?: number }} token Decoded ID token; `auth_time` is in seconds.
 * @param {number} nowMs Current time in milliseconds.
 * @param {number} maxAgeSeconds Allowed age of the sign-in.
 * @throws {AppError} 'failed-precondition' with details.reason 'recent-login-required'.
 */
function assertRecentLogin(token, nowMs, maxAgeSeconds) {
  const signedInAt = Number(token?.auth_time) || 0
  if (!signedInAt || nowMs / 1000 - signedInAt > maxAgeSeconds) {
    fail('failed-precondition', 'For your security, enter your password again to continue.', { reason: 'recent-login-required' })
  }
}

module.exports = { assertVerifiedEmail, assertRecentLogin }
