/**
 * Authentication context: current user, sign-in/up/out, password reset and email verification.
 * Also keeps `users/{uid}` (name, email) in step with the Firebase Auth account.
 */
import { useEffect, useState } from 'react'
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  updateProfile,
} from 'firebase/auth'
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { auth, db } from './firebase.js'
import { AuthContext } from './authContext.js'
import { refreshVerificationState } from './emailVerification.js'

const cap = text => (text ? text.charAt(0).toUpperCase() + text.slice(1) : '')

function emailPrefix(fbUser) {
  return fbUser?.email ? cap(fbUser.email.split('@')[0]) : 'User'
}

function formatUser(fbUser, nameOverride = '') {
  if (!fbUser) return null
  return {
    uid: fbUser.uid,
    email: fbUser.email,
    displayName: nameOverride || fbUser.displayName,
    name: nameOverride || fbUser.displayName || emailPrefix(fbUser),
    emailVerified: Boolean(fbUser.emailVerified),
    raw: fbUser,
  }
}

/**
 * Keeps users/{uid} in step with the Auth account. An existing name is never replaced by the
 * email prefix — only an explicit `nameOverride` (sign-up) changes it.
 */
async function syncUserProfile(fbUser, nameOverride = '') {
  if (!fbUser) return

  const ref = doc(db, 'users', fbUser.uid)
  const existing = await getDoc(ref)
  const storedName = existing.exists() ? existing.get('name') : ''
  const name = (nameOverride.trim() || storedName || fbUser.displayName || emailPrefix(fbUser)).slice(0, 100)

  const profile = { uid: fbUser.uid, name, email: fbUser.email, updatedAt: serverTimestamp() }
  if (!existing.exists()) profile.createdAt = serverTimestamp()

  await setDoc(ref, profile, { merge: true })
}

/** Provides the signed-in user and the auth actions to the app (read them with useAuth()). */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, currentUser => {
      if (currentUser) {
        syncUserProfile(currentUser).catch(err => {
          console.error('Could not sync user profile:', err?.code || err)
        })
      }
      setUser(current => {
        // Keep a name set during sign-up even if Auth reports the user before updateProfile finishes.
        const keepName = current?.uid === currentUser?.uid ? current?.displayName : ''
        return formatUser(currentUser, currentUser?.displayName ? '' : keepName)
      })
      setLoading(false)
    })
    return () => unsubscribe()
  }, [])

  // A refreshed ID token (for example after an API call retried for verification) can carry a new
  // verified state; keep `user.emailVerified` in step so the banner and Profile update by themselves.
  useEffect(() => onIdTokenChanged(auth, currentUser => {
    setUser(previous => (previous && currentUser && previous.uid === currentUser.uid
      && previous.emailVerified !== Boolean(currentUser.emailVerified)
      ? formatUser(currentUser, previous.displayName || '')
      : previous))
  }), [])

  // The verification link opens in another tab, which this session does not hear about. While the
  // email is unverified, check again whenever the user comes back to this tab.
  const unverified = Boolean(user && !user.emailVerified)
  useEffect(() => {
    if (!unverified) return undefined
    const recheck = () => {
      if (document.visibilityState !== 'visible') return
      refreshVerificationState()
        .then(verified => verified && setUser(previous => formatUser(auth.currentUser, previous?.displayName || '')))
        .catch(() => {})
    }
    window.addEventListener('focus', recheck)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      window.removeEventListener('focus', recheck)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [unverified])

  const signIn = async ({ email, password }) => {
    const credential = await signInWithEmailAndPassword(auth, email, password)
    const formatted = formatUser(credential.user)
    setUser(formatted)
    return formatted
  }

  const signUp = async ({ email, password, name }) => {
    const credential = await createUserWithEmailAndPassword(auth, email, password)
    const cleanName = name?.trim() || ''
    if (cleanName) {
      try {
        await updateProfile(credential.user, { displayName: cleanName })
      } catch (err) {
        console.warn('Could not set the display name:', err?.code || err)
      }
    }
    await syncUserProfile(credential.user, cleanName)
    // AI features need a verified email; a failed send can be retried from the banner.
    await sendEmailVerification(credential.user).catch(err => {
      console.warn('Verification email not sent:', err?.code || err)
    })
    const formatted = formatUser(credential.user, cleanName)
    setUser(formatted)
    return formatted
  }

  const signOut = async () => {
    await fbSignOut(auth)
    setUser(null)
  }

  const resetPassword = email => sendPasswordResetEmail(auth, email)

  /** Sends the verification email again to the signed-in user. */
  const resendVerification = () => sendEmailVerification(auth.currentUser)

  /**
   * Re-reads the account after the user clicked the verification link, and refreshes the ID token
   * so the backend sees `email_verified: true` straight away. Resolves to the new verified state.
   */
  const refreshVerification = async () => {
    const verified = await refreshVerificationState()
    setUser(previous => formatUser(auth.currentUser, previous?.displayName || ''))
    return verified
  }

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signUp, signOut, resetPassword, resendVerification, refreshVerification }}>
      {children}
    </AuthContext.Provider>
  )
}

