/**
 * Interview plan export: one self-contained HTML document (an interviewer's sheet with space for
 * notes) that is downloaded as a Word file or opened for printing / saving as PDF.
 */

const TYPE_LABELS = {
  role_skill: 'Role skill',
  situational: 'Situational',
  behavioural: 'Behavioural',
  knowledge: 'Knowledge',
  values: 'Values',
}

/** Escapes text for HTML element content and attribute values. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** File name for the exported plan, safe on every operating system. */
export function planFileName(candidateName, extension) {
  const name = String(candidateName || 'candidate').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-') || 'candidate'
  return `interview-plan-${name}.${extension}`
}

const STYLES = `
  body { font-family: Calibri, Arial, sans-serif; color: #111; font-size: 11pt; line-height: 1.4; margin: 24px; }
  h1 { font-size: 18pt; margin: 0 0 4px; }
  h2 { font-size: 13pt; margin: 22px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #999; }
  .meta { color: #444; margin: 0 0 4px; }
  .question { margin: 0 0 16px; padding: 10px 12px; border: 1px solid #ccc; page-break-inside: avoid; }
  .question-head { font-size: 9pt; color: #555; margin: 0 0 4px; }
  .question-text { font-weight: bold; margin: 0 0 6px; }
  .label { font-weight: bold; margin: 6px 0 2px; }
  ul { margin: 0 0 4px 18px; padding: 0; }
  p { margin: 0 0 4px; }
  .notes { margin-top: 8px; border-top: 1px dashed #aaa; padding-top: 4px; color: #555; min-height: 60px; }
  .footer { margin-top: 24px; font-size: 9pt; color: #555; }
`

/**
 * Builds the printable plan document.
 *
 * @param {object} input
 * @param {string} input.candidateName
 * @param {string} input.jobTitle
 * @param {number} input.lengthMinutes Interview length chosen by the recruiter.
 * @param {number} input.plannedMinutes Sum of the questions' minutes.
 * @param {string} input.statusLabel For example "Approved · version 1".
 * @param {string} [input.model] Model that generated the plan.
 * @param {Array<{ name: string, questions: object[] }>} input.sections
 * @param {Array<{ point: string, questionNumbers?: number[] }>} [input.resumePoints]
 * @returns {string} A complete HTML document.
 */
export function buildPlanDocument({ candidateName, jobTitle, lengthMinutes, plannedMinutes, statusLabel, model, sections, resumePoints = [] }) {
  const questionCount = sections.reduce((total, section) => total + section.questions.length, 0)
  const title = `Interview plan · ${candidateName}`

  const sectionHtml = sections.map(section => {
    const minutes = section.questions.reduce((total, question) => total + (Number(question.minutes) || 0), 0)
    const questions = section.questions.map(question => `
      <div class="question">
        <p class="question-head">Q${escapeHtml(question.number)} · ${escapeHtml(question.topic)} · ${escapeHtml(TYPE_LABELS[question.type] || question.type)} · ${escapeHtml(question.minutes)} min</p>
        <p class="question-text">${escapeHtml(question.question)}</p>
        ${question.goodAnswerCovers?.length ? `<p class="label">A good answer covers</p><ul>${question.goodAnswerCovers.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : ''}
        ${question.followUp ? `<p class="label">Follow-up</p><p>${escapeHtml(question.followUp)}</p>` : ''}
        ${question.watchOutFor ? `<p class="label">Watch out for</p><p>${escapeHtml(question.watchOutFor)}</p>` : ''}
        <p class="notes">Notes:</p>
      </div>`).join('')
    return `<h2>${escapeHtml(section.name)} · ${section.questions.length} ${section.questions.length === 1 ? 'question' : 'questions'} · ${minutes} min</h2>${questions}`
  }).join('')

  const probesHtml = resumePoints.length
    ? `<h2>Resume points to probe</h2><ul>${resumePoints.map(item => `<li>${escapeHtml(item.point)}${item.questionNumbers?.length ? ` (questions ${escapeHtml(item.questionNumbers.join(', '))})` : ''}</li>`).join('')}</ul>`
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p class="meta">${escapeHtml(jobTitle)} · ${escapeHtml(lengthMinutes)} min interview · ${questionCount} questions · ${escapeHtml(plannedMinutes)} min planned</p>
<p class="meta">${escapeHtml(statusLabel)}${model ? ` · Generated with ${escapeHtml(model)}` : ''}</p>
${probesHtml}
${sectionHtml}
<p class="footer">Confidential candidate information. Prepared with Shortlyst; the hiring decision stays with the interviewer.</p>
</body>
</html>`
}

/** Downloads the document as a Word file (Word, Google Docs and LibreOffice open it). */
export function downloadPlanAsWord(html, fileName) {
  const url = URL.createObjectURL(new Blob(['﻿', html], { type: 'application/msword' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Opens the document in a new window and starts printing, where "Save as PDF" is available.
 * Returns false when the browser blocked the window.
 */
export function printPlan(html) {
  const printWindow = window.open('', '_blank')
  if (!printWindow) return false
  printWindow.document.open()
  printWindow.document.write(html)
  printWindow.document.close()
  printWindow.focus()
  // Give the new document a moment to lay out before the print dialog takes a snapshot of it.
  setTimeout(() => printWindow.print(), 250)
  return true
}
