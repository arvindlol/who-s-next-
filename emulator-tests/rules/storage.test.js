'use strict'

// Cloud Storage security-rules tests (resumes and job descriptions). Run with `npm test`.

const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
require('firebase/compat/storage')
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing')

const OWNER = 'owner-uid'
const OTHER = 'other-uid'
const CANDIDATE_ID = 'AbCdEfGhIjKlMnOpQrSt' // 20-character Firestore auto-ID
const PDF = new Uint8Array(Buffer.from('%PDF-1.4 test file'))
const PDF_TYPE = { contentType: 'application/pdf' }

let env

test.before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-shortlyst',
    storage: { rules: fs.readFileSync(path.join(__dirname, '..', '..', 'storage.rules'), 'utf8') },
  })
})
test.after(() => env?.cleanup())
test.beforeEach(() => env.clearStorage())

const storageAs = uid => env.authenticatedContext(uid).storage()

test('an owner can upload, read and delete a PDF resume in their own folder', async () => {
  const ref = storageAs(OWNER).ref(`resumes/${OWNER}/${CANDIDATE_ID}-1700000000000-cv.pdf`)
  await assertSucceeds(ref.put(PDF, PDF_TYPE))
  await assertSucceeds(ref.getDownloadURL())
  await assertSucceeds(ref.delete())
})

test('resumes in another user\'s folder cannot be read or written', async () => {
  const filePath = `resumes/${OWNER}/${CANDIDATE_ID}-1700000000000-cv.pdf`
  await assertSucceeds(storageAs(OWNER).ref(filePath).put(PDF, PDF_TYPE))
  await assertFails(storageAs(OTHER).ref(filePath).getDownloadURL())
  await assertFails(storageAs(OTHER).ref(`resumes/${OWNER}/${CANDIDATE_ID}-2-cv.pdf`).put(PDF, PDF_TYPE))
})

test('only PDFs can be uploaded', async () => {
  const ref = storageAs(OWNER).ref(`resumes/${OWNER}/${CANDIDATE_ID}-1700000000000-cv.docx`)
  await assertFails(ref.put(PDF, { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }))
})

test('resume file names must start with the candidate ID', async () => {
  await assertFails(storageAs(OWNER).ref(`resumes/${OWNER}/cv.pdf`).put(PDF, PDF_TYPE))
})

test('job descriptions are limited to the owner\'s job folder', async () => {
  await assertSucceeds(storageAs(OWNER).ref(`users/${OWNER}/jobs/j1/jd.pdf`).put(PDF, PDF_TYPE))
  await assertFails(storageAs(OTHER).ref(`users/${OWNER}/jobs/j1/jd.pdf`).getDownloadURL())
  await assertFails(storageAs(OWNER).ref(`users/${OTHER}/jobs/j1/jd.pdf`).put(PDF, PDF_TYPE))
})

test('signed-out visitors cannot read resumes', async () => {
  const filePath = `resumes/${OWNER}/${CANDIDATE_ID}-1700000000000-cv.pdf`
  await assertSucceeds(storageAs(OWNER).ref(filePath).put(PDF, PDF_TYPE))
  await assertFails(env.unauthenticatedContext().storage().ref(filePath).getDownloadURL())
})
