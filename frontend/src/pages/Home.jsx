/**
 * Overview page (signed in): workspace numbers, candidates by stage, the interview steps that
 * need the recruiter, recent candidates and the newest jobs.
 */
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import AppLayout from '../components/AppLayout.jsx'
import NavIcon from '../components/NavIcon.jsx'
import { useAuth } from '../authContext.js'
import { INTERVIEW_STATUS, interviewStatusDetails, interviewStatusKey, isInterviewPending, normalizeStage, stageTone } from '../constants/statuses.js'
import { subscribeToCandidates } from '../services/candidates.js'
import { subscribeToDashboardStats } from '../services/dashboard.js'
import { subscribeToHomeJobs } from '../services/homeJobs.js'
import { subscribeToInterviews } from '../services/interviews.js'
import { daysSince, formatDate, getInitials, plural } from '../utils/format.js'
import './home.css'

/** Chart groups: candidate stages folded into the steps a recruiter thinks in. */
const STAGE_GROUPS = [
  { label: 'New', stages: ['Screening'] },
  { label: 'Screened', stages: ['Resume Reviewed', 'JD Matched'] },
  { label: 'Shortlisted', stages: ['Shortlisted'] },
  { label: 'Interviewing', stages: ['Interview Pending', 'Interview Scheduled', 'Interview Ready'] },
  { label: 'Offer / hired', stages: ['Offer', 'Hired'] },
  { label: 'Rejected', stages: ['Rejected'] },
]

/** Order of "Needs you" items: the closer to a decision, the higher. */
const NEXT_STEP_ORDER = [
  INTERVIEW_STATUS.REPORT_READY,
  INTERVIEW_STATUS.PLAN_READY,
  INTERVIEW_STATUS.TRANSCRIPT_SUBMITTED,
  INTERVIEW_STATUS.PLAN_APPROVED,
  INTERVIEW_STATUS.PLAN_NEEDED,
]

