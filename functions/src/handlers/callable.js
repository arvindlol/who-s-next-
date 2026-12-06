'use strict'

/**
 * Shared wrapper for every callable Cloud Function.
 *
 * It applies the common deploy options (region, limits, App Check), checks the caller's identity
 * before the handler runs, and turns errors into HttpsErrors the web app can show:
 * AppErrors keep their code and message; anything unexpected becomes a generic 'internal' error,
 * so internal details never reach the browser.
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https')
const { logger } = require('firebase-functions')
const { AppError } = require('../lib/appError')
const { assertVerifiedEmail, assertRecentLogin } = require('../lib/authChecks')
const { ENFORCE_APP_CHECK, REQUIRE_VERIFIED_EMAIL, RECENT_LOGIN_MAX_AGE_SECONDS } = require('../config')
const { FUNCTIONS_REGION } = require('../params')

const BASE_OPTIONS = {
  region: FUNCTIONS_REGION,
  timeoutSeconds: 60,
  memory: '256MiB',
  maxInstances: 10,
  // Callable functions must be publicly invocable; authentication is checked below.
  invoker: 'public',
  enforceAppCheck: ENFORCE_APP_CHECK,
}

/**
 * Defines an authenticated callable function.
 *
 * @param {string} name Function name, used in logs.
 * @param {object} options Cloud Functions options (timeoutSeconds, memory, secrets…), plus:
 * @param {boolean} [options.verifiedEmail=true] Refuse callers whose email is not verified.
 *   Turned off only for actions every account must keep, such as deleting its own data.
 * @param {boolean} [options.recentLogin=false] Require a sign-in within the last
 *   RECENT_LOGIN_MAX_AGE_SECONDS (for destructive account actions).
 * @param {(data: object, context: { uid: string, token: object, request: object }) => Promise<any>} handler
 * @returns {import('firebase-functions/v2/https').CallableFunction}
 */
function callable(name, options, handler) {
  const { verifiedEmail = true, recentLogin = false, ...functionOptions } = options

  return onCall({ ...BASE_OPTIONS, ...functionOptions }, async request => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Your session has expired. Sign in again to continue.')
    const token = request.auth.token || {}

    try {
      if (verifiedEmail && REQUIRE_VERIFIED_EMAIL) assertVerifiedEmail(token)
      if (recentLogin) assertRecentLogin(token, Date.now(), RECENT_LOGIN_MAX_AGE_SECONDS)
      return await handler(request.data || {}, { uid: request.auth.uid, token, request })
    } catch (error) {
      if (error instanceof HttpsError) throw error
      if (error instanceof AppError) throw new HttpsError(error.code, error.message, error.details)
      if (error?.code === 6 || error?.code === 'already-exists') {
        throw new HttpsError('already-exists', 'This request was already submitted.')
      }

      logger.error(`Unhandled error in ${name}.`, {
        uid: request.auth.uid,
        error: error?.message?.slice(0, 300) || error?.name || 'UnknownError',
      })
      throw new HttpsError('internal', 'Something went wrong on the server. Please try again.')
    }
  })
}

module.exports = { callable }
