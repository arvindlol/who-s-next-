/**
 * Workspace numbers for the Overview page, counted by Firestore (aggregation queries), so the
 * browser never downloads whole collections just to count them:
 *  - jobDescriptions: ready jobs that are not closed
 *  - pendingInterviews: interviews without a hiring decision yet
 *  - screeningReports: completed screenings
 * Counts refresh every minute and whenever the tab regains focus.
 */
import { collection, getCountFromServer, query, Timestamp, where } from 'firebase/firestore'
import { db } from '../firebase.js'

const REFRESH_MS = 60_000

/** Count for one query, or null when it fails (logged), so one failing count never hides the others. */
async function count(collectionName, ...constraints) {
  try {
    const snapshot = await getCountFromServer(query(collection(db, collectionName), ...constraints))
    return snapshot.data().count
  } catch (error) {
    console.error(`Could not count ${collectionName}:`, error)
    return null
  }
}

const difference = (total, part) => (total === null || part === null ? null : total - part)

/**
 * Reads all three numbers at once. A number is null when its query failed (for example a missing
 * index); it rejects only when every number failed.
 */
export async function fetchDashboardStats(userId) {
  const owner = where('ownerId', '==', userId)
  const [readyJobs, closedJobs, interviews, decidedInterviews, screenings] = await Promise.all([
    count('jobs', owner, where('status', '==', 'ready')),
    count('jobs', owner, where('status', '==', 'ready'), where('closedAt', '>', Timestamp.fromMillis(0))),
    count('interviews', owner),
    count('interviews', owner, where('status', '==', 'decided')),
    count('screeningReports', owner, where('status', '==', 'completed')),
  ])
  const stats = {
    jobDescriptions: difference(readyJobs, closedJobs),
    pendingInterviews: difference(interviews, decidedInterviews),
    screeningReports: screenings,
  }
  if (Object.values(stats).every(value => value === null)) throw new Error('No workspace statistics could be loaded.')
  return stats
}

/**
 * Loads the numbers now and keeps them fresh. Same contract as a Firestore subscription:
 * returns a function that stops the updates.
 */
export function subscribeToDashboardStats(userId, onChange, onReady, onError) {
  let stopped = false
  let first = true

  const load = () => fetchDashboardStats(userId)
    .then(stats => { if (!stopped) onChange(stats) })
    .catch(error => { if (!stopped) onError(error) })
    .finally(() => {
      if (first && !stopped) onReady()
      first = false
    })

  load()
  const timer = window.setInterval(load, REFRESH_MS)
  const onFocus = () => document.visibilityState === 'visible' && load()
  document.addEventListener('visibilitychange', onFocus)

  return () => {
    stopped = true
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', onFocus)
  }
}
