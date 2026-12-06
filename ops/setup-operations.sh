#!/usr/bin/env bash
# Sets up monitoring, alerts, a budget alert and Firestore backups for one Shortlyst project.
#
# Run it in Google Cloud Shell (it already has gcloud and is signed in), from the repository root:
#
#   PROJECT_ID=<project-id> ALERT_EMAIL=<team-address@example.com> bash ops/setup-operations.sh
#
# Optional settings:
#   BILLING_ACCOUNT=<billing-account-id>   add a monthly budget alert (find it with: gcloud billing accounts list)
#   BUDGET_AMOUNT=50GBP                    budget per month, in the billing account's currency (default 50GBP)
#   SITE_HOST=<app-domain>                 add an uptime check on https://<app-domain>/login
#   BACKUP_RETENTION=7d                    how long daily backups are kept (default 7d)
#
# Safe to run again: existing metrics, channels and schedules are left as they are; alert policies
# with the same name are not duplicated.

set -euo pipefail

: "${PROJECT_ID:?Set PROJECT_ID to the Firebase project ID}"
: "${ALERT_EMAIL:?Set ALERT_EMAIL to the address that should receive alerts}"
BUDGET_AMOUNT="${BUDGET_AMOUNT:-50GBP}"
BACKUP_RETENTION="${BACKUP_RETENTION:-7d}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

gc() { gcloud --project="$PROJECT_ID" --quiet "$@"; }
step() { printf '\n== %s\n' "$*"; }

step "Enabling the APIs this needs"
gc services enable logging.googleapis.com monitoring.googleapis.com firestore.googleapis.com billingbudgets.googleapis.com

# ---------------------------------------------------------------------------
step "Log-based metrics"
create_metric() { # name, description, filter
  if gc logging metrics describe "$1" >/dev/null 2>&1; then
    echo "  $1 exists"
  else
    gc logging metrics create "$1" --description="$2" --log-filter="$3"
    echo "  $1 created"
  fi
}
create_metric shortlyst_function_errors \
  "Errors logged by Shortlyst Cloud Functions (excluding the two cases with their own alerts)" \
  'resource.type="cloud_run_revision" AND severity>=ERROR AND NOT jsonPayload.message="Gemini call failed after all attempts." AND NOT jsonPayload.message="Nightly clean-up task failed."'
create_metric shortlyst_gemini_failures \
  "AI calls that failed after all retries and backup models" \
  'resource.type="cloud_run_revision" AND jsonPayload.message="Gemini call failed after all attempts."'
create_metric shortlyst_cleanup_failures \
  "Failed tasks of the nightly clean-up (retention, soft deletes, stale screenings)" \
  'resource.type="cloud_run_revision" AND jsonPayload.message="Nightly clean-up task failed."'

# ---------------------------------------------------------------------------
step "Email notification channel for $ALERT_EMAIL"
TOKEN="$(gcloud auth print-access-token)"
API="https://monitoring.googleapis.com/v3/projects/$PROJECT_ID/notificationChannels"
CHANNEL="$(curl -sS -H "Authorization: Bearer $TOKEN" "$API?filter=type%3D%22email%22" \
  | python3 -c "import json,sys; e=sys.argv[1]; print(next((c['name'] for c in json.load(sys.stdin).get('notificationChannels',[]) if c.get('labels',{}).get('email_address')==e),''))" "$ALERT_EMAIL")"
if [ -z "$CHANNEL" ]; then
  CHANNEL="$(curl -sS -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' "$API" \
    -d "{\"type\":\"email\",\"displayName\":\"Shortlyst alerts\",\"labels\":{\"email_address\":\"$ALERT_EMAIL\"}}" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])')"
  echo "  created $CHANNEL"
else
  echo "  exists: $CHANNEL"
fi

# ---------------------------------------------------------------------------
step "Alert policies"
EXISTING="$(gc monitoring policies list --format='value(displayName)')"
for file in "$HERE"/alerts/*.json; do
  name="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["displayName"])' "$file")"
  if grep -Fxq "$name" <<<"$EXISTING"; then
    echo "  exists: $name"
  else
    gc monitoring policies create --policy-from-file="$file" --notification-channels="$CHANNEL" >/dev/null
    echo "  created: $name"
  fi
done

if [ -n "${SITE_HOST:-}" ]; then
  step "Uptime check on https://$SITE_HOST/login"
  if gc monitoring uptime list-configs --format='value(displayName)' | grep -Fxq "Shortlyst web app"; then
    echo "  exists"
  else
    gc monitoring uptime create "Shortlyst web app" --resource-type=uptime-url \
      --resource-labels="host=$SITE_HOST,project_id=$PROJECT_ID" --protocol=https --path=/login --period=5
    echo "  created (add an alert on it in Monitoring → Uptime checks if wanted)"
  fi
fi

# ---------------------------------------------------------------------------
if [ -n "${BILLING_ACCOUNT:-}" ]; then
  step "Monthly budget alert ($BUDGET_AMOUNT)"
  if gcloud billing budgets list --billing-account="$BILLING_ACCOUNT" --format='value(displayName)' | grep -Fxq "Shortlyst $PROJECT_ID"; then
    echo "  exists"
  else
    gcloud billing budgets create --billing-account="$BILLING_ACCOUNT" \
      --display-name="Shortlyst $PROJECT_ID" --budget-amount="$BUDGET_AMOUNT" \
      --filter-projects="projects/$PROJECT_ID" \
      --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0,basis=forecasted-spend \
      --notifications-rule-monitoring-notification-channels="$CHANNEL"
    echo "  created"
  fi
else
  step "Budget alert skipped (set BILLING_ACCOUNT to add one)"
fi

# ---------------------------------------------------------------------------
step "Firestore backups"
gc firestore databases update --database='(default)' --enable-pitr >/dev/null
echo "  point-in-time recovery on (7 days)"
if gc firestore backups schedules list --database='(default)' --format='value(name)' | grep -q .; then
  echo "  daily backup schedule exists"
else
  gc firestore backups schedules create --database='(default)' --recurrence=daily --retention="$BACKUP_RETENTION"
  echo "  daily backups, kept $BACKUP_RETENTION"
fi

# ---------------------------------------------------------------------------
step "Locations"
bash "$HERE/check-locations.sh" || echo "  (see the warning above)"

step "Done. Next: test the alert path with ops/test-alert.sh, and a restore with ops/test-restore.sh after the first backup."
