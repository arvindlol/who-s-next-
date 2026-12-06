'use strict'

/**
 * End-to-end test of the whole recruiter workflow against the local emulators, with Gemini
 * replaced by the backend's mock responses (GEMINI_MOCK=true, see prepare.js):
 *
 *   sign up → verify email → save API key → job (PDF) → candidate (resume PDF) → screening →
 *   interview plan → approve → transcript → report → decision "Another interview" →
 *   round 2 → delete candidate → delete job → delete account
 *
 * Run with `npm run test:e2e` in this folder. Every step goes through the real security rules
 * and the real callable functions, exactly as the web app does.
 */

const test = require('node:test')
const assert = require('node:assert/strict')
const { deleteApp: deleteClientApp, initializeApp: initializeClient } = require('firebase/app')
const { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, signInWithEmailAndPassword } = require('firebase/auth')
const {
  collection, connectFirestoreEmulator, doc, getFirestore, serverTimestamp, setDoc, terminate, updateDoc,
} = require('firebase/firestore')
const { connectStorageEmulator, getStorage, ref, uploadBytes } = require('firebase/storage')
const { connectFunctionsEmulator, getFunctions, httpsCallable } = require('firebase/functions')
const { deleteApp: deleteAdminApp, initializeApp: initializeAdmin } = require('firebase-admin/app')
const { getAuth: getAdminAuth } = require('firebase-admin/auth')
const { getFirestore: getAdminFirestore } = require('firebase-admin/firestore')

const PROJECT_ID = 'demo-shortlyst'
const REGION = 'asia-south1' // FUNCTIONS_REGION default (functions/src/params.js)
const PDF = new Uint8Array(Buffer.from('%PDF-1.4\n% end-to-end test file\n'))

// ---------- clients ----------

const hostPort = variable => {
  const [host, port] = String(process.env[variable] || '').split(':')
  if (!host || !port) throw new Error(`${variable} is not set: run this test through "npm run test:e2e".`)
  return [host, Number(port)]
}

const app = initializeClient({ projectId: PROJECT_ID, apiKey: 'demo-api-key', storageBucket: `${PROJECT_ID}.appspot.com` })
const auth = getAuth(app)
const db = getFirestore(app)
const storage = getStorage(app)
const functions = getFunctions(app, REGION)
connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true })
connectFirestoreEmulator(db, ...hostPort('FIRESTORE_EMULATOR_HOST'))
connectStorageEmulator(storage, ...hostPort('FIREBASE_STORAGE_EMULATOR_HOST'))
connectFunctionsEmulator(functions, '127.0.0.1', 5001)

const adminApp = initializeAdmin({ projectId: PROJECT_ID })
const adminDb = getAdminFirestore()

// Open Firestore and Auth connections would keep this process alive after the last test, so the
// runner would wait for its timeout and report a failure even though every step passed.
test.after(async () => {
  await terminate(db).catch(() => {})
  await deleteClientApp(app).catch(() => {})
  await deleteAdminApp(adminApp).catch(() => {})
})

const call = name => async (data = {}) => (await httpsCallable(functions, name, { timeout: 300_000 })(data)).data

// ---------- the journey ----------

