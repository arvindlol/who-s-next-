import { useState } from 'react'
import { CANDIDATE_STAGES, stageTone } from '../../constants/statuses.js'
import { openResume } from '../../services/candidates.js'
import { averageRating, isStale } from '../../utils/candidateModel.js'
import { daysSince, plural } from '../../utils/format.js'
import DialogCard from '../../components/DialogCard.jsx'

/**
 * Opens the candidate's resume in a new tab, fetching a fresh download link on click.
 * Renders as a small button by default, or as an inline link-style button with `inline`.
 */
export function ResumeLink({ path, label = 'Resume', inline = false }) {
  const [state, setState] = useState('idle') // idle | opening | failed
  const open = async () => {
    setState('opening')
    try {
      await openResume(path)
      setState('idle')
    } catch (error) {
      console.warn('Resume could not be opened:', error?.code || error)
      setState('failed')
    }
  }
  return (
    <button
      type="button"
      className={inline ? 'link-button' : 'btn btn--small'}
      onClick={open}
      disabled={state === 'opening'}
      title={state === 'failed' ? 'The resume could not be opened. Select to try again.' : undefined}
    >
      {state === 'opening' ? 'Opening…' : state === 'failed' ? 'Retry resume' : label}
    </button>
  )
}

/** Candidates-page dialog: backdrop plus an accessible DialogCard (focus handled). */
export function Modal({ onClose, labelledBy, role = 'dialog', describedBy, small = false, children }) {
  return (
    <div className="modal" onMouseDown={event => event.target === event.currentTarget && onClose?.()}>
      <DialogCard
        className={`modal__card cand-modal glass glass--strong${small ? ' cand-modal--small' : ''}`}
        role={role}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
      >
        {children}
      </DialogCard>
    </div>
  )
}

/** Dialog title row with an optional badge and a close button. */
export function ModalHead({ id, title, text, badge, onClose, closeLabel, disabled }) {
  return (
    <div className="modal__head">
      <div>
        {badge}
        <h3 id={id}>{title}</h3>
        {text && <p>{text}</p>}
      </div>
      <button type="button" className="icon-btn" onClick={onClose} disabled={disabled} aria-label={closeLabel}>×</button>
    </div>
  )
}

/** Coloured pill with a candidate stage. */
export function StatusBadge({ status }) {
  return (
    <span className={`pill pill--${stageTone(status)}`}>
      <span className="dot" />
      {status}
    </span>
  )
}

/** Labelled value in the profile dialog. */
export function Detail({ label, children }) {
  return (
    <div className="candidate-detail">
      <span>{label}</span>
      {children}
    </div>
  )
}

/** Round icon at the top of a confirmation dialog (`tone`: danger, ok, …). */
export function DialogIcon({ tone, children }) {
  return <div className={`candidate-dialog-icon candidate-dialog-icon--${tone}`} aria-hidden="true">{children}</div>
}

/** First `max` skills as chips, plus a "+N" chip for the rest. */
export function SkillList({ skills, max = 4 }) {
  if (!skills?.length) return null
  const shown = skills.slice(0, max)
  return (
    <span className="candidate-skill-list">
      {shown.map(skill => <span key={skill} className="candidate-skill">{skill}</span>)}
      {skills.length > max && <span className="candidate-skill">+{skills.length - max}</span>}
    </span>
  )
}

/** Average rating and "follow up" tags for a candidate (nothing when neither applies). */
export function CandidateTags({ candidate }) {
  const average = averageRating(candidate)
  const stale = isStale(candidate)
  if (!average && !stale) return null

  return (
    <span className="candidate-tags">
      {average > 0 && (
        <span className="candidate-tag candidate-tag--rating" title={plural(candidate.ratingCount, 'interview rating')}>
          ★ {average.toFixed(1)}
        </span>
      )}
      {stale && (
        <span className="candidate-tag candidate-tag--stale" title={`No update for ${daysSince(candidate.updatedMs)} days`}>
          Follow up
        </span>
      )}
    </span>
  )
}

/** Stage dropdown used in the table and the profile. Unknown stored values stay selectable. */
export function StageSelect({ candidate, busy, onChange }) {
  const options = CANDIDATE_STAGES.includes(candidate.status) ? CANDIDATE_STAGES : [candidate.status, ...CANDIDATE_STAGES]
  return (
    <select
      className={`candidate-status-select pill--${stageTone(candidate.status)}`}
      value={candidate.status}
      disabled={busy}
      onChange={event => onChange(candidate, event.target.value)}
      aria-label={`Update stage for ${candidate.name}`}
    >
      {options.map(stage => <option key={stage} value={stage}>{stage}</option>)}
    </select>
  )
}

/** Stacked toast messages, each dismissable. */
export function ToastStack({ toasts, onDismiss }) {
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map(toast => (
        <div className={`toast toast--${toast.type}`} key={toast.id}>
          <span className="toast__dot" />
          <span className="toast__text">{toast.message}</span>
          {toast.actionLabel && (
            <button
              type="button"
              className="toast__action"
              onClick={() => {
                toast.onAction?.()
                onDismiss(toast.id)
              }}
            >
              {toast.actionLabel}
            </button>
          )}
          <button type="button" className="toast__close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss">×</button>
        </div>
      ))}
    </div>
  )
}
