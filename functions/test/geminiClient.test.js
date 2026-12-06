'use strict'

// Unit tests for the Gemini REST client: retries, model fallback and error mapping.
// A fake `fetch` stands in for the Gemini API, so no network or API key is needed.

const test = require('node:test')
const assert = require('node:assert/strict')
const { GEMINI, modelList } = require('../src/config')
const { createGeminiClient } = require('../src/gemini/client')

// Keep the tests fast: the real delays are seconds long.
const realDelays = [...GEMINI.retryDelaysMs]
test.before(() => GEMINI.retryDelaysMs.splice(0, Infinity, 1, 1, 1))
test.after(() => GEMINI.retryDelaysMs.splice(0, Infinity, ...realDelays))

const busy = () => new Response(JSON.stringify({
  error: { code: 503, status: 'UNAVAILABLE', message: 'This model is currently experiencing high demand.' },
}), { status: 503 })

const badRequest = () => new Response(JSON.stringify({
  error: { code: 400, status: 'INVALID_ARGUMENT', message: 'invalid request' },
}), { status: 400 })

const ok = value => new Response(JSON.stringify({
  candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] }, finishReason: 'STOP' }],
}), { status: 200 })

/** Builds a client whose fetch answers with `respond(model, callNumber)` and records each call. */
function setup(respond) {
  const calls = []
  const failures = []
  const client = createGeminiClient({
    logger: { info() {}, warn() {}, error() {} },
    recordFailure: async details => {
      failures.push(details)
      return 'diagnostic-1'
    },
    fetchImpl: async url => {
      const model = decodeURIComponent(url.match(/models\/([^:]+):/)[1])
      calls.push(model)
      return respond(model, calls.length)
    },
  })
  return { client, calls, failures }
}

const request = extra => ({
  apiKey: 'test-key',
  model: 'primary',
  systemInstruction: 'system',
  parts: [{ text: 'task' }],
  schema: {},
  operation: 'final_report',
  uid: 'user-1',
  ...extra,
})

test('returns the answer of the primary model when it succeeds', async () => {
  const { client, calls } = setup(() => ok({ done: true }))
  let used = null
  const value = await client.generateJson(request({ fallbackModels: ['backup'], onModelUsed: model => { used = model } }))

  assert.deepEqual(value, { done: true })
  assert.equal(used, 'primary')
  assert.deepEqual(calls, ['primary'])
})

test('moves to the fallback model after repeated 503 responses', async () => {
  const { client, calls } = setup(model => (model === 'primary' ? busy() : ok({ done: true })))
  let used = null
  const value = await client.generateJson(request({ fallbackModels: ['backup'], onModelUsed: model => { used = model } }))

  assert.deepEqual(value, { done: true })
  assert.equal(used, 'backup')
  assert.deepEqual(calls, [...Array(GEMINI.attemptsBeforeFallback).fill('primary'), 'backup'])
})

test('retries the same model when no fallback is configured', async () => {
  const { client, calls } = setup((model, callNumber) => (callNumber < 3 ? busy() : ok({ done: true })))
  const value = await client.generateJson(request())

  assert.deepEqual(value, { done: true })
  assert.deepEqual(calls, ['primary', 'primary', 'primary'])
})

test('does not retry or switch models on a 400 error', async () => {
  const { client, calls } = setup(() => badRequest())
  await assert.rejects(client.generateJson(request({ fallbackModels: ['backup'] })), /rejected/)
  assert.deepEqual(calls, ['primary'])
})

test('records every model tried when all of them are busy', async () => {
  const { client, calls, failures } = setup(() => busy())
  await assert.rejects(client.generateJson(request({ fallbackModels: ['backup'] })), /temporarily busy/)

  assert.equal(calls.length, GEMINI.maxAttempts)
  assert.deepEqual(failures[0].requestMetadata.modelsTried, ['primary', 'backup'])
  assert.deepEqual(failures[0].attempts.map(attempt => attempt.model), ['primary', 'primary', 'backup', 'backup'])
})

test('ignores a fallback that repeats the primary model', async () => {
  const { client, calls } = setup(() => busy())
  await assert.rejects(client.generateJson(request({ fallbackModels: ['primary'] })), /temporarily busy/)
  assert.ok(calls.every(model => model === 'primary'))
})

