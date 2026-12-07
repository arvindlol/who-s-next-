'use strict'

/**
 * Data migration to the current data model. Safe to run more than once: documents that are
 * already up to date are left alone. Run it after deploying the functions and BEFORE deploying the
 * web app, because the web app no longer reads the older formats.
 *
 *   cd functions
 *   set GOOGLE_APPLICATION_CREDENTIALS=path\to\service-account.json     (Windows; `export` on macOS/Linux)
 *   node scripts/migrate-v2.js --project <project-id>            # dry run: prints what would change
 *   node scripts/migrate-v2.js --project <project-id> --apply    # writes the changes
 *
 * Optional: set GEMINI_KEY_ENCRYPTION_KEY (same base64 value as the Secret Manager secret) to also
 * re-encrypt version-1 Gemini keys as version 2. Without it, keys are upgraded on next use.
 *
 * What it changes (rules in src/lib/migrations.js, covered by test/migrations.test.js):
 *  - candidates: one resume field (`resumePath`), stored download links removed, skills as a list,
 *    stage names normalised (e.g. "Interview ready" → "Interview Ready", "Selected" → "Hired").
 *  - interviews: older status names and decision labels converted, `round` added.
 *  - interviewTranscripts: `interviewerNotes` → `notes`, `removeContactDetails` → `redacted`.
 *  - interviewReports: older nested reports flattened, `humanDecision` → `decision`, and every
 *    report gets the `generatedAt` the Reports list sorts by.
 *  - screeningReports: missing `status` set to "completed".
 *  - jobs: ready jobs whose file is not a PDF are flagged with fileIssue = "not_pdf".
 */

const { initializeApp } = require('firebase-admin/app')
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore')
const { storagePathFromValue } = require('../src/lib/storagePaths')
const { parseMasterKey, encryptSecret, decryptSecret } = require('../src/lib/crypto')
const migrations = require('../src/lib/migrations')

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const projectIndex = args.indexOf('--project')
const projectId = projectIndex >= 0 ? args[projectIndex + 1] : process.env.GCLOUD_PROJECT

if (!projectId) {
  console.error('Usage: node scripts/migrate-v2.js --project <project-id> [--apply]')
  process.exit(1)
}

initializeApp({ projectId })
const db = getFirestore()

const stats = {}
const count = key => { stats[key] = (stats[key] || 0) + 1 }

/** Converts DELETE_FIELD markers and plain dates/millis into Firestore values. */
function toFirestore(update) {
  return Object.fromEntries(Object.entries(update).map(([key, value]) => {
    if (value === migrations.DELETE_FIELD) return [key, FieldValue.delete()]
    if (value instanceof Date) return [key, Timestamp.fromDate(value)]
    if (key === 'generatedAt' && typeof value === 'number') return [key, Timestamp.fromMillis(value)]
    return [key, value]
  }))
}

/** Prints a dry-run line without the (possibly personal) field values. */
function describe(update) {
  return Object.entries(update)
    .map(([key, value]) => (value === migrations.DELETE_FIELD ? `-${key}` : key))
    .join(', ')
}

/** Applies `handler(data, doc)` to every document of `collection`, in batches of 400. */
async function forEachDoc(collection, handler) {
  const snapshot = await db.collection(collection).get()
  let batch = db.batch()
  let pending = 0
  for (const doc of snapshot.docs) {
    const update = handler(doc.data(), doc)
    if (!update || Object.keys(update).length === 0) continue
    count(`${collection}: updated`)
    if (!apply) {
      console.log(`[dry-run] ${collection}/${doc.id}: ${describe(update)}`)
      continue
    }
    batch.update(doc.ref, { ...toFirestore(update), migratedAt: FieldValue.serverTimestamp() })
    pending += 1
    if (pending === 400) {
      await batch.commit()
      batch = db.batch()
      pending = 0
    }
  }
  if (apply && pending) await batch.commit()
}

async function migrateKeys() {
  if (!process.env.GEMINI_KEY_ENCRYPTION_KEY) {
    console.log('GEMINI_KEY_ENCRYPTION_KEY not set — version-1 keys will be upgraded on next use.')
    return
  }
  const legacySnapshot = await db.collection('systemSecrets').doc('geminiEncryption').get()
  if (!legacySnapshot.exists) {
    console.log('No legacy master key found — nothing to re-encrypt.')
    return
  }
  const legacyKey = parseMasterKey(legacySnapshot.get('masterKey'))
  const newKey = parseMasterKey(process.env.GEMINI_KEY_ENCRYPTION_KEY)

  const secrets = await db.collection('userSecrets').where('encryptionVersion', '==', 1).get()
  for (const doc of secrets.docs) {
    try {
      const apiKey = decryptSecret(doc.data(), legacyKey, doc.id)
      count('userSecrets: re-encrypted')
      if (apply) await doc.ref.update({ ...encryptSecret(apiKey, newKey, doc.id, 2), updatedAt: FieldValue.serverTimestamp() })
    } catch {
      count('userSecrets: could not decrypt (user must re-save key)')
    }
  }

  const remaining = apply ? (await db.collection('userSecrets').where('encryptionVersion', '==', 1).get()).size : -1
  if (apply && remaining === 0) {
    console.log('All keys use version 2. You can now delete systemSecrets/geminiEncryption in the console.')
  }
}

async function main() {
  console.log(`${apply ? 'APPLYING' : 'DRY RUN'} migration on project ${projectId}`)
  await forEachDoc('candidates', (data, doc) => migrations.migrateCandidate(data, doc.id))
  await forEachDoc('interviews', data => migrations.migrateInterview(data))
  await forEachDoc('interviewTranscripts', data => migrations.migrateInterviewTranscript(data))
  await forEachDoc('interviewReports', (data, doc) => migrations.migrateInterviewReport(data, { createTime: doc.createTime }))
  await forEachDoc('screeningReports', data => migrations.migrateScreening(data))
  await forEachDoc('jobs', data => migrations.migrateJob(data, storagePathFromValue))
  await migrateKeys()
  console.log('Summary:', Object.keys(stats).length ? stats : 'everything is already up to date')
  if (!apply) console.log('Nothing was written. Re-run with --apply to make these changes.')
}

main().catch(error => {
  console.error('Migration failed:', error)
  process.exit(1)
})
