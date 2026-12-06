'use strict'

// Unit tests for finding the candidate's own words in a transcript (lib/speakers.js).

const test = require('node:test')
const assert = require('node:assert/strict')
const { candidateText, isCandidateLabel } = require('../src/lib/speakers')

test('labels match the candidate by full name, first name or the word "candidate"', () => {
  assert.equal(isCandidateLabel('Alex Morgan', 'Alex Morgan'), true)
  assert.equal(isCandidateLabel('Alex', 'Alex Morgan'), true)
  assert.equal(isCandidateLabel('Candidate (Alex)', 'Alex Morgan'), true)
  assert.equal(isCandidateLabel('Interviewer', 'Alex Morgan'), false)
  assert.equal(isCandidateLabel('Alexandra', 'Alex Morgan'), false)
})

test('markdown-bold and timestamped labels are understood; unlabelled lines continue the speaker', () => {
  const transcript = [
    '**Interviewer:** Tell me about the outage.',
    '**Alex Morgan:** I capture heap dumps first.',
    'Then I compare the GC logs.',
    '[00:04:12] Interviewer: And then?',
    '[00:04:15] Alex: I fix the leak.',
  ].join('\n')
  assert.equal(candidateText(transcript, 'Alex Morgan'), 'I capture heap dumps first.\nThen I compare the GC logs.\nI fix the leak.')
})

test('without labels for both the candidate and someone else, the result is null', () => {
  assert.equal(candidateText('Just some notes without speakers.', 'Alex Morgan'), null)
  assert.equal(candidateText('Alex Morgan: I did everything.\nMore of my answer.', 'Alex Morgan'), null)
  assert.equal(candidateText('Interviewer: Question one?\nInterviewer: Question two?', 'Alex Morgan'), null)
})
