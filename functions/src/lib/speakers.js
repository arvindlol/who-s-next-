'use strict'

/**
 * Finds what the candidate said in a transcript, so report quotes can be checked against the
 * candidate's own words rather than the whole conversation (an interviewer's sentence must never
 * be shown as candidate evidence).
 *
 * Speaker labels are optional in transcripts. Recognised line formats include
 *   "Alex Morgan: …", "**Alex Morgan:** …", "[00:01:02] Alex: …", "Candidate (Alex): …".
 * A line without a label continues the previous speaker. Only when both the candidate and someone
 * else are labelled is the result trusted; otherwise callers fall back to the whole transcript.
 */

const TIMESTAMP = /^\s*\[?\(?\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?\)?\]?\s*(?:-+>?\s*)?/
const LABEL = /^[*_\s]*([^:*\n]{1,60}?)[*_\s]*:[*_\s]*(.*)$/

/** Lower-case words of a name, ignoring one-letter initials. */
function nameWords(value) {
  return String(value || '').toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 1)
}

/** True when a speaker label refers to the candidate (by name, first name or the word "candidate"). */
function isCandidateLabel(label, candidateName) {
  const words = nameWords(label)
  if (words.includes('candidate')) return true
  const name = new Set(nameWords(candidateName))
  return words.length > 0 && name.size > 0 && words.every(word => name.has(word))
}

/**
 * The candidate's lines joined into one text, or null when the transcript does not label both the
 * candidate and at least one other speaker.
 *
 * @param {string} transcript
 * @param {string} candidateName
 * @returns {string|null}
 */
function candidateText(transcript, candidateName) {
  let speakerIsCandidate = null // null = no speaker seen yet
  let sawCandidate = false
  let sawOther = false
  const lines = []

  for (const rawLine of String(transcript || '').split('\n')) {
    const line = rawLine.replace(TIMESTAMP, '')
    const match = line.match(LABEL)
    if (match) {
      speakerIsCandidate = isCandidateLabel(match[1], candidateName)
      if (speakerIsCandidate) sawCandidate = true
      else sawOther = true
      if (speakerIsCandidate) lines.push(match[2])
    } else if (speakerIsCandidate) {
      lines.push(line)
    }
  }

  return sawCandidate && sawOther ? lines.join('\n') : null
}

module.exports = { candidateText, isCandidateLabel }
