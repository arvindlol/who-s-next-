/**
 * Sign-in and sign-up page, including "Forgot password?".
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Brand from '../components/Brand.jsx'
import PasswordInput from '../components/PasswordInput.jsx'
import { useAuth } from '../authContext.js'
import { getAuthErrorMessage, MIN_PASSWORD_LENGTH } from '../authErrors.js'
import { EMAIL_PATTERN } from '../utils/email.js'

const FACTS = [
  ['5', 'resumes ranked per run'],
  ['100%', 'quotes checked'],
  ['3 mo', 'then data deleted'],
]

/** Sign-in (`mode="login"`) or sign-up (`mode="signup"`) form. */
export default function Auth({ mode }) {
  const isLogin = mode === 'login'
  const navigate = useNavigate()
  const { signIn, signUp, resetPassword } = useAuth()
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' })
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setError('')
    setInfo('')
  }, [mode])

  const set = key => event => setForm(current => ({ ...current, [key]: event.target.value }))

  const submit = async event => {
    event.preventDefault()
    if (busy) return
    setError('')
    setInfo('')

    const email = form.email.trim()
    const name = form.name.trim()

    if (!email) return setError('Please enter your work email.')
    if (!EMAIL_PATTERN.test(email)) return setError('Please enter a valid email address.')
    if (!form.password) return setError('Please enter your password.')

    if (!isLogin) {
      if (!name) return setError('Please enter your full name.')
      if (form.password.length < MIN_PASSWORD_LENGTH) return setError(`Password needs at least ${MIN_PASSWORD_LENGTH} characters.`)
      if (form.password !== form.confirm) return setError('Passwords do not match.')
    }

    setBusy(true)
    try {
      if (isLogin) await signIn({ email, password: form.password })
      else await signUp({ email, password: form.password, name })
      navigate('/', { replace: true })
    } catch (err) {
      setError(getAuthErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const forgotPassword = async () => {
    const email = form.email.trim()
    setError('')
    setInfo('')
    if (!EMAIL_PATTERN.test(email)) return setError('Enter your email address above, then choose “Forgot password?” again.')
    try {
      await resetPassword(email)
    } catch (err) {
      // Do not reveal whether an account exists; only report real problems such as network errors.
      if (err?.code !== 'auth/user-not-found') return setError(getAuthErrorMessage(err))
    }
    setInfo('If an account exists for that email, a password reset link is on its way.')
  }

  return (
    <main className="auth">
      <section className="auth__story">
        <Link to="/" aria-label="Shortlyst home"><Brand light /></Link>
        <div>
          <div className="eyebrow">Structured hiring</div>
          <h1>Every decision backed by <span className="brush">evidence.</span></h1>
          <p>Screen resumes, run a planned interview and score the transcript against it — with quotes checked word for word.</p>
          <div className="auth__facts">
            {FACTS.map(([value, label]) => <div key={label}><b>{value}</b><span>{label}</span></div>)}
          </div>
        </div>
        <p className="auth__quote">AI suggests. You decide. Every report shows why.<small>Bring your own Gemini key · Interview data deleted 3 months after a decision</small></p>
      </section>

      <section className="auth__main">
        <button type="button" className="btn btn--ghost auth__switch" onClick={() => navigate(isLogin ? '/signup' : '/login')}>
          {isLogin ? 'Create account' : 'Log in'}
        </button>
        <div className="auth__card">
          <h2>{isLogin ? 'Log in to Shortlyst' : 'Create your account'}</h2>
          <p className="sub">{isLogin ? 'Enter your email and password to continue.' : 'Free for interviewers. No card needed.'}</p>

          <form className="auth__form" onSubmit={submit} noValidate>
            {!isLogin && (
              <div className="field">
                <label htmlFor="name">Full name</label>
                <input id="name" value={form.name} onChange={set('name')} placeholder="Priya Sharma" autoComplete="name" maxLength={100} />
              </div>
            )}
            <div className="field">
              <label htmlFor="email">Work email</label>
              <input id="email" type="email" value={form.email} onChange={set('email')} placeholder="you@company.com" autoComplete="email" />
            </div>
            <PasswordInput
              id="password"
              label="Password"
              value={form.password}
              onChange={set('password')}
              placeholder={isLogin ? '••••••••' : `${MIN_PASSWORD_LENGTH}+ characters`}
              autoComplete={isLogin ? 'current-password' : 'new-password'}
            />
            {!isLogin && (
              <PasswordInput
                id="confirm"
                label="Confirm password"
                revealLabel="confirm password"
                value={form.confirm}
                onChange={set('confirm')}
                placeholder="Repeat it"
                autoComplete="new-password"
              />
            )}
            {isLogin && (
              <button type="button" className="auth__link" onClick={forgotPassword}>Forgot password?</button>
            )}
            <div className="field">
              <span className="hint" role="alert">{error}</span>
              {info && <span className="hint hint--ok" role="status">{info}</span>}
            </div>
            <button className="btn btn--primary btn--block" type="submit" disabled={busy}>
              {busy ? 'One moment…' : isLogin ? 'Log in' : 'Create account'}
            </button>
          </form>

          <p className="auth__foot">
            {isLogin ? "Don't have an account? " : 'Already have an account? '}
            <button type="button" onClick={() => navigate(isLogin ? '/signup' : '/login')}>{isLogin ? 'Sign up' : 'Log in'}</button>
          </p>
          {!isLogin && (
            <div className="auth__note"><span aria-hidden="true">✉</span><span><b>One more step after this.</b> Confirm your email to unlock screening, plans and reports.</span></div>
          )}
        </div>
      </section>
    </main>
  )
}
