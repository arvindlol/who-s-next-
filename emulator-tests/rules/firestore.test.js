'use strict'

// Firestore security-rules tests. Run with `npm test` in this folder: it starts the Firestore and
// Storage emulators for the demo project, runs these tests and stops the emulators again.

const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const firebase = require('firebase/compat/app').default
require('firebase/compat/firestore') // registers firebase.firestore.FieldValue
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing')

const OWNER = 'owner-uid'
const OTHER = 'other-uid'
const serverTime = () => firebase.firestore.FieldValue.serverTimestamp()

let env

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-shortlyst',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8') },
  })
})
test.after(() => env?.cleanup())
test.beforeEach(() => env.clearFirestore())

/** Firestore client for a signed-in user with a verified email. */
const dbAs = uid => env.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore()

/** Writes test data with the rules turned off (as the Cloud Functions' Admin SDK does). */
async function seed(collection, id, data) {
  await env.withSecurityRulesDisabled(async context => {
    await context.firestore().collection(collection).doc(id).set(data)
  })
}

function candidate(overrides = {}) {
  return {
    ownerId: OWNER,
    name: 'Test Candidate',
    role: 'Engineer',
    email: 'candidate@example.com',
    phone: '',
    skills: ['Java'],
    status: 'Screening',
    additionalinformation: '',
    resumeName: '',
    resumePath: '',
    ratingSum: 0,
    ratingCount: 0,
    createdAt: serverTime(),
    updatedAt: serverTime(),
    ...overrides,
  }
}

// ---------- candidates ----------

test('an owner can create and read a valid candidate; others cannot read it', async () => {
  const ref = dbAs(OWNER).collection('candidates').doc('c1')
  await assertSucceeds(ref.set(candidate()))
  await assertSucceeds(ref.get())
  await assertFails(dbAs(OTHER).collection('candidates').doc('c1').get())
})

test('a candidate cannot be created for another user', async () => {
  await assertFails(dbAs(OTHER).collection('candidates').doc('c1').set(candidate()))
})

test('a candidate stage must be one of the known stages', async () => {
  await assertFails(dbAs(OWNER).collection('candidates').doc('c1').set(candidate({ status: 'Anything' })))
})

test('a candidate with an older stage name can still be edited while the stage is unchanged', async () => {
  await seed('candidates', 'c1', { ...candidate(), status: 'Interview ready', createdAt: new Date(), updatedAt: new Date() })
  const ref = dbAs(OWNER).collection('candidates').doc('c1')
  await assertSucceeds(ref.update({ name: 'Renamed', updatedAt: serverTime() }))
  await assertFails(ref.update({ status: 'Not a stage' }))
  await assertSucceeds(ref.update({ status: 'Interview Ready' }))
})

test('createdAt cannot be changed after creation', async () => {
  await seed('candidates', 'c1', { ...candidate(), createdAt: new Date(1_000), updatedAt: new Date(1_000) })
  await assertFails(dbAs(OWNER).collection('candidates').doc('c1').update({ createdAt: new Date(2_000) }))
})

test('candidates cannot be deleted directly (only through the deleteCandidate function)', async () => {
  await seed('candidates', 'c1', { ...candidate(), createdAt: new Date(), updatedAt: new Date() })
  await assertFails(dbAs(OWNER).collection('candidates').doc('c1').delete())
  // Soft delete (hiding it for the undo window) is allowed.
  await assertSucceeds(dbAs(OWNER).collection('candidates').doc('c1').update({ deletedAt: serverTime() }))
})

test('activity entries are append-only and must be stamped with the server time', async () => {
  await seed('candidates', 'c1', { ...candidate(), createdAt: new Date(), updatedAt: new Date() })
  const activity = dbAs(OWNER).collection('candidates').doc('c1').collection('activity')
  const entry = { type: 'note', text: 'Called the candidate', by: 'Recruiter', byUid: OWNER, createdAt: serverTime() }

  await assertSucceeds(activity.doc('a1').set(entry))
  await assertFails(activity.doc('a2').set({ ...entry, createdAt: new Date(0) }))
  await assertFails(activity.doc('a1').update({ text: 'Changed' }))
  await assertFails(activity.doc('a1').delete())
  await assertFails(dbAs(OTHER).collection('candidates').doc('c1').collection('activity').doc('a3').set({ ...entry, byUid: OTHER }))
})

