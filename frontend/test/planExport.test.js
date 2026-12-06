import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPlanDocument, escapeHtml, planFileName } from '../src/utils/planExport.js'

const plan = {
  candidateName: 'Alex <Morgan>',
  jobTitle: 'Backend Engineer',
  lengthMinutes: 30,
  plannedMinutes: 6,
  statusLabel: 'Approved · version 2',
  model: 'gemini-test',
  sections: [{
    name: 'Core skills',
    questions: [{
      number: 1,
      topic: 'Python',
      type: 'role_skill',
      minutes: 3,
      question: 'How do you stream a <large> file?',
      goodAnswerCovers: ['Generators', 'Chunked reads'],
      followUp: 'What about memory spikes?',
      watchOutFor: 'Loading everything at once',
    }, {
      number: 2,
      topic: 'APIs',
      type: 'situational',
      minutes: 3,
      question: 'Design an async job API.',
      goodAnswerCovers: [],
      followUp: '',
      watchOutFor: '',
    }],
  }],
  resumePoints: [{ point: 'Verify ScaleETL claims', questionNumbers: [1] }],
}

test('escapeHtml escapes markup and quotes', () => {
  assert.equal(escapeHtml('<a href="x">Tom & Jerry\'s</a>'), '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;')
  assert.equal(escapeHtml(null), '')
})

test('the plan document contains every question, its guide and the resume points, escaped', () => {
  const html = buildPlanDocument(plan)
  assert.match(html, /^<!DOCTYPE html>/)
  assert.ok(html.includes('Interview plan · Alex &lt;Morgan&gt;'))
  assert.ok(html.includes('How do you stream a &lt;large&gt; file?'))
  assert.ok(!html.includes('<large>'))
  assert.ok(html.includes('Q1 · Python · Role skill · 3 min'))
  assert.ok(html.includes('Q2 · APIs · Situational · 3 min'))
  assert.ok(html.includes('<li>Chunked reads</li>'))
  assert.ok(html.includes('What about memory spikes?'))
  assert.ok(html.includes('Verify ScaleETL claims (questions 1)'))
  assert.ok(html.includes('Core skills · 2 questions · 6 min'))
  assert.ok(html.includes('30 min interview · 2 questions · 6 min planned'))
  // Empty optional parts are left out rather than shown as empty headings.
  assert.equal(html.match(/Follow-up/g).length, 1)
})

test('planFileName keeps letters and digits only', () => {
  assert.equal(planFileName('Karan Pratap Singh', 'doc'), 'interview-plan-Karan-Pratap-Singh.doc')
  assert.equal(planFileName('a/b:c*?', 'doc'), 'interview-plan-abc.doc')
  assert.equal(planFileName('', 'doc'), 'interview-plan-candidate.doc')
})
