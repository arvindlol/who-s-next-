#!/usr/bin/env bash
# Prints where a project's Firestore database, Storage bucket and Cloud Functions are, and warns
# when they differ.
#
#   PROJECT_ID=<project-id> bash ops/check-locations.sh
#
# Firestore and Storage locations are fixed when they are created; they cannot be moved later.

set -euo pipefail
: "${PROJECT_ID:?Set PROJECT_ID to the Firebase project ID}"

firestore="$(gcloud firestore databases describe --database='(default)' --project="$PROJECT_ID" --format='value(locationId)' 2>/dev/null || echo unknown)"
bucket="$(gcloud storage buckets list --project="$PROJECT_ID" --format='value(name)' 2>/dev/null | grep -E '\.(appspot\.com|firebasestorage\.app)$' | head -1 || true)"
storage="unknown"
[ -n "$bucket" ] && storage="$(gcloud storage buckets describe "gs://$bucket" --format='value(location)' | tr '[:upper:]' '[:lower:]')"
functions="$(gcloud functions list --project="$PROJECT_ID" --format='value(name)' 2>/dev/null | sed -E 's#.*/locations/([^/]+)/.*#\1#' | sort -u | paste -sd, - || true)"

echo "  Firestore:       $firestore"
echo "  Storage bucket:  ${bucket:-none} ($storage)"
echo "  Cloud Functions: ${functions:-none deployed}"

status=0
if [ -n "$functions" ] && [ "$functions" != "$firestore" ]; then
  echo "  WARNING: functions run in $functions but Firestore is in $firestore (slower, and data leaves that region)."
  status=1
fi
exit $status
