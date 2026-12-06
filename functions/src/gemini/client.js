'use strict'

/**
 * Gemini REST client used by every AI step (screening, interview plan, final report).
 *
 * Responsibilities: send generateContent requests with a JSON response schema, retry transient
 * failures, move to a fallback model when the primary model is overloaded, upload large PDFs via
 * the Files API, and turn provider failures into user-facing AppErrors.
 *
 * This module has no Firebase imports; logging and failure recording are injected so it can be
 * unit-tested with a fake `fetch`.
 */

const { GEMINI } = require('../config')
const { AppError } = require('../lib/appError')
const { readFailure, geminiError } = require('./errors')
const { extractJson } = require('./response')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Wait before the next attempt on the same model.
 *
 * @param {number} attemptOnModel 1-based number of the attempt that just failed on this model.
 * @returns {number} Delay in milliseconds (0 when no further delay is configured).
 */
function retryDelayMs(attemptOnModel) {
  const base = GEMINI.retryDelaysMs[attemptOnModel - 1] || 0
  return base ? base + Math.floor(Math.random() * 500) : 0
}

/**
 * Gemini REST client. Dependencies are injected so the module has no Firebase imports:
 *  - logger: { info, warn, error }
 *  - recordFailure: async (details) => diagnosticId | null
 *  - fetchImpl: defaults to global fetch
 */
