'use strict'

const { callable } = require('./callable')
const { fail } = require('../lib/appError')
const { requireApiKey } = require('../lib/validation')
const { USE_GEMINI_MOCK, REQUIRE_VERIFIED_EMAIL, MODELS } = require('../config')
const { assertVerifiedEmail } = require('../lib/authChecks')
const { gemini } = require('../services/gemini')
const { enforceRateLimit } = require('../services/rateLimit')
const { ENCRYPTION_SECRET, saveApiKey, getApiKeyStatus, removeApiKey } = require('../services/keys')

/**
 * One endpoint for the Profile page's key management.
 *
 * Input: `{ action: 'status' | 'validate' | 'save' | 'remove', apiKey? }`.
 * - status: `{ connected, provider, keyEnding?, validatedAt? }`
 * - validate: checks the key with Gemini, including access to every configured primary model → `{ valid }`
 * - save: validates again, then stores the key encrypted → `{ saved, keyEnding }`
 * - remove: deletes the stored key → `{ removed }`
 * Status and remove work for unverified accounts; validate and save need a verified email.
 */
const validateGeminiKey = callable('validateGeminiKey', { secrets: [ENCRYPTION_SECRET], verifiedEmail: false }, async (data, { uid, token }) => {
  const action = data.action || 'validate'

  if (action === 'status') return getApiKeyStatus(uid)

  if (action === 'remove') {
    await removeApiKey(uid)
    return { removed: true, provider: 'gemini' }
  }

  if (action !== 'validate' && action !== 'save') fail('invalid-argument', 'Unsupported API-key action.')

  if (REQUIRE_VERIFIED_EMAIL) assertVerifiedEmail(token)
  const apiKey = requireApiKey(data.apiKey)
  await enforceRateLimit(uid, 'apiKey')

  // Validated again on save, so an unchecked or changed key can never be stored.
  if (!USE_GEMINI_MOCK) await gemini.verifyKey(apiKey, uid, [...new Set(Object.values(MODELS))])

  if (action === 'validate') return { valid: true, provider: 'gemini' }

  const keyEnding = await saveApiKey(uid, apiKey)
  return { saved: true, provider: 'gemini', keyEnding }
})

module.exports = { validateGeminiKey }
