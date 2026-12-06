'use strict'

// Central configuration. Values that differ per environment come from functions/.env
// (see functions/.env.example). Nothing here requires a Firebase dependency.

const env = process.env

/**
 * Parses a comma-separated list of model IDs from an environment variable.
 * An unset variable gives `defaults`; a variable set to an empty value gives an empty list,
 * which turns fallback off for that step. Duplicates are removed, order is kept.
 *
 * @param {string|undefined} value Raw environment value.
 * @param {string} defaults Comma-separated defaults used when the variable is unset.
 * @returns {string[]} Model IDs in the order they should be tried.
 */
function modelList(value, defaults) {
  const raw = value === undefined ? defaults : value
  return [...new Set(String(raw).split(',').map(item => item.trim()).filter(Boolean))]
}

// Primary Gemini model for each AI step. Override per environment in functions/.env.
const MODELS = {
  screening: env.GEMINI_SCREENING_MODEL || 'gemini-3.8-flash',
  interview: env.GEMINI_INTERVIEW_MODEL || 'gemini-3.6-flash',
  report: env.GEMINI_REPORT_MODEL || 'gemini-3.6-flash',
}

// Backup models, tried in order when the primary model is overloaded (HTTP 500/502/503).
// Each model has its own capacity, so a busy model rarely means its backup is busy too.
const FALLBACK_MODELS = {
  screening: modelList(env.GEMINI_SCREENING_FALLBACK_MODELS, 'gemini-3.6-flash'),
  interview: modelList(env.GEMINI_INTERVIEW_FALLBACK_MODELS, 'gemini-3.8-flash'),
  report: modelList(env.GEMINI_REPORT_FALLBACK_MODELS, 'gemini-3.8-flash'),
}

// Mock Gemini is only possible inside the Functions emulator, never in production.
const USE_GEMINI_MOCK = env.FUNCTIONS_EMULATOR === 'true' && env.GEMINI_MOCK === 'true'

// Turn on after App Check is configured in the Firebase console (functions/.env).
const ENFORCE_APP_CHECK = env.ENFORCE_APP_CHECK === 'true'

// Callables refuse accounts whose email address is not verified (see handlers/callable.js).
// Only for local emulator testing: REQUIRE_VERIFIED_EMAIL=false in functions/.env.local.
const REQUIRE_VERIFIED_EMAIL = env.REQUIRE_VERIFIED_EMAIL !== 'false'

// Sensitive actions (deleting the account) need a sign-in no older than this.
const RECENT_LOGIN_MAX_AGE_SECONDS = 5 * 60

// Gemini REST client settings. Worst case per call: maxAttempts × generationTimeoutMs plus three
// waits of at most maxRetryAfterMs (4 × 180 s + 3 × 30 s = 13.5 min), which must stay below the
// 15-minute timeout of the plan and report functions.
const GEMINI = {
  baseUrl: 'https://generativelanguage.googleapis.com',
  keyCheckTimeoutMs: 10_000,
  generationTimeoutMs: 180_000,
  // Total attempts per call, shared across the primary model and its fallbacks.
  maxAttempts: 4,
  // Wait before the 2nd, 3rd and 4th attempt on the same model (a little random jitter is added).
  retryDelaysMs: [2_000, 5_000, 10_000],
  retryableStatuses: new Set([500, 502, 503, 504]),
  // When Gemini says how long to wait (Retry-After / RetryInfo), wait that long, up to this cap.
  maxRetryAfterMs: 30_000,
  // Capacity errors that move the remaining attempts to the next fallback model.
  fallbackStatuses: new Set([500, 502, 503]),
  // Failed attempts on one model before switching to its fallback (when a fallback is configured).
  attemptsBeforeFallback: 2,
  // Above this combined PDF size, documents go through the Gemini Files API instead of inline data.
  inlinePdfLimitBytes: 14 * 1024 * 1024,
}

// Server timeouts (seconds) of the long-running callables. The frontend's client timeouts in
// frontend/src/services/api.js are each 60 s longer, so the server's own error reaches the user.
const FUNCTION_TIMEOUTS = {
  screening: 1800,
  interviewPlan: 900,
  finalReport: 900,
}

// A generation lock outlives its function by one minute, so a run that is killed by its timeout
// (or a crash) releases the lock on its own shortly afterwards.
const GENERATION_LOCK_GRACE_MS = 60_000

const LIMITS = {
  maxPdfBytes: 10 * 1024 * 1024,
  minScreeningCandidates: 1,
  maxScreeningCandidates: 5,
  transcriptMinChars: 200,
  transcriptMaxChars: 200_000,
  recruiterNotesMaxChars: 3_000,
  decisionReasonMaxChars: 2_000,
  // Soft-deleted candidates are erased for good by the nightly clean-up after this long.
  softDeleteRetentionMs: 24 * 60 * 60 * 1000,
  // AI-call failure diagnostics expire after this long (Firestore TTL on `expireAt`).
  diagnosticsRetentionMs: 30 * 24 * 60 * 60 * 1000,
  // Transcript, report and plan of an interview are deleted this long after its hiring decision.
  interviewRetentionAfterDecisionMs: 90 * 24 * 60 * 60 * 1000,
  // Screening runs still "running" after this long were stopped by a crash and are removed.
  staleScreeningRunMs: 2 * 60 * 60 * 1000,
  // Documents handled per collection in one nightly run; the rest wait for the next night.
  cleanupBatchLimit: 200,
}

// Per user, per rolling window.
const RATE_LIMITS = {
  apiKey: { limit: 20, windowMs: 60 * 60 * 1000 },
  screening: { limit: 20, windowMs: 60 * 60 * 1000 },
  interviewPlan: { limit: 30, windowMs: 60 * 60 * 1000 },
  finalReport: { limit: 30, windowMs: 60 * 60 * 1000 },
}

const INTERVIEW_LENGTHS = {
  30: { questionCount: 8 },
  45: { questionCount: 11 },
  60: { questionCount: 15 },
}

const INTERVIEW_SENIORITIES = ['Junior', 'Mid', 'Senior']
const INTERVIEW_QUESTION_TYPES = ['role_skill', 'situational', 'behavioural', 'knowledge', 'values']
const LEGACY_INTERVIEW_QUESTION_TYPES = {
  role_skills: 'role_skill',
  behavioral: 'behavioural',
  work_approach: 'values',
}

const PROMPT_VERSIONS = {
  screening: 'screening-v3',
  interviewPlan: 'interview-plan-v3',
  finalReport: 'final-report-v1',
}

module.exports = {
  MODELS,
  FALLBACK_MODELS,
  USE_GEMINI_MOCK,
  ENFORCE_APP_CHECK,
  REQUIRE_VERIFIED_EMAIL,
  RECENT_LOGIN_MAX_AGE_SECONDS,
  GEMINI,
  FUNCTION_TIMEOUTS,
  GENERATION_LOCK_GRACE_MS,
  LIMITS,
  RATE_LIMITS,
  INTERVIEW_LENGTHS,
  INTERVIEW_SENIORITIES,
  INTERVIEW_QUESTION_TYPES,
  LEGACY_INTERVIEW_QUESTION_TYPES,
  PROMPT_VERSIONS,
  modelList,
}