test('the whole recruiter workflow works end to end', async t => {
  const email = `recruiter-${Date.now()}@example.com`
  const password = 'correct-horse-battery-staple'
  const { user } = await createUserWithEmailAndPassword(auth, email, password)
  const uid = user.uid

  await t.test('AI features are refused until the email is verified', async () => {
    await assert.rejects(call('validateGeminiKey')({ action: 'save', apiKey: 'x'.repeat(39) }), /Verify your email/)
    await getAdminAuth().updateUser(uid, { emailVerified: true })
    await user.getIdToken(true)
  })

  await t.test('a Gemini key can be saved', async () => {
    const result = await call('validateGeminiKey')({ action: 'save', apiKey: 'test-key-'.padEnd(39, 'x') })
    assert.equal(result.saved, true)
    assert.equal((await call('validateGeminiKey')({ action: 'status' })).connected, true)
  })

  const jobId = doc(collection(db, 'jobs')).id
  await t.test('a job description is uploaded', async () => {
    const storagePath = `users/${uid}/jobs/${jobId}/job.pdf`
    await setDoc(doc(db, 'jobs', jobId), {
      ownerId: uid, title: 'Senior Java Engineer', originalFilename: 'job.pdf', storagePath,
      fileType: 'application/pdf', fileSize: PDF.length, additionalCriteria: ['Kafka'],
      status: 'uploading', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    })
    await uploadBytes(ref(storage, storagePath), PDF, { contentType: 'application/pdf' })
    await updateDoc(doc(db, 'jobs', jobId), { status: 'ready', updatedAt: serverTimestamp() })
  })

  const candidateId = doc(collection(db, 'candidates')).id
  await t.test('a candidate with a resume is added', async () => {
    const resumePath = `resumes/${uid}/${candidateId}-1700000000000-cv.pdf`
    await uploadBytes(ref(storage, resumePath), PDF, { contentType: 'application/pdf' })
    await setDoc(doc(db, 'candidates', candidateId), {
      ownerId: uid, name: 'Alex Morgan', role: 'Java Engineer', email: 'alex@example.com', phone: '',
      skills: ['Java', 'Kafka'], status: 'Screening', additionalinformation: '',
      resumeName: 'cv.pdf', resumePath, ratingSum: 0, ratingCount: 0,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    })
  })

  const screeningId = doc(collection(db, 'screeningReports')).id
  await t.test('screening ranks the candidate', async () => {
    const result = await call('runScreening')({ reportId: screeningId, jobId, candidateIds: [candidateId] })
    assert.equal(result.status, 'completed')
    assert.equal(result.results[0].candidateId, candidateId)
  })

  let interviewId
  await t.test('an interview plan is generated and approved', async () => {
    ;({ interviewId } = await call('startInterviewPlan')({ screeningId, candidateId }))
    const configuration = { lengthMinutes: 30, seniority: 'Senior', questionTypes: ['role_skill'], topics: ['Java', 'Kafka'], additionalInstructions: '' }
    const { planVersion } = await call('generateInterviewPlan')({ interviewId, configuration })
    const approved = await call('approveInterviewPlan')({ interviewId, planVersion })
    assert.equal(approved.status, 'plan_approved')
    assert.equal((await adminDb.doc(`candidates/${candidateId}`).get()).get('status'), 'Interview Ready')
  })

  await t.test('the transcript is saved with contact details removed, and the report is generated', async () => {
    const transcript = [
      'Interviewer: Tell me how you would find a memory leak in a Java service.',
      'Alex Morgan: I capture a heap dump and compare it with a baseline in Eclipse MAT. You can reach me at alex@example.com.',
      'Interviewer: How do you keep Kafka consumers from falling behind?',
      'Alex Morgan: I watch consumer lag, scale partitions with consumers, and keep processing idempotent.',
    ].join('\n')
    const saved = await call('submitTranscript')({ interviewId, transcript, notes: '', redactContacts: true })
    assert.equal(saved.redactions.emails, 1)

    const report = await call('generateFinalReport')({ interviewId })
    assert.equal(report.status, 'report_ready')
    const stored = await adminDb.doc(`interviewReports/${interviewId}`).get()
    assert.ok(stored.get('generatedAt'), 'report has the date the Reports list sorts by')
  })

  await t.test('the transcript is locked once the report exists', async () => {
    await assert.rejects(
      call('submitTranscript')({ interviewId, transcript: 'x'.repeat(250), notes: '', redactContacts: true }),
      /can no longer change/,
    )
  })

  let roundTwoId
  await t.test('"Another interview" leads to a second round, after which round 1 is final', async () => {
    const decided = await call('saveHiringDecision')({ interviewId, decision: 'another', reason: 'Check system design' })
    assert.equal(decided.decision, 'another')

    const next = await call('startInterviewPlan')({ previousInterviewId: interviewId })
    roundTwoId = next.interviewId
    assert.notEqual(roundTwoId, interviewId)
    assert.equal((await adminDb.doc(`interviews/${roundTwoId}`).get()).get('round'), 2)
    assert.equal((await call('startInterviewPlan')({ previousInterviewId: interviewId })).interviewId, roundTwoId, 'second click opens the same round')

    await assert.rejects(call('saveHiringDecision')({ interviewId, decision: 'offer', reason: '' }), /can no longer change/)
  })

  await t.test('deleting the candidate removes its interviews, transcripts and reports', async () => {
    await call('deleteCandidate')({ candidateId })
    for (const path of [`candidates/${candidateId}`, `interviews/${interviewId}`, `interviews/${roundTwoId}`, `interviewTranscripts/${interviewId}`, `interviewReports/${interviewId}`]) {
      assert.equal((await adminDb.doc(path).get()).exists, false, `${path} still exists`)
    }
  })

  await t.test('deleting the job removes it and its screenings', async () => {
    await call('deleteJob')({ jobId })
    assert.equal((await adminDb.doc(`jobs/${jobId}`).get()).exists, false)
    assert.equal((await adminDb.doc(`screeningReports/${screeningId}`).get()).exists, false)
  })

  await t.test('deleting the account removes the user and the saved key', async () => {
    // Account deletion needs a sign-in from the last few minutes, as the Profile page asks for.
    await signInWithEmailAndPassword(auth, email, password)
    await call('deleteAccount')({ confirm: 'DELETE' })
    assert.equal((await adminDb.doc(`userSecrets/${uid}`).get()).exists, false)
    await assert.rejects(getAdminAuth().getUser(uid), /no user record/i)
  })
})
