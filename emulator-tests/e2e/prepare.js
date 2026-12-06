'use strict'

/**
 * Prepares the functions folder for the end-to-end test, without touching existing settings:
 *  - functions/.env.local    → GEMINI_MOCK=true, so no request reaches Gemini;
 *  - functions/.secret.local → a throw-away GEMINI_KEY_ENCRYPTION_KEY for the emulator.
 * Both files are git-ignored and only read by the emulators.
 */

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const functionsDir = path.join(__dirname, '..', '..', 'functions')
const envLocal = path.join(functionsDir, '.env.local')
const secretLocal = path.join(functionsDir, '.secret.local')

if (!fs.existsSync(envLocal)) {
  fs.writeFileSync(envLocal, 'GEMINI_MOCK=true\n')
  console.log('Created functions/.env.local with GEMINI_MOCK=true')
} else if (!/^\s*GEMINI_MOCK\s*=\s*true\s*$/m.test(fs.readFileSync(envLocal, 'utf8'))) {
  console.error('functions/.env.local exists but does not set GEMINI_MOCK=true. Add that line, so the test never calls Gemini.')
  process.exit(1)
}

if (!fs.existsSync(secretLocal)) {
  fs.writeFileSync(secretLocal, `GEMINI_KEY_ENCRYPTION_KEY=${crypto.randomBytes(32).toString('base64')}\n`)
  console.log('Created functions/.secret.local with a throw-away encryption key')
}
