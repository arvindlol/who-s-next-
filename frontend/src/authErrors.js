/**
 * Password rule and user-facing messages for Firebase Auth errors, shared by the sign-in,
 * sign-up and profile pages.
 */

// Must not be lower than the password policy in Firebase console → Authentication → Settings.
export const MIN_PASSWORD_LENGTH = 10

/** User-facing message for a Firebase Auth error. */
export function getAuthErrorMessage(err) {
  if (!err) return ''
  switch (err.code || '') {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.'
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'Incorrect email or password. Please check your credentials.'
    case 'auth/email-already-in-use':
      return 'An account already exists with this email address.'
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements':
      return `Use a stronger password: at least ${MIN_PASSWORD_LENGTH} characters, including letters and numbers.`
    case 'auth/network-request-failed':
      return 'Network connection error. Please check your internet connection.'
    case 'auth/too-many-requests':
      return 'Too many attempts. Please try again later.'
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support.'
    case 'auth/operation-not-allowed':
      return 'Email/password sign-in is not enabled for this project.'
    case 'auth/missing-email':
      return 'Enter your email address first.'
    default:
      return err.message?.replace(/^Firebase:\s*/i, '').replace(/\s*\(auth\/[^)]+\)\.?$/i, '')
        || 'Authentication failed. Please try again.'
  }
}
