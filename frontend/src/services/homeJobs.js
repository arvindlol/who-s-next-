/**
 * The three most recent ready jobs for the Overview page, each with:
 *  - candidateCount: distinct candidates screened for the job
 *  - workflowStatus / statusTone: New · In progress · Completed
 *
 * Listens only to those three jobs and to the screenings and interviews of those jobs, instead of
 * every document the user owns.
 */
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { db } from '../firebase.js'

const JOB_COUNT = 3

function summarize(jobs, screeningReports, interviews) {
  const candidatesByJob = new Map()
  screeningReports
    .filter(report => (report.status || 'completed') === 'completed')
    .forEach(report => {
      if (!candidatesByJob.has(report.jobId)) candidatesByJob.set(report.jobId, new Set())
      ;(report.candidateIds || []).forEach(id => candidatesByJob.get(report.jobId).add(id))
    })
  const interviewJobIds = new Set(interviews.map(interview => interview.jobId))

  return jobs.map(job => {
    const candidateCount = candidatesByJob.get(job.id)?.size || 0
    let workflowStatus = 'New'
    let statusTone = 'live'
    if (candidateCount || interviewJobIds.has(job.id)) {
      workflowStatus = 'In progress'
      statusTone = 'warn'
    }
    if (job.closedAt) {
      workflowStatus = 'Completed'
      statusTone = 'ok'
    }
    return { ...job, candidateCount, workflowStatus, statusTone }
  })
}

/**
 * Live list of the three newest ready jobs with candidate counts and workflow status.
 * Returns a function that stops listening.
 */
export function subscribeToHomeJobs(userId, onChange, onReady, onError) {
  let jobs = []
  let related = { screeningReports: [], interviews: [] }
  let stopRelated = () => {}
  let ready = false

  const emit = () => onChange(summarize(jobs, related.screeningReports, related.interviews))
  const markReady = () => {
    if (!ready) {
      ready = true
      onReady()
    }
  }

  /** (Re)listens to the screenings and interviews of the jobs currently shown. */
  const watchRelated = jobIds => {
    stopRelated()
    related = { screeningReports: [], interviews: [] }
    if (!jobIds.length) {
      emit()
      markReady()
      stopRelated = () => {}
      return
    }
    const pending = new Set(Object.keys(related))
    const stops = Object.keys(related).map(name => onSnapshot(
      query(collection(db, name), where('ownerId', '==', userId), where('jobId', 'in', jobIds)),
      snapshot => {
        related[name] = snapshot.docs.map(item => item.data())
        pending.delete(name)
        emit()
        if (!pending.size) markReady()
      },
      error => {
        pending.delete(name)
        onError(error)
        if (!pending.size) markReady()
      },
    ))
    stopRelated = () => stops.forEach(stop => stop())
  }

  const stopJobs = onSnapshot(
    query(collection(db, 'jobs'), where('ownerId', '==', userId), where('status', '==', 'ready'), orderBy('createdAt', 'desc'), limit(JOB_COUNT)),
    snapshot => {
      const nextJobs = snapshot.docs.map(item => ({ id: item.id, ...item.data() }))
      const sameJobs = nextJobs.map(job => job.id).join() === jobs.map(job => job.id).join()
      jobs = nextJobs
      if (sameJobs && ready) emit()
      else watchRelated(jobs.map(job => job.id))
    },
    error => {
      onError(error)
      markReady()
    },
  )

  return () => {
    stopJobs()
    stopRelated()
  }
}