// ---------- jobs ----------

function job(overrides = {}) {
  return {
    ownerId: OWNER,
    title: 'Senior Engineer',
    originalFilename: 'jd.pdf',
    storagePath: `users/${OWNER}/jobs/j1/jd.pdf`,
    fileType: 'application/pdf',
    fileSize: 1000,
    additionalCriteria: [],
    status: 'uploading',
    createdAt: serverTime(),
    updatedAt: serverTime(),
    ...overrides,
  }
}

test('an owner can create a job whose file lives under their own folder', async () => {
  await assertSucceeds(dbAs(OWNER).collection('jobs').doc('j1').set(job()))
  await assertFails(dbAs(OWNER).collection('jobs').doc('j2').set(job({ storagePath: `users/${OTHER}/jobs/j2/jd.pdf` })))
})

test('a new job must start as uploading, and its file path cannot change later', async () => {
  await assertFails(dbAs(OWNER).collection('jobs').doc('j1').set(job({ status: 'ready' })))
  await seed('jobs', 'j1', { ...job(), createdAt: new Date(1_000), updatedAt: new Date(1_000) })
  const ref = dbAs(OWNER).collection('jobs').doc('j1')
  await assertSucceeds(ref.update({ status: 'ready', updatedAt: serverTime() }))
  await assertFails(ref.update({ storagePath: `users/${OWNER}/jobs/j1/other.pdf` }))
})

test('jobs cannot be deleted directly (only through the deleteJob function)', async () => {
  await seed('jobs', 'j1', { ...job(), createdAt: new Date(), updatedAt: new Date() })
  await assertFails(dbAs(OWNER).collection('jobs').doc('j1').delete())
})

// ---------- server-written collections ----------

for (const collection of ['screeningReports', 'interviews', 'interviewTranscripts', 'interviewReports']) {
  test(`${collection}: readable by the owner only, never writable by clients`, async () => {
    await seed(collection, 'd1', { ownerId: OWNER, value: 1 })
    await assertSucceeds(dbAs(OWNER).collection(collection).doc('d1').get())
    await assertFails(dbAs(OTHER).collection(collection).doc('d1').get())
    await assertFails(dbAs(OWNER).collection(collection).doc('d1').update({ value: 2 }))
    await assertFails(dbAs(OWNER).collection(collection).doc('d2').set({ ownerId: OWNER }))
  })
}

test('backend-only collections are closed to clients, even their owner', async () => {
  await seed('userSecrets', OWNER, { encryptedKey: 'x' })
  await seed('aiRequestDiagnostics', 'd1', { ownerId: OWNER })
  await seed('rateLimits', `${OWNER}_finalReport`, { ownerId: OWNER })
  await assertFails(dbAs(OWNER).collection('userSecrets').doc(OWNER).get())
  await assertFails(dbAs(OWNER).collection('aiRequestDiagnostics').doc('d1').get())
  await assertFails(dbAs(OWNER).collection('rateLimits').doc(`${OWNER}_finalReport`).get())
})

test('signed-out visitors can read nothing', async () => {
  await seed('candidates', 'c1', { ...candidate(), createdAt: new Date(), updatedAt: new Date() })
  await assertFails(env.unauthenticatedContext().firestore().collection('candidates').doc('c1').get())
})

test('the users profile document is limited to its own user', async () => {
  const profile = { uid: OWNER, name: 'Recruiter', email: `${OWNER}@example.com`, createdAt: serverTime(), updatedAt: serverTime() }
  await assertSucceeds(dbAs(OWNER).collection('users').doc(OWNER).set(profile))
  await assertFails(dbAs(OTHER).collection('users').doc(OWNER).get())
  await assertFails(dbAs(OWNER).collection('users').doc(OWNER).set({ ...profile, email: 'someone-else@example.com' }))
})
