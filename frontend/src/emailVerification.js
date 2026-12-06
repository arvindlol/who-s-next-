/**
 * Email-verification state of the signed-in account.
 *
 * The backend reads `email_verified` from the ID token, not from the account. Clicking the link in
 * the verification email changes the account but not the token this browser already holds, so
 * the token has to be refreshed before the backend accepts the account as verified.
 */
import { auth } from './firebase.js'

/**
 * Re-reads the signed-in account and, when it is verified but the current ID token still says
 * otherwise, forces a new token. Resolves to the verified state.
 *
 * @returns {Promise<boolean>}
 */
export async function refreshVerificationState() {
  const current = auth.currentUser
  if (!current) return false
  await current.reload()
  const user = auth.currentUser
  if (!user?.emailVerified) return false

  const { claims } = await user.getIdTokenResult()
  if (claims.email_verified !== true) await user.getIdToken(true)
  return true
}

/** True for a callable error refused only because the token's email was not verified. */
export function isEmailNotVerifiedError(error) {
  return String(error?.code || '').replace(/^functions\//, '') === 'failed-precondition'
    && error?.details?.reason === 'email-not-verified'
}
