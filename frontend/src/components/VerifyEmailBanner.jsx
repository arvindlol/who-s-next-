import { useState } from 'react'
import { useAuth } from '../authContext.js'

/**
 * Shown to signed-in users whose email address is not verified yet. The AI features (screening,
 * plans, reports, saving a Gemini key) are refused by the server until it is.
 */
export default function VerifyEmailBanner() {
  const { user, resendVerification, refreshVerification } = useAuth()
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')

  if (!user || user.emailVerified) return null

  const run = async (action, work) => {
    setBusy(action)
    setNote('')
    try {
      setNote(await work())
    } catch (error) {
      setNote(error?.code === 'auth/too-many-requests'
        ? 'Too many attempts. Please wait a few minutes and try again.'
        : 'That didn’t work. Check your connection and try again.')
    } finally {
      setBusy('')
    }
  }

  const resend = () => run('resend', async () => {
    await resendVerification()
    return `A new link was sent to ${user.email}.`
  })

  const check = () => run('check', async () => (await refreshVerification())
    ? ''
    : 'Your email isn’t verified yet. Open the link in the email, then try again.')

  return (
    <div className="workflow-notice verify-email" role="status">
      <b>Verify your email address</b>
      <span>
        We sent a link to {user.email}. Screening, interview plans and reports are available once it’s verified.
        {note && <> {note}</>}
      </span>
      <button type="button" className="btn btn--small btn--primary" onClick={check} disabled={Boolean(busy)}>
        {busy === 'check' ? 'Checking…' : 'I’ve verified'}
      </button>
      <button type="button" className="btn btn--small" onClick={resend} disabled={Boolean(busy)}>
        {busy === 'resend' ? 'Sending…' : 'Resend link'}
      </button>
    </div>
  )
}