test('modelList parses comma-separated model IDs from the environment', () => {
  assert.deepEqual(modelList(undefined, 'a,b'), ['a', 'b'])
  assert.deepEqual(modelList(' x , y ,x ', 'a'), ['x', 'y'])
  assert.deepEqual(modelList('', 'a'), [])
})

// ---------- API-key check ----------

test('verifyKey checks every configured model and names one the key cannot use', async () => {
  const paths = []
  const client = createGeminiClient({
    logger: { info() {}, warn() {}, error() {} },
    recordFailure: async () => null,
    fetchImpl: async url => {
      paths.push(url.split('/v1beta/')[1])
      return url.endsWith('missing-model')
        ? new Response(JSON.stringify({ error: { code: 404, message: 'model not found' } }), { status: 404 })
        : new Response('{}', { status: 200 })
    },
  })

  await client.verifyKey('test-key', 'user-1', ['model-a', 'model-b'])
  assert.deepEqual(paths, ['models/model-a', 'models/model-b'])

  await assert.rejects(client.verifyKey('test-key', 'user-1', ['model-a', 'missing-model']), /cannot use the model "missing-model"/)
})

test('verifyKey without models only checks that the key works', async () => {
  const paths = []
  const client = createGeminiClient({
    logger: { info() {}, warn() {}, error() {} },
    recordFailure: async () => null,
    fetchImpl: async url => {
      paths.push(url.split('/v1beta/')[1])
      return new Response(JSON.stringify({ error: { code: 400, message: 'API key not valid' } }), { status: 400 })
    },
  })
  await assert.rejects(client.verifyKey('bad-key', 'user-1'))
  assert.deepEqual(paths, ['models?pageSize=1'])
})

// ---------- retry hints and truncation ----------

const { parseRetryAfter } = require('../src/gemini/errors')
const { correctionNote } = require('../src/lib/prompts')

test('parseRetryAfter reads RetryInfo, seconds and dates', () => {
  assert.equal(parseRetryAfter(null, [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '13s' }]), 13_000)
  assert.equal(parseRetryAfter('2', []), 2_000)
  assert.equal(parseRetryAfter(new Date(10_000).toUTCString(), [], 4_000), 6_000)
  assert.equal(parseRetryAfter('', []), 0)
  assert.equal(parseRetryAfter('soon', []), 0)
})

test('a retry waits as long as Gemini asks, within the cap', async () => {
  let calls = 0
  const client = createGeminiClient({
    logger: { info() {}, warn() {}, error() {} },
    recordFailure: async () => null,
    fetchImpl: async () => {
      calls += 1
      return calls === 1
        ? new Response(JSON.stringify({ error: { code: 503, message: 'overloaded' } }), { status: 503, headers: { 'Retry-After': '0.2' } })
        : ok({ done: true })
    },
  })
  const started = Date.now()
  await client.generateJson(request())
  assert.ok(Date.now() - started >= 190, 'waited for the Retry-After time')
})

test('the retry after a cut-off answer asks for shorter text', () => {
  assert.match(correctionNote('Gemini’s response was cut off before it finished.'), /Keep every text field short/)
  assert.doesNotMatch(correctionNote('Gemini returned an empty report.'), /Keep every text field short/)
})

// ---------- timeouts and cut-off answers ----------

test('a request that times out is retried, and reported as a timeout when every attempt does', async () => {
  const abort = () => {
    const error = new Error('aborted')
    error.name = 'AbortError'
    throw error
  }
  const { client, calls } = setup(() => abort())
  await assert.rejects(client.generateJson(request()), error => error.code === 'deadline-exceeded')
  assert.equal(calls.length, GEMINI.maxAttempts)
})

test('a cut-off answer is reported as unusable data, so the caller can retry with a correction', async () => {
  const { client } = setup(() => new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text: '{"summary": "Half an ans' }] }, finishReason: 'MAX_TOKENS' }],
  }), { status: 200 }))
  await assert.rejects(client.generateJson(request()), error => error.code === 'data-loss' && /cut off/.test(error.message))
})
