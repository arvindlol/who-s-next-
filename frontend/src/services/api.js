/**
 * Typed entry points to the backend's callable Cloud Functions.
 *
 * Each key below is the name the pages use; the first argument to `callable` is the exact name
 * the function is exported under in `functions/index.js`. Both must match, otherwise the call
 * fails with "not-found".
 *
 * Client timeouts are slightly longer than each function's server timeout, so the server's own
 * error message (for example a Gemini timeout) reaches the user instead of a generic client one.
 */
import { httpsCallable } from 'firebase/functions'
import { functions } from '../firebase.js'
import { isEmailNotVerifiedError, refreshVerificationState } from '../emailVerification.js'

/**
 * Wraps a callable function so it resolves to the response data.
 *
 * If the server refuses the call only because the ID token says the email is unverified, the
 * account is re-read once: when it has been verified since the token was issued, the token is
 * refreshed and the call is sent again, so the user does not have to sign out and in.
 *
 * @param {string} name Exported function name in `functions/index.js`.
 * @param {number} [timeout] Client timeout in milliseconds.
 * @returns {(data?: object) => Promise<any>} Calls the function and returns `result.data`.
 */
function callable(name, timeout) {
  const fn = httpsCallable(functions, name, timeout ? { timeout } : undefined)
  return async (data = {}) => {
    try {
      return (await fn(data)).data
    } catch (error) {
      if (!isEmailNotVerifiedError(error)) throw error
      const verified = await refreshVerificationState().catch(() => false)
      if (!verified) throw error
      return (await fn(data)).data
    }
  }
}

/** Callable functions by page-facing name. Each resolves to the function’s response data. */
export const api = {
  geminiKey: callable('validateGeminiKey', 30_000),
  runScreening: callable('runScreening', 1_860_000),
  startInterviewPlan: callable('startInterviewPlan', 70_000),
  generateInterviewPlan: callable('generateInterviewPlan', 960_000),
  updateInterviewPlan: callable('updateInterviewPlan', 70_000),
  approveInterviewPlan: callable('approveInterviewPlan', 70_000),
  submitTranscript: callable('submitTranscript', 70_000),
  generateFinalReport: callable('generateFinalReport', 960_000),
  saveHiringDecision: callable('saveHiringDecision', 70_000),
  deleteCandidate: callable('deleteCandidate', 320_000),
  deleteJob: callable('deleteJob', 320_000),
  deleteAccount: callable('deleteAccount', 560_000),
}
