/**
 * Firebase initialisation for the web app.
 *
 * All project settings come from Vite env files, one per environment:
 *   - `.env.development`  → `npm run dev`      (development project)
 *   - `.env.production`   → `npm run build`    (production project; copy `.env.production.example`)
 *   - `.env.emulators`    → `npm run dev:emulators` (local emulators, demo project)
 * `vite.config.js` stops the dev server or build when a required value is missing, so the app
 * can never silently talk to the wrong project.
 *
 * The web config is public by design; security comes from Auth, the security rules and App Check.
 */
import { initializeApp } from 'firebase/app'
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore'
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions'
import { connectStorageEmulator, getStorage } from 'firebase/storage'

const env = import.meta.env

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
}

/** Region the Cloud Functions are deployed to; must match FUNCTIONS_REGION in functions/.env.<alias>. */
export const FUNCTIONS_REGION = env.VITE_FUNCTIONS_REGION
export const USE_EMULATORS = env.VITE_USE_EMULATORS === 'true'

const app = initializeApp(firebaseConfig)

// App Check proves requests come from this web app. Enable it after creating a reCAPTCHA Enterprise
// key in the Firebase console, then set ENFORCE_APP_CHECK=true for the functions.
if (!USE_EMULATORS && env.VITE_APPCHECK_SITE_KEY) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(env.VITE_APPCHECK_SITE_KEY),
    isTokenAutoRefreshEnabled: true,
  })
}

/** Firebase Authentication instance. */
export const auth = getAuth(app)
/** Cloud Firestore instance. */
export const db = getFirestore(app)
/** Cloud Storage instance. */
export const storage = getStorage(app)
/** Cloud Functions instance for FUNCTIONS_REGION. */
export const functions = getFunctions(app, FUNCTIONS_REGION)

if (USE_EMULATORS) {
  const host = env.VITE_EMULATOR_HOST || '127.0.0.1'
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true })
  connectFirestoreEmulator(db, host, 8080)
  connectStorageEmulator(storage, host, 9199)
  connectFunctionsEmulator(functions, host, 5001)
}
