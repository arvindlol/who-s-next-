#!/usr/bin/env bash
# Proves that backups can be restored: restores the newest Firestore backup into a separate
# database ("restore-test") in the same project, counts a few collections, then deletes it.
# The live database is not touched.
#
#   PROJECT_ID=<project-id> bash ops/test-restore.sh
#
# Run it on the dev project after the first daily backup exists (the day after setup), and
# again every few months.

set -euo pipefail
: "${PROJECT_ID:?Set PROJECT_ID to the Firebase project ID}"
TARGET="restore-test"

backup="$(gcloud firestore backups list --project="$PROJECT_ID" --format='value(name)' --sort-by='~snapshotTime' | head -1)"
if [ -z "$backup" ]; then
  echo "No backups yet. Backups start the day after ops/setup-operations.sh ran."
  exit 1
fi

echo "Restoring $backup into database '$TARGET' (takes a few minutes)…"
gcloud firestore databases restore --project="$PROJECT_ID" --source-backup="$backup" --destination-database="$TARGET"

echo "Restored. Collection sizes in '$TARGET':"
TOKEN="$(gcloud auth print-access-token)"
for collection in jobs candidates interviews interviewReports; do
  count="$(curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
    "https://firestore.googleapis.com/v1/projects/$PROJECT_ID/databases/$TARGET/documents:runAggregationQuery" \
    -d "{\"structuredAggregationQuery\":{\"structuredQuery\":{\"from\":[{\"collectionId\":\"$collection\"}]},\"aggregations\":[{\"alias\":\"n\",\"count\":{}}]}}" \
    | python3 -c 'import json,sys; r=json.load(sys.stdin); print(r[0]["result"]["aggregateFields"]["n"]["integerValue"])')"
  echo "  $collection: $count"
done

echo "Deleting '$TARGET'…"
gcloud firestore databases delete --project="$PROJECT_ID" --database="$TARGET" --quiet
echo "Restore test passed."
