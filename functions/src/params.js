'use strict'

/**
 * Deploy-time parameters that differ between Firebase projects.
 *
 * Values come from `functions/.env.<alias>` (for example `.env.dev`, `.env.prod`), which the
 * Firebase CLI loads for the project selected with `firebase use <alias>` or `--project <alias>`.
 * Unlike plain `process.env`, a param is also resolved while the CLI analyses the functions, so
 * it can set deploy options such as the region.
 */

const { defineString } = require('firebase-functions/params')

/**
 * Region all functions are deployed to. Keep it in the same region as Firestore and Storage
 * (latency, data residency) and equal to VITE_FUNCTIONS_REGION in the matching frontend env file.
 */
const FUNCTIONS_REGION = defineString('FUNCTIONS_REGION', {
  default: 'asia-south1',
  description: 'Cloud Functions region; must match the Firestore location and the web app setting.',
})

module.exports = { FUNCTIONS_REGION }
