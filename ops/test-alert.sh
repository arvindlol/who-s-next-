#!/usr/bin/env bash
# Checks the alerting path end to end: writes four test log entries that look exactly like
# "AI call failed for good" lines from a Cloud Function. Within about five minutes the
# "Shortlyst: Gemini calls failing" alert should email ALERT_EMAIL.
#
#   PROJECT_ID=<project-id> bash ops/test-alert.sh
#
# Afterwards close the incident in Monitoring → Alerting. The entries are marked "test": true.

set -euo pipefail
: "${PROJECT_ID:?Set PROJECT_ID to the Firebase project ID}"
REGION="${REGION:-europe-west2}"

TOKEN="$(gcloud auth print-access-token)"
entries=""
for i in 1 2 3 4; do
  entries+="{\"severity\":\"ERROR\",\"jsonPayload\":{\"message\":\"Gemini call failed after all attempts.\",\"test\":true,\"n\":$i}},"
done

curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  "https://logging.googleapis.com/v2/entries:write" \
  -d "{
    \"logName\": \"projects/$PROJECT_ID/logs/shortlyst-alert-test\",
    \"resource\": {\"type\": \"cloud_run_revision\", \"labels\": {
      \"project_id\": \"$PROJECT_ID\", \"service_name\": \"alert-test\", \"revision_name\": \"alert-test-00001\",
      \"location\": \"$REGION\", \"configuration_name\": \"alert-test\"}},
    \"entries\": [${entries%,}]
  }" >/dev/null

echo "Wrote 4 test entries. Expect the 'Gemini calls failing' email within about 5 minutes."
