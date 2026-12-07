/**
 * Add the interview transcript (paste or import) and start the final report.
 */
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import AppLayout from '../components/AppLayout.jsx'
import { useAuth } from '../authContext.js'
import { INTERVIEW_STATUS, interviewStatusKey } from '../constants/statuses.js'
import {
  generateFinalReport,
  interviewErrorMessage,
  submitTranscript,
  subscribeToInterview,
  subscribeToTranscript,
} from '../services/interviews.js'
import { normalizeTranscriptText } from '../utils/transcript.js'
import { useGenerationState } from '../hooks/useGenerationState.js'
import { useElapsedSeconds } from '../hooks/useElapsedSeconds.js'
import { formatElapsed } from '../utils/format.js'

const MIN_CHARS = 200
const MAX_CHARS = 200_000
const MAX_FILE_BYTES = 2 * 1024 * 1024

function readSession(key) {
  try {
    return window.sessionStorage.getItem(key) || ''
  } catch {
    return ''
  }
}

function writeSession(key, value) {
  try {
    if (value) window.sessionStorage.setItem(key, value)
    else window.sessionStorage.removeItem(key)
  } catch {
    // Storage unavailable (private mode): the draft simply isn't kept.
  }
}

/** Route /interviews/:interviewId/transcript. Unsaved text is kept as a draft in this browser tab. */
export default function InterviewTranscriptPage() {
  const { interviewId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const fileInputRef = useRef(null)
  const draftKey = `shortlyst:transcript-draft:${interviewId}`
  const notesKey = `shortlyst:transcript-notes:${interviewId}`

  const [interview, setInterview] = useState(null)
  const [saved, setSaved] = useState(undefined) // undefined = loading, null = none
  const [loadError, setLoadError] = useState('')
  const [transcript, setTranscript] = useState(() => readSession(draftKey))
  const [notes, setNotes] = useState(() => readSession(notesKey))
  const [initialised, setInitialised] = useState(false)
  const [redact, setRedact] = useState(true)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState({ type: '', text: '' })
  // What this browser last saved successfully, so a retry can skip saving an unchanged transcript.
  const [lastSubmitted, setLastSubmitted] = useState(null)
  const reportGeneration = useGenerationState(interview?.reportGeneration)
  const reportElapsed = useElapsedSeconds(reportGeneration.startedAt, busy === 'report' || reportGeneration.state === 'running')

  useEffect(() => {
    if (!user?.uid || !interviewId) return undefined
    const stopInterview = subscribeToInterview(user.uid, interviewId, {
      onChange: next => {
        setInterview(next)
        setLoadError('')
      },
      onMissing: () => setLoadError('This interview could not be found.'),
      onError: error => {
        console.error('Could not load the interview:', error)
        setLoadError('Could not load this interview. Please try again.')
      },
    })
    const stopTranscript = subscribeToTranscript(interviewId, setSaved, () => setSaved(null))
    return () => {
      stopInterview()
      stopTranscript()
    }
  }, [interviewId, user?.uid])

  // Prefer the submitted transcript over a local draft the first time it loads.
  useEffect(() => {
    if (initialised || saved === undefined) return
    if (saved?.transcript && !readSession(draftKey)) {
      setTranscript(saved.transcript)
      setNotes(saved.notes || '')
      setRedact(saved.redacted !== false)
    }
    setInitialised(true)
  }, [saved, initialised, draftKey])

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      writeSession(draftKey, transcript)
      writeSession(notesKey, notes)
    }, 400)
    return () => window.clearTimeout(timeout)
  }, [draftKey, notesKey, transcript, notes])

  const candidateName = interview?.candidateName || 'Candidate'

  if (loadError) {
    return (
      <AppLayout mainClassName="page transcript-page">
        <div className="workflow-notice" role="alert"><b>Interview unavailable</b><span>{loadError}</span><Link className="btn btn--small" to="/interviews">Back to interviews</Link></div>
      </AppLayout>
    )
  }

  if (!interview || saved === undefined) {
    return <AppLayout mainClassName="page transcript-page"><p className="report-state">Loading interview…</p></AppLayout>
  }

  const status = interviewStatusKey(interview.status)
  const planApproved = [
    INTERVIEW_STATUS.PLAN_APPROVED,
    INTERVIEW_STATUS.TRANSCRIPT_SUBMITTED,
    INTERVIEW_STATUS.REPORT_READY,
    INTERVIEW_STATUS.DECIDED,
  ].includes(status)
  const decided = status === INTERVIEW_STATUS.DECIDED
  // Once a report exists the round's transcript is locked; another interview is a new round.
  const reported = status === INTERVIEW_STATUS.REPORT_READY || decided
  const hasSubmitted = Boolean(saved?.transcript)
  const matchesLastSubmit = lastSubmitted
    && lastSubmitted.transcript === transcript && lastSubmitted.notes === notes && lastSubmitted.redact === redact
  const matchesSaved = hasSubmitted && saved.transcript === transcript && (saved.notes || '') === notes
  const changedSinceSubmit = hasSubmitted && !matchesLastSubmit && !matchesSaved
  const reportRunning = reportGeneration.state === 'running'
    || busy === 'report'
  const wordCount = transcript.trim() ? transcript.trim().split(/\s+/).length : 0
  const totalQuestions = interview.plan?.totalQuestions || (interview.plan?.sections || []).reduce((total, section) => total + (section.questions?.length || 0), 0)

  const importFile = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!/\.(txt|vtt|srt)$/i.test(file.name)) return setMessage({ type: 'error', text: 'Import a .txt, .vtt or .srt transcript file.' })
    if (file.size > MAX_FILE_BYTES) return setMessage({ type: 'error', text: 'That file is larger than 2 MB.' })
    if (transcript.trim() && !window.confirm('Replace the current transcript with this file?')) return
    setTranscript(normalizeTranscriptText(await file.text(), file.name))
    setMessage({ type: 'success', text: `Imported ${file.name}. Review the transcript before generating the report.` })
  }

  const submit = async event => {
    event.preventDefault()
    let reportStarted = false
    if (transcript.trim().length < MIN_CHARS) return setMessage({ type: 'error', text: `Paste the full transcript (at least ${MIN_CHARS} characters).` })
    if (transcript.length > MAX_CHARS) return setMessage({ type: 'error', text: `The transcript is too long (maximum ${MAX_CHARS.toLocaleString()} characters).` })

    setMessage({ type: '', text: '' })
    try {
      // Retry after a failed report: the saved transcript is unchanged, so only generate again.
      const alreadySaved = status === INTERVIEW_STATUS.TRANSCRIPT_SUBMITTED && hasSubmitted && !changedSinceSubmit
      if (alreadySaved) {
        setMessage({ type: 'success', text: 'Generating the evidence report…' })
      } else {
        setBusy('submit')
        const result = await submitTranscript({ interviewId, transcript, notes, redactContacts: redact })
        setLastSubmitted({ transcript, notes, redact })
        writeSession(draftKey, '')
        writeSession(notesKey, '')
        const removed = (result.redactions?.emails || 0) + (result.redactions?.phones || 0)
        setMessage({ type: 'success', text: `Transcript saved securely${removed ? ` (${removed} contact detail${removed === 1 ? '' : 's'} removed)` : ''}. Generating the evidence report…` })
      }
      reportStarted = true
      setBusy('report')
      await generateFinalReport(interviewId)
      navigate(`/interviews/${interviewId}/report`)
    } catch (error) {
      setMessage({ type: 'error', text: interviewErrorMessage(error, reportStarted ? 'The report could not be generated. Please try again.' : 'The transcript could not be saved. Please try again.') })
    } finally {
      setBusy('')
    }
  }

  return (
    <AppLayout mainClassName="page transcript-page" footer="Shortlyst supports structured interviews. Hiring decisions stay with you.">
      <Link className="interview-plan__back" to={`/interviews/${interviewId}/review`}>← Interview plan</Link>

      <header className="transcript-page__head">
        <span className="eyebrow">Interviews / {candidateName} / Transcript</span>
        <h1>Interview transcript</h1>
        <p>{candidateName} · {interview.jobTitle}{totalQuestions ? ` · Approved plan: ${totalQuestions} questions, ${interview.plan?.totalMinutes || '–'} min` : ''}</p>
      </header>

      <div className="transcript-steps" aria-label="Interview progress">
        <span className={planApproved ? 'is-complete' : 'is-active'}>{planApproved ? '✓ ' : ''}Plan approved</span>
        <span className={planApproved ? 'is-complete' : ''}>Interview conducted</span>
        <span className={hasSubmitted ? 'is-complete' : planApproved ? 'is-active' : ''}>{hasSubmitted ? '✓ ' : ''}Transcript</span>
        <span className={[INTERVIEW_STATUS.REPORT_READY, INTERVIEW_STATUS.DECIDED].includes(status) ? 'is-complete' : hasSubmitted ? 'is-active' : ''}>Final report</span>
      </div>

      {!planApproved && (
        <div className="workflow-notice" role="note">
          <b>Approve the interview plan first.</b>
          <span>The report scores the transcript against the approved plan.</span>
          <Link className="btn btn--small" to={`/interviews/${interviewId}/review`}>Review plan</Link>
        </div>
      )}
      {reported && (
        <div className="workflow-notice" role="note">
          <b>{decided ? 'A decision has been recorded.' : 'The report for this interview is ready.'}</b>
          <span>This transcript can no longer change. To interview the candidate again, record “Another interview” on the report and plan the next round.</span>
          <Link className="btn btn--small" to={`/interviews/${interviewId}/report`}>View report</Link>
        </div>
      )}

      <form className="transcript-layout" onSubmit={submit}>
        <section className="glass glass--lg transcript-editor">
          <div className="transcript-editor__head">
            <div><span className="eyebrow">Transcript</span><h2>Paste or import the full transcript</h2></div>
            <div className="transcript-editor__tools">
              <button className="btn" type="button" onClick={() => fileInputRef.current?.click()} disabled={!planApproved || reported}>Import file</button>
              <button className="btn" type="button" onClick={() => { if (!transcript || window.confirm('Clear the transcript?')) setTranscript('') }} disabled={reported}>Clear</button>
              <input ref={fileInputRef} type="file" accept=".txt,.vtt,.srt,text/plain,text/vtt" className="visually-hidden" onChange={importFile} aria-label="Import transcript file" />
            </div>
          </div>
          <p>Paste the transcript from your meeting tool or import a .txt, .vtt or .srt export. Speaker labels are optional; Gemini uses the candidate name and conversation context.</p>
          <textarea
            value={transcript}
            onChange={event => { setTranscript(event.target.value); setMessage({ type: '', text: '' }) }}
            placeholder="Paste the complete transcript here. It may include names, timestamps, headings, speaker labels or plain interview notes."
            aria-label="Full interview transcript"
            spellCheck="true"
            readOnly={!planApproved || reported}
          />
          <div className="transcript-editor__stats">
            <span>{wordCount.toLocaleString()} {wordCount === 1 ? 'word' : 'words'}</span>
            <span>{transcript.length.toLocaleString()} / {MAX_CHARS.toLocaleString()} characters</span>
            <span>{hasSubmitted ? (changedSinceSubmit ? 'Unsaved changes' : 'Saved') : 'Draft kept in this browser tab'}</span>
          </div>

          <label className="transcript-privacy">
            <input type="checkbox" checked={redact} onChange={event => setRedact(event.target.checked)} disabled={reported} />
            <span><b>Remove phone numbers and email addresses before saving</b><small>On by default, so unnecessary personal details are not stored or sent to Gemini.</small></span>
          </label>
        </section>

        <aside className="transcript-sidebar">
          <section className="glass glass--lg transcript-notes">
            <span className="eyebrow">Optional</span>
            <h2>Recruiter notes</h2>
            <p>Add only job-related context that isn’t in the transcript. Notes are kept separate from transcript evidence.</p>
            <textarea value={notes} onChange={event => setNotes(event.target.value)} placeholder="For example: the technical demonstration was completed before recording started." maxLength="3000" readOnly={reported} />
            <small>{notes.length}/3000 characters</small>
          </section>

          <section className="glass glass--lg transcript-action">
            <span className="eyebrow">Next step</span>
            <h2>Generate final report</h2>
            <p>The approved plan and its answer guides are used to assess the transcript. The decision stays with you.</p>
            {reported
              ? <Link className="btn btn--primary" to={`/interviews/${interviewId}/report`}>View report</Link>
              : <button className="btn btn--primary" type="submit" disabled={!planApproved || Boolean(busy) || reportRunning}>{busy === 'submit' ? 'Saving transcript…' : reportRunning ? 'Generating report…' : 'Generate final report'}</button>}
            {reportRunning && <small role="status">Gemini is assessing the transcript: {formatElapsed(reportElapsed)} so far. This usually takes 1–2 minutes, longer when Gemini is busy.</small>}
            {!reportRunning && !reported && reportGeneration.state === 'failed' && !message.text && (
              <div className="transcript-action__message transcript-action__message--error" role="alert">The last attempt failed: {reportGeneration.message}</div>
            )}
            {message.text && <div className={`transcript-action__message transcript-action__message--${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>{message.text}</div>}
          </section>
        </aside>
      </form>
    </AppLayout>
  )
}