function createGeminiClient({ logger, recordFailure, fetchImpl = globalThis.fetch }) {
  async function timedFetch(url, options, timeoutMs) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetchImpl(url, { ...options, signal: controller.signal })
    } finally {
      clearTimeout(timeout)
    }
  }

  /**
   * Calls generateContent and returns the parsed JSON answer.
   *
   * Attempts are shared across models: up to `GEMINI.maxAttempts` in total. Transient failures
   * (network, timeout, HTTP 5xx) are retried after a short delay. When the current model returns
   * HTTP 500/502/503 `GEMINI.attemptsBeforeFallback` times, the remaining attempts move to the next
   * model in `fallbackModels` without waiting, because each model has its own capacity.
   * Other errors (400, 401/403, 404, 429) are not retried.
   *
   * @param {object} options
   * @param {string} options.apiKey The user's Gemini API key.
   * @param {string} options.model Primary model ID.
   * @param {string[]} [options.fallbackModels] Backup model IDs, tried in order.
   * @param {(model: string) => void} [options.onModelUsed] Called with the model that answered.
   * @param {string} options.systemInstruction System prompt.
   * @param {object[]} options.parts Request parts (text, inline PDFs or Files API references).
   * @param {object} options.schema JSON response schema.
   * @param {string} options.operation Operation name for logs and errors, e.g. 'final_report'.
   * @param {string} options.uid Caller's user ID (for logs and diagnostics only).
   * @param {object} [options.context] Extra IDs for logs, e.g. { interviewId }. No personal data.
   * @param {object} [options.requestMetadata] Sizes and counts stored with a failure diagnostic.
   * @returns {Promise<object>} The parsed JSON payload.
   * @throws {AppError} 'unavailable' | 'deadline-exceeded' | 'resource-exhausted' |
   *   'permission-denied' | 'invalid-argument' | 'failed-precondition' | 'data-loss' | 'internal'.
   */
  async function generateJson({
    apiKey,
    model,
    fallbackModels = [],
    onModelUsed,
    systemInstruction,
    parts,
    schema,
    operation,
    uid,
    context = {},
    requestMetadata = {},
  }) {
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature: 0.2,
      },
    })
    const models = [model, ...fallbackModels.filter(candidate => candidate && candidate !== model)]
    const metadata = { ...requestMetadata, requestBodyBytes: Buffer.byteLength(body), modelsTried: [] }
    const attempts = []
    let failure = null
    let modelIndex = 0
    let attemptsOnModel = 0
    const callStartedAt = Date.now()

    for (let attempt = 1; attempt <= GEMINI.maxAttempts; attempt += 1) {
      const currentModel = models[modelIndex]
      if (!metadata.modelsTried.includes(currentModel)) metadata.modelsTried.push(currentModel)
      attemptsOnModel += 1
      const startedAt = Date.now()
      let response = null

      try {
        response = await timedFetch(
          `${GEMINI.baseUrl}/v1beta/models/${encodeURIComponent(currentModel)}:generateContent`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body },
          GEMINI.generationTimeoutMs,
        )
      } catch (error) {
        const timedOut = error?.name === 'AbortError'
        failure = {
          httpStatus: null,
          category: timedOut ? 'timeout' : 'network_error',
          safeMessage: timedOut ? 'The Gemini request exceeded the configured timeout.' : 'The Gemini request failed before receiving an HTTP response.',
        }
      }

      if (response?.ok) {
        const durationMs = Date.now() - startedAt
        attempts.push({ attempt, model: currentModel, outcome: 'success', httpStatus: response.status, category: 'success', durationMs })
        // One structured line per successful call, for monitoring latency, retries and fallbacks.
        logger.info('Gemini generation succeeded.', {
          uid, operation, model: currentModel, primaryModel: model, usedFallback: currentModel !== model,
          attempts: attempt, durationMs, totalDurationMs: Date.now() - callStartedAt, ...context,
        })

        let payload
        try {
          payload = await response.json()
        } catch {
          throw new AppError('data-loss', 'Gemini returned a response that could not be read.')
        }
        const value = extractJson(payload)
        if (onModelUsed) onModelUsed(currentModel)
        return value
      }

      if (response) failure = await readFailure(response)
      const durationMs = Date.now() - startedAt
      attempts.push({ attempt, model: currentModel, outcome: 'failed', httpStatus: failure?.httpStatus || null, category: failure?.category || 'unknown', durationMs })

      const retryable = failure?.httpStatus == null || GEMINI.retryableStatuses.has(failure.httpStatus)
      const switchModel = GEMINI.fallbackStatuses.has(failure?.httpStatus)
        && modelIndex < models.length - 1
        && attemptsOnModel >= GEMINI.attemptsBeforeFallback
        && attempt < GEMINI.maxAttempts
      // No wait when switching: the fallback model's capacity is independent of the busy one.
      // Otherwise wait our own back-off, or longer if Gemini asked for it (capped).
      const askedDelayMs = Math.min(failure?.retryAfterMs || 0, GEMINI.maxRetryAfterMs)
      const delayMs = switchModel || !retryable || attempt >= GEMINI.maxAttempts
        ? 0
        : Math.max(retryDelayMs(attemptsOnModel), askedDelayMs)

      logger.warn('Gemini generation attempt failed.', {
        uid, operation, model: currentModel, primaryModel: model, attempt, maxAttempts: GEMINI.maxAttempts,
        httpStatus: failure?.httpStatus || null,
        providerStatus: failure?.providerStatus || null,
        providerReason: failure?.providerReason || null,
        category: failure?.category || 'unknown',
        safeMessage: failure?.safeMessage || null,
        durationMs,
        retrying: switchModel || delayMs > 0,
        retryDelayMs: delayMs || null,
        nextModel: switchModel ? models[modelIndex + 1] : null,
        ...context,
      })

      if (switchModel) {
        modelIndex += 1
        attemptsOnModel = 0
        continue
      }
      if (!delayMs) break
      await sleep(delayMs)
    }

    const diagnosticId = await recordFailure({ uid, operation, model, context, attempts, failure, requestMetadata: metadata })
    // One error line per call that failed for good (all attempts and backup models used).
    // The "Gemini failures" alert in ops/alerts counts this exact message.
    logger.error('Gemini call failed after all attempts.', {
      uid, operation, primaryModel: model, modelsTried: metadata.modelsTried, attempts: attempts.length,
      httpStatus: failure?.httpStatus || null, category: failure?.category || 'unknown', diagnosticId,
      totalDurationMs: Date.now() - callStartedAt, ...context,
    })
    throw geminiError(failure, operation, attempts.length, diagnosticId)
  }

  /** GET request for key checks; network failures become user-facing AppErrors. */
  async function keyCheckRequest(apiKey, uid, path) {
    try {
      return await timedFetch(
        `${GEMINI.baseUrl}/v1beta/${path}`,
        { method: 'GET', headers: { 'x-goog-api-key': apiKey } },
        GEMINI.keyCheckTimeoutMs,
      )
    } catch (error) {
      logger.error('Gemini API-key validation request failed.', { uid, error: error?.name || 'UnknownError' })
      if (error?.name === 'AbortError') throw new AppError('deadline-exceeded', 'Gemini took too long to respond. Try again.')
      throw new AppError('unavailable', 'Gemini could not be reached. Check your connection and try again.')
    }
  }

  /**
   * Checks that an API key works and can use every model the app needs.
   * Each `models/{id}` lookup is authenticated, so it also proves the key itself is valid.
   *
   * @param {string} apiKey
   * @param {string} uid For logs only.
   * @param {string[]} [models] Model IDs the key must be able to use; none = only check the key.
   * @throws {AppError} 'failed-precondition' naming the model the key cannot use, or a Gemini error.
   */
  async function verifyKey(apiKey, uid, models = []) {
    const paths = models.length ? models.map(model => `models/${encodeURIComponent(model)}`) : ['models?pageSize=1']

    for (const [index, path] of paths.entries()) {
      const response = await keyCheckRequest(apiKey, uid, path)
      if (response.ok) continue

      const failure = await readFailure(response)
      logger.warn('Gemini API-key validation failed.', { uid, path, httpStatus: failure.httpStatus, category: failure.category, safeMessage: failure.safeMessage })
      if (failure.httpStatus === 404 && models[index]) {
        throw new AppError('failed-precondition', `This API key cannot use the model "${models[index]}", which Shortlyst needs. Use a key from a project with access to it.`, { reason: 'model-not-available' })
      }
      throw geminiError(failure, 'api_key_validation', 1)
    }
  }

  /** Uploads a PDF through the Files API (resumable protocol) and waits until it is ready. */
  async function uploadPdf({ apiKey, contents, displayName, uid }) {
    const start = await timedFetch(
      `${GEMINI.baseUrl}/upload/v1beta/files`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'X-Goog-Upload-Protocol': 'resumable',
          'X-Goog-Upload-Command': 'start',
          'X-Goog-Upload-Header-Content-Length': String(contents.length),
          'X-Goog-Upload-Header-Content-Type': 'application/pdf',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ file: { display_name: displayName.slice(0, 120) } }),
      },
      GEMINI.generationTimeoutMs,
    )
    if (!start.ok) throw geminiError(await readFailure(start), 'file_upload', 1)

    const uploadUrl = start.headers.get('x-goog-upload-url')
    if (!uploadUrl) throw new AppError('unavailable', 'Gemini did not accept the document upload. Please try again.')

    const upload = await timedFetch(
      uploadUrl,
      {
        method: 'POST',
        headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
        body: contents,
      },
      GEMINI.generationTimeoutMs,
    )
    if (!upload.ok) throw geminiError(await readFailure(upload), 'file_upload', 1)

    let file = (await upload.json())?.file
    const deadline = Date.now() + 90_000
    while (file?.state === 'PROCESSING' && Date.now() < deadline) {
      await sleep(2_000)
      const check = await timedFetch(
        `${GEMINI.baseUrl}/v1beta/${file.name}`,
        { method: 'GET', headers: { 'x-goog-api-key': apiKey } },
        GEMINI.keyCheckTimeoutMs,
      )
      if (!check.ok) break
      file = await check.json()
    }

    if (!file?.uri || file.state === 'FAILED' || file.state === 'PROCESSING') {
      logger.warn('Gemini file upload did not become ready.', { uid, state: file?.state || 'unknown' })
      throw new AppError('unavailable', 'Gemini could not process one of the documents. Please try again.')
    }
    return { name: file.name, uri: file.uri }
  }

  /** Best-effort clean-up of uploaded files (they also expire automatically after 48 hours). */
  async function deleteFiles(apiKey, names) {
    await Promise.all(names.map(name => timedFetch(
      `${GEMINI.baseUrl}/v1beta/${name}`,
      { method: 'DELETE', headers: { 'x-goog-api-key': apiKey } },
      GEMINI.keyCheckTimeoutMs,
    ).catch(() => null)))
  }

  /**
   * Turns PDFs into request parts: inline when small, otherwise via the Files API.
   * Returns { parts, cleanup } — always call cleanup() afterwards.
   */
  async function pdfParts({ apiKey, uid, documents }) {
    const totalBytes = documents.reduce((total, document) => total + document.contents.length, 0)

    if (totalBytes <= GEMINI.inlinePdfLimitBytes) {
      return {
        mode: 'inline',
        parts: documents.map(document => [
          { text: document.label },
          { inlineData: { mimeType: 'application/pdf', data: document.contents.toString('base64') } },
        ]).flat(),
        cleanup: async () => {},
      }
    }

    const uploaded = []
    try {
      for (const document of documents) {
        uploaded.push(await uploadPdf({ apiKey, contents: document.contents, displayName: document.label, uid }))
      }
    } catch (error) {
      await deleteFiles(apiKey, uploaded.map(file => file.name))
      throw error
    }

    return {
      mode: 'files_api',
      parts: documents.map((document, index) => [
        { text: document.label },
        { fileData: { mimeType: 'application/pdf', fileUri: uploaded[index].uri } },
      ]).flat(),
      cleanup: () => deleteFiles(apiKey, uploaded.map(file => file.name)),
    }
  }

  return { generateJson, verifyKey, pdfParts }
}

module.exports = { createGeminiClient }
