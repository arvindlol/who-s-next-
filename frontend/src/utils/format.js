/** One day in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000

/** Milliseconds from a Firestore Timestamp, a Date, a number or an ISO string (0 when missing). */
export function timestampMs(value) {
  if (!value) return 0
  if (typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

/** Date in the browser's locale (for example "24 Nov 2026"), or `fallback` when there is none. */
export function formatDate(value, fallback = '—') {
  const ms = timestampMs(value)
  if (!ms) return fallback
  return new Date(ms).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
}

/** Day, month and time in the browser's locale (for example "24 Nov, 14:05"), or `fallback` when there is none. */
export function formatDateTime(value, fallback = '—') {
  const ms = timestampMs(value)
  if (!ms) return fallback
  return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
}

/** "1 question", "2 questions". */
export const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Up to two initials for an avatar ("?" when the name is empty). */
export function getInitials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/** Whole days between `ms` and now (never negative). */
export function daysSince(ms, now = Date.now()) {
  return Math.max(0, Math.floor((now - ms) / DAY_MS))
}

/** Colour band of a screening score: high (75+), medium (60–74) or low. */
export function scoreTone(score) {
  if (score >= 75) return 'high'
  if (score >= 60) return 'medium'
  return 'low'
}

/** Match score (0–100) of a screening result, accepting the older `score` field. */
export function resultScore(result) {
  return Number(result?.matchScore ?? result?.score ?? 0)
}

/** Elapsed seconds as "m:ss" (for example 83 → "1:23"). */
export function formatElapsed(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