function greeting(now = new Date()) {
  const hour = now.getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

function updatedLabel(ms) {
  const days = daysSince(ms)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return `${days} days ago`
}

/** Route / for signed-in users. */
export default function Home() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [stats, setStats] = useState({ jobDescriptions: 0, pendingInterviews: 0, screeningReports: 0 })
  const [statsLoading, setStatsLoading] = useState(true)
  const [statsError, setStatsError] = useState(false)
  const [homeJobs, setHomeJobs] = useState([])
  const [homeJobsLoading, setHomeJobsLoading] = useState(true)
  const [homeJobsError, setHomeJobsError] = useState(false)
  const [candidates, setCandidates] = useState([])
  const [candidatesLoading, setCandidatesLoading] = useState(true)
  const [candidatesError, setCandidatesError] = useState(false)
  const [interviews, setInterviews] = useState([])
  const [interviewsLoading, setInterviewsLoading] = useState(true)
  const [interviewsError, setInterviewsError] = useState(false)

  useEffect(() => {
    if (!user?.uid) return undefined
    setStatsLoading(true)
    setStatsError(false)
    return subscribeToDashboardStats(user.uid, next => {
      setStats(next)
      setStatsError(Object.values(next).some(value => value === null))
    }, () => setStatsLoading(false), error => {
      console.error('Could not load dashboard statistics:', error)
      setStatsError(true)
    })
  }, [user?.uid])

  useEffect(() => {
    if (!user?.uid) return undefined
    setCandidatesLoading(true)
    setCandidatesError(false)
    return subscribeToCandidates(
      user.uid,
      next => {
        setCandidates(next)
        setCandidatesLoading(false)
      },
      error => {
        console.error('Could not load candidates:', error)
        setCandidatesError(true)
        setCandidatesLoading(false)
      },
    )
  }, [user?.uid])

  useEffect(() => {
    if (!user?.uid) return undefined
    setInterviewsLoading(true)
    setInterviewsError(false)
    return subscribeToInterviews(
      user.uid,
      next => {
        setInterviews(next)
        setInterviewsLoading(false)
      },
      error => {
        console.error('Could not load interviews:', error)
        setInterviewsError(true)
        setInterviewsLoading(false)
      },
    )
  }, [user?.uid])

  useEffect(() => {
    if (!user?.uid) return undefined
    setHomeJobsLoading(true)
    setHomeJobsError(false)
    return subscribeToHomeJobs(user.uid, setHomeJobs, () => setHomeJobsLoading(false), error => {
      console.error('Could not load recent jobs:', error)
      setHomeJobsError(true)
    })
  }, [user?.uid])

  const stageCounts = useMemo(() => STAGE_GROUPS.map(group => ({
    label: group.label,
    count: candidates.filter(candidate => group.stages.includes(normalizeStage(candidate.status))).length,
  })), [candidates])
  const maxStage = Math.max(1, ...stageCounts.map(item => item.count))

  const nextSteps = useMemo(() => interviews
    .filter(interview => isInterviewPending(interview.status))
    .sort((a, b) => NEXT_STEP_ORDER.indexOf(interviewStatusKey(a.status)) - NEXT_STEP_ORDER.indexOf(interviewStatusKey(b.status)))
    .slice(0, 4), [interviews])
  const awaitingDecision = interviews.filter(interview => interviewStatusKey(interview.status) === INTERVIEW_STATUS.REPORT_READY).length
  const plansToReview = interviews.filter(interview => interviewStatusKey(interview.status) === INTERVIEW_STATUS.PLAN_READY).length
  const inInterview = stageCounts.find(item => item.label === 'Interviewing')?.count || 0

  // "—" rather than 0 when a number could not be loaded, so a failure never reads as "none".
  const statValue = value => (statsLoading ? '—' : value ?? '—')
  const firstName = (user?.name || '').trim().split(/\s+/)[0]
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <AppLayout>
      <div className="dash-head">
        <div>
          <div className="eyebrow">{today}</div>
          <h1>{greeting()}{firstName ? <>, <span className="brush">{firstName}</span></> : null}</h1>
          <p>
            {interviewsLoading ? 'Loading your workspace…'
              : nextSteps.length ? `${plural(nextSteps.length, 'interview step')} ${nextSteps.length === 1 ? 'is' : 'are'} waiting on you.`
                : 'Nothing is waiting on you right now.'}
          </p>
        </div>
        <div className="dash-head__actions">
          <button className="btn" onClick={() => navigate('/candidates?new=true')}>Add candidate</button>
          <button className="btn btn--primary" onClick={() => navigate('/jobs?new=true')}>+ Add job description</button>
        </div>
      </div>

      <section className="dash-stats" aria-label="Workspace summary" title={statsError ? 'Some workspace statistics could not be loaded.' : undefined}>
        <Link to="/jobs" className="dash-stat glass glass--lg">
          <span className="dash-stat__label">Open jobs<NavIcon name="jobs" /></span>
          <b>{statValue(stats.jobDescriptions)}</b>
          <small>{homeJobs[0]?.title ? `Newest: ${homeJobs[0].title}` : 'Ready for screening'}</small>
        </Link>
        <Link to="/screening" className="dash-stat glass glass--lg">
          <span className="dash-stat__label">Screening reports<NavIcon name="screening" /></span>
          <b>{statValue(stats.screeningReports)}</b>
          <small>{candidatesLoading ? '—' : `${plural(candidates.length, 'candidate')} in your workspace`}</small>
        </Link>
        <Link to="/interviews" className="dash-stat glass glass--lg">
          <span className="dash-stat__label">Interviews in progress<NavIcon name="interviews" /></span>
          <b>{statValue(stats.pendingInterviews)}</b>
          <small>{interviewsLoading ? '—' : plansToReview ? `${plural(plansToReview, 'plan')} to review` : 'No plans waiting for review'}</small>
        </Link>
        <Link to="/reports" className={`dash-stat glass glass--lg${awaitingDecision ? ' dash-stat--hl' : ''}`}>
          <span className="dash-stat__label">Awaiting decision<NavIcon name="reports" /></span>
          <b>{interviewsLoading ? '—' : interviewsError ? '—' : awaitingDecision}</b>
          <small>{awaitingDecision ? 'Reports ready for your decision' : 'No reports waiting'}</small>
        </Link>
      </section>

      <section className="dash-grid">
        <div className="glass glass--lg dash-card">
          <div className="dash-card__head">
            <div><h2>Candidates by stage</h2><p>{candidatesLoading ? 'Loading…' : `${plural(candidates.length, 'candidate')} · ${inInterview} interviewing`}</p></div>
            <Link to="/candidates" className="btn btn--small">Open candidates</Link>
          </div>
          {candidatesError ? (
            <div className="empty"><b>Could not load your candidates</b><span>Please refresh and try again.</span></div>
          ) : candidatesLoading ? (
            <div className="empty"><b>Loading your candidates…</b></div>
          ) : candidates.length === 0 ? (
            <div className="empty"><b>No candidates yet</b><span>Add a candidate and their resume to begin screening.</span></div>
          ) : (
            <>
              <div className="dash-chart" role="img" aria-label={stageCounts.map(item => `${item.label}: ${item.count}`).join(', ')}>
                {stageCounts.map(item => (
                  <div key={item.label} className={`dash-chart__bar${item.count ? '' : ' is-zero'}`} title={`${item.label}: ${plural(item.count, 'candidate')}`}>
                    <b>{item.count}</b>
                    <i style={{ height: item.count ? `${(item.count / maxStage) * 100}%` : undefined }} />
                  </div>
                ))}
              </div>
              <div className="dash-chart__labels" aria-hidden="true">
                {stageCounts.map(item => <span key={item.label}>{item.label}</span>)}
              </div>
            </>
          )}
        </div>

        <div className="glass glass--lg dash-card">
          <div className="dash-card__head">
            <div><h2>Needs you</h2><p>Interview steps waiting on you</p></div>
            <Link to="/interviews" className="btn btn--small">All interviews</Link>
          </div>
          {interviewsError ? (
            <div className="empty"><b>Could not load your interviews</b><span>Please refresh and try again.</span></div>
          ) : interviewsLoading ? (
            <div className="empty"><b>Loading…</b></div>
          ) : nextSteps.length === 0 ? (
            <div className="empty"><b>You’re all caught up</b><span>Screen candidates to start an interview.</span></div>
          ) : (
            <ul className="dash-todo">
              {nextSteps.map(interview => {
                const details = interviewStatusDetails(interview)
                const decide = interviewStatusKey(interview.status) === INTERVIEW_STATUS.REPORT_READY
                return (
                  <li key={interview.id}>
                    <span className="dash-avatar" aria-hidden="true">{getInitials(interview.candidateName || 'Candidate')}</span>
                    <span className="dash-todo__text">
                      <b>{interview.candidateName || 'Candidate'}</b>
                      <small>{details.label}{interview.jobTitle ? ` · ${interview.jobTitle}` : ''}</small>
                    </span>
                    <Link to={details.to} className={`btn btn--small${decide ? ' btn--accent' : ''}`}>{decide ? 'Decide' : details.action}</Link>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>

      <section className="dash-grid dash-grid--wide">
        <div className="glass glass--lg dash-card dash-card--table">
          <div className="dash-card__head">
            <div><h2>Recent candidates</h2><p>Newest first</p></div>
            <Link to="/candidates" className="btn btn--small">View all</Link>
          </div>
          {candidatesError ? (
            <div className="empty"><b>Could not load your candidates</b><span>Please refresh and try again.</span></div>
          ) : candidatesLoading ? (
            <div className="empty"><b>Loading your candidates…</b></div>
          ) : candidates.length === 0 ? (
            <div className="empty"><b>No candidates yet</b><span>Add a candidate and their resume to begin screening.</span></div>
          ) : (
            <div className="dash-table-scroll">
              <table className="dash-table">
                <thead><tr><th>Name</th><th>Stage</th><th>Skills</th><th>Updated</th></tr></thead>
                <tbody>
                  {candidates.slice(0, 6).map(candidate => (
                    <tr key={candidate.id}>
                      <td>
                        <Link to={`/candidates?candidateId=${encodeURIComponent(candidate.id)}`} className="dash-person">
                          <span className="dash-avatar" aria-hidden="true">{getInitials(candidate.name || 'Candidate')}</span>
                          <span><b>{candidate.name || 'Unnamed candidate'}</b><small>{candidate.role || 'Role not specified'}</small></span>
                        </Link>
                      </td>
                      <td><span className={`pill pill--${stageTone(candidate.status)}`}><span className="dot" />{candidate.status}</span></td>
                      <td className="dash-muted">{candidate.skills.slice(0, 3).join(', ') || '—'}</td>
                      <td className="dash-muted">{updatedLabel(candidate.updatedMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="glass glass--lg dash-card">
          <div className="dash-card__head">
            <div><h2>Your jobs</h2><p>Newest job descriptions</p></div>
            <Link to="/jobs" className="btn btn--small">See all</Link>
          </div>
          {homeJobsLoading ? (
            <div className="empty"><b>Loading your jobs…</b></div>
          ) : homeJobsError ? (
            <div className="empty"><b>Could not load your jobs</b><span>Please refresh and try again.</span></div>
          ) : homeJobs.length === 0 ? (
            <div className="empty"><b>No jobs yet</b><span>Upload a job description to get started.</span></div>
          ) : (
            <ul className="dash-jobs">
              {homeJobs.map(job => (
                <li key={job.id}>
                  <span className="dash-jobs__icon" aria-hidden="true"><NavIcon name="jobs" /></span>
                  <span className="dash-todo__text">
                    <b>{job.title}</b>
                    <small>Uploaded {formatDate(job.createdAt, 'just now')} · {plural(job.candidateCount, 'candidate')} screened</small>
                  </span>
                  <span className={`pill pill--${job.statusTone}`}><span className="dot" />{job.workflowStatus}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </AppLayout>
  )
}
