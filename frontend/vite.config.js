/**
 * Vite configuration.
 *
 * Besides the React plugin, this file refuses to start the dev server or build the app when the
 * Firebase settings for the current mode are missing, so a build can never fall back to the wrong
 * Firebase project. See frontend/src/firebase.js for which env file each mode reads.
 */
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const REQUIRED_ENV = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_FUNCTIONS_REGION',
]

/** Throws a readable error listing the settings that are missing or still placeholders. */
function assertFirebaseEnv(mode) {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const missing = REQUIRED_ENV.filter(name => !env[name] || env[name].startsWith('<'))
  if (missing.length) {
    throw new Error(
      `Missing Firebase settings for mode "${mode}": ${missing.join(', ')}.\n`
      + `Add them to frontend/.env.${mode} (for production, copy .env.production.example to .env.production).`,
    )
  }
}

// Libraries in their own long-cached files: they change far less often than the app code, so
// returning users re-download only the app after a release.
const VENDOR_CHUNKS = [
  { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/, priority: 30 },
  { name: 'vendor-firestore', test: /node_modules[\\/]@firebase[\\/]firestore/, priority: 20 },
  { name: 'vendor-firebase', test: /node_modules[\\/](@firebase|firebase)[\\/]/, priority: 10 },
]

export default defineConfig(({ mode, isPreview }) => {
  // `vite preview` only serves an existing build, so the settings were already checked when it was built.
  if (!isPreview) assertFirebaseEnv(mode)
  return {
    plugins: [react()],
    build: {
      rolldownOptions: { output: { codeSplitting: { groups: VENDOR_CHUNKS } } },
    },
  }
})
