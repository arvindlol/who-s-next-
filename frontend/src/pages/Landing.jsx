/**
 * Public homepage for signed-out visitors (route /). Signed-in users see the Overview instead.
 * The product preview is drawn with the app's own building blocks; its names are sample data.
 */
import { Link } from 'react-router-dom'
import Brand from '../components/Brand.jsx'
import NavIcon from '../components/NavIcon.jsx'
import './landing.css'

const STEPS = [
  { icon: 'screening', title: 'Screen', text: 'Rank up to five resumes against the job, with matched and missing skills.', ai: true },
  { icon: 'plan', title: 'Plan', text: 'Get a timed interview plan with an answer guide for each question. Edit it, then approve.', ai: true },
  { icon: 'interviews', title: 'Interview', text: 'Run it your way, then paste or import the transcript. Contact details are removed.', ai: false },
  { icon: 'reports', title: 'Decide', text: 'See scores and verified quotes for each question, then record your decision and reason.', ai: false },
]

const PRINCIPLES = [
  { title: 'Evidence you can check', text: 'Quotes are matched word for word against the transcript. Anything that doesn’t match is removed.' },
  { title: 'Fair by design', text: 'Only job-related evidence counts — never age, gender, background or any other protected characteristic.' },
  { title: 'Your data, your rules', text: 'Interview data is deleted three months after a decision. Delete anything, any time.' },
]

/** Route / when signed out. */
export default function Landing() {
  return (
    <div className="lp">
      <header className="lp-header">
        <div className="lp-wrap lp-header__inner">
          <Link to="/" aria-label="Shortlyst home"><Brand /></Link>
          <nav aria-label="Homepage">
            <a href="#how">How it works</a>
            <a href="#trust">Trust</a>
          </nav>
          <div className="lp-header__actions">
            <Link className="btn btn--ghost" to="/login">Log in</Link>
            <Link className="btn btn--primary" to="/signup">Get started</Link>
          </div>
        </div>
      </header>

      <main>
        <section className="lp-hero">
          <div className="lp-wrap lp-hero__inner">
            <div>
              <div className="eyebrow">AI-assisted structured interviews</div>
              <h1>Hire on <span className="brush">evidence</span>, not on gut feel.</h1>
              <p>Shortlyst ranks resumes against the job, writes a timed plan for every interview and scores the transcript with quotes you can check. You make every decision.</p>
              <div className="lp-cta">
                <Link className="btn btn--accent btn--lg" to="/signup">Start free</Link>
                <a className="btn btn--lg" href="#how">See how it works</a>
              </div>
              <ul className="lp-points">
                <li>Quotes checked against the transcript</li>
                <li>Bring your own Gemini key</li>
                <li>No card needed</li>
              </ul>
            </div>

            <div className="lp-shot" aria-label="Example of the Shortlyst workspace, with sample data">
              <div className="lp-shot__card">
                <div className="lp-shot__bar"><b>Backend Engineer</b><span className="pill pill--live"><span className="dot" />Sample</span></div>
                <div className="lp-shot__stats">
                  <div><span>Candidates</span><b>5</b></div>
                  <div><span>Interviews</span><b>2</b></div>
                  <div className="is-hl"><span>To decide</span><b>1</b></div>
                </div>
                <table>
                  <thead><tr><th>Name</th><th>Stage</th><th>Interview</th></tr></thead>
                  <tbody>
                    <tr><td><b>Alex Morgan</b></td><td><span className="pill pill--warn"><span className="dot" />Awaiting decision</span></td><td><span className="lp-score"><span><i style={{ width: '78%' }} /></span><b>3.9</b></span></td></tr>
                    <tr><td><b>Sam Okafor</b></td><td><span className="pill pill--live"><span className="dot" />Plan ready</span></td><td className="lp-muted">—</td></tr>
                    <tr><td><b>Priya Nair</b></td><td><span className="pill"><span className="dot" />Screened</span></td><td className="lp-muted">—</td></tr>
                  </tbody>
                </table>
                <blockquote>“I’d return a job ID straight away and let the client poll a status endpoint.”<small>✓ Quote verified against the transcript</small></blockquote>
              </div>
            </div>
          </div>
        </section>

        <section className="lp-band lp-band--grey" id="how">
          <div className="lp-wrap lp-center">
            <div className="eyebrow">How it works</div>
            <h2>From job description to <span className="brush">decision</span>.</h2>
            <p className="lp-lede">Four steps in one workspace. AI does the groundwork; you stay in charge of every call.</p>
            <div className="lp-steps">
              {STEPS.map(step => (
                <div key={step.title} className="lp-step">
                  <span className="lp-step__icon"><NavIcon name={step.icon} className="lp-icon" /></span>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                  <span className={`pill${step.ai ? ' pill--live' : ''}`}>{step.ai ? 'AI' : 'You'}</span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-band lp-band--navy" id="trust">
          <div className="lp-wrap lp-trust">
            <div>
              <div className="eyebrow">Built on trust</div>
              <h2>Fair, explainable and private by design.</h2>
              <p>Every score comes with the candidate’s own words, and nothing is decided for you.</p>
            </div>
            <div className="lp-trust__grid">
              {PRINCIPLES.map(item => (
                <div key={item.title}><b>{item.title}</b><span>{item.text}</span></div>
              ))}
            </div>
          </div>
        </section>

        <section className="lp-final">
          <div className="lp-wrap lp-final__inner">
            <div><h2>Your next shortlist, sorted.</h2><p>Set up in minutes with your own Gemini key.</p></div>
            <div className="lp-cta">
              <Link className="btn btn--primary btn--lg" to="/signup">Start free</Link>
              <Link className="btn btn--lg lp-final__login" to="/login">Log in</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer__inner">
          <Brand light />
          <span>© {new Date().getFullYear()} Shortlyst · Shortlyst assists interviewers. Hiring decisions stay with you.</span>
        </div>
      </footer>
    </div>
  )
}
