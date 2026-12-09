# Changelog

## Unreleased

### Changed
- New look: a light navy-and-yellow design replaces the dark glass theme. Signed-in pages use a sidebar and a top bar; login and sign-up have a new split layout; the Overview shows workspace numbers, candidates by stage, the interview steps waiting on you, recent candidates and jobs. Page behaviour is unchanged.
- Signed-out visitors now see a public homepage at `/` (previously redirected to `/login`).
- Removed location and jurisdiction wording from the app and the documentation.
- The product is renamed from "Who's Next" to **Shortlyst** everywhere: the app, emails and messages written by the backend, page titles, package names, the emulator project (`demo-shortlyst`), log-based metric names (`shortlyst_*`) and the documentation. Earlier entries below keep the old name.

### Fixed
- Some valid candidate edits were refused with "permission denied": the candidate update rule ran its field checks twice and exceeded Firestore's limit of 1,000 expressions per request. The checks now run once, with the same meaning.
- After clicking the link in the verification email, AI features kept saying the email was not verified until the recruiter chose "I've verified" or the session renewed itself. The app now re-checks when the tab regains focus, and a call refused only for verification refreshes the sign-in token and is retried once.
- The Overview showed 0 for every number when one count failed (for example a missing index); each number now loads on its own and shows "—" when it cannot be loaded.
- Jobs: the PDF job-description preview was blocked by the page's security policy; Firebase Storage is now allowed in frames.
- Candidates: the stage dropdown showed its options as white text on white.
- Jobs → "Screen candidates" now opens New screening on the Candidates step for that job, even when the jobs are still loading.
- New screening says up front when a Gemini API key is missing or the email is unverified, with links to Profile, instead of failing after "Start screening".
- The end-to-end test kept its Firebase connections open after the last step, so the test runner waited for its timeout and reported a failure although every step passed.

### Added
- Profile: "Change email" sends a confirmation link to the new address; the account switches once it is opened.
- Profile: an "Email verification" section with the current status, "Check again" and "Resend link".
- Candidates: "Sample CSV" downloads a file with the columns that "Import CSV" understands.
- Interview plan review: "Download (Word)" and "Print / PDF" produce an interviewer's sheet with answer guides and space for notes.

### Security
- Dependency updates (`npm audit fix`): no critical vulnerabilities remain in the backend or the web app.
- `frontend/.env.production` is ignored by git.

### Deployment
- Deploy hosting for the new frame policy (`firebase deploy --only hosting`), and on Render re-sync the blueprint headers.
- Deploy the Firestore rules (`firebase deploy --only firestore:rules`) for the candidate rule fix.
- Rename: in a project where `ops/setup-operations.sh` already ran, run it again to create the `shortlyst_*` metrics and alerts, then delete the old `whos_next_*` log metrics and their alert policies in Cloud Monitoring. Transcript drafts typed but not yet saved in a browser before this release are not restored.
- Projects set up before 0.3.0 need the indexes in `firestore.indexes.json` (`firebase deploy --only firestore:indexes`); without them the Overview and Reports pages cannot load.

## 0.3.0 — Production readiness (2026-11-25)

### Fixed
- Final reports failed with "Gemini is temporarily busy … [503]": the web app called old, still-deployed functions that used an overloaded model. The app now calls the current functions, and old functions are removed on deploy.
- Hiring decisions were sent as labels instead of values ("Choose a valid hiring decision"); transcript notes and the redaction setting were sent under old field names and silently dropped.
- A plan or report run stopped by a timeout or redeploy left "Generating…" on screen for good; locks now expire one minute after the function's timeout and the page offers a retry.
- The report lock (10 min) was shorter than the function (15 min), so two runs could overlap; a report finished after the transcript was replaced could overwrite the new transcript's state.
- Retrying a failed report saved the transcript again each time; a refused double click still used rate-limit quota.
- Reports written by older versions had no `generatedAt` and were missing from the Reports list.
- Changing an earlier round's decision after the next round had started could move the candidate's stage backwards.
- The security policy blocked the bundled font files; dashboards downloaded whole collections just to count them.

### Added
- Backup Gemini models per step (`GEMINI_*_FALLBACK_MODELS`): after two 503/500/502 answers the call moves to the next model. The model that answered is saved with each result.
- Separate development and production projects (`.firebaserc` aliases `dev` and `prod`; production in `europe-west2`), configured through env files; the build refuses to run with missing settings.
- CI on every pull request: lint, unit tests, build, dependency audit and security-rules tests.
- "Plan round N" on a report decided "Another interview". A round's transcript is locked once its report exists.
- Retention: 3 months after a hiring decision the nightly clean-up deletes that interview's plan, transcript and report. TTL for diagnostics and rate-limit records is set in `firestore.indexes.json`.
- Elapsed time while plans and reports generate; an error screen with Reload (and an automatic reload after a release); accessible dialogs (focus moves in, stays in, and returns).
- AI suggestion warning when the model's suggestion disagrees with the computed scores; quotes are checked against the candidate's own lines when the transcript labels speakers.
- Documentation, kept separately from the code: handover notes, setup and deployment guide, technical design with 23 diagrams (Markdown, HTML, PDF), API reference, data dictionary, developer guide, operations guide, and fictional sample data.
- Operations: `ops/setup-operations.sh` creates log metrics, alerts (function errors, failing AI calls, nightly clean-up), an email channel, a budget alert and Firestore backups (point-in-time recovery plus daily backups); scripts to test alerts, test a restore and check locations; the Operations Guide says what to do for each alert.

### Security
- Saving a Gemini key fails if the Secret Manager key is missing, instead of falling back to a key stored in Firestore. Saving a key checks access to every configured model.
- Verified email required for AI features; 10-character passwords; account deletion needs the password and a sign-in from the last 5 minutes.
- Resume download links are no longer stored; a fresh one is fetched when a resume is opened.
- Jobs and candidates can only be deleted through the functions (complete clean-up); stricter field rules for jobs and candidates.
- Content-Security-Policy, HSTS, frame and referrer headers; long-term caching for built assets only.
- Dependencies updated (Vite 8, React Router 7, patched packages): no known high-severity vulnerabilities.

### Changed
- `purgeDeletedCandidates` is replaced by `nightlyCleanup` (03:15 UTC).
- Older data formats are converted by `functions/scripts/migrate-v2.js`; the web app no longer contains converters for them.
- Retry waits follow Gemini's Retry-After hint (up to 30 s); a cut-off answer is retried with a request for shorter text; every successful AI call is logged with model, attempts and duration.
- Font, icon and all scripts are served from the app's own domain.
- Doc comments on every module and exported function.

## 0.2.0 — Unified version (2026-11-13)

### Merge resolved
- `App.jsx` and `Candidates.jsx` no longer contain merge-conflict markers; the app builds again.
- Candidates page: the richer Candidates UI (CSV import/export, board view, bulk actions, undo, ratings, timeline, quick emails) on the backend's resume-storage contract, plus the `?new=true&returnTo=` flow and a `skills` field.
- The candidates stylesheet lost in the add/add conflict is restored as `pages/Candidates.css` (exact-case name), with its global rules (`.btn--danger`, mobile `.modal__actions`) scoped to the candidates page.
- Pages split into components: `pages/candidates/*`, shared `AppLayout`, `PasswordInput`, `ScreeningReportView`.

### Fixed
- Resumes saved by the old Candidates page could never be screened (wrong field and path). One resume format now: `resumePath`/`resumeUrl`/`resumeName`, path `resumes/{uid}/{candidateId}-{timestamp}-{file}.pdf`; old documents are read correctly and converted by the migration script.
- Activity timeline, feedback and bulk stage changes were blocked by the Firestore rules; an append-only `activity` rule now allows them.
- PDF-only everywhere (upload UI, Storage rules, backend) — DOC/DOCX/TXT uploads used to be accepted and then fail at screening.
- Dashboard "interviews pending" was always 0 and Home job cards always showed 0 candidates (wrong status and a `matches` collection nothing wrote to).
- Interview status `plan_approved` was shown as step 1; one shared status vocabulary is now used everywhere.
- Signing up saved the email prefix instead of the full name; `Auth.jsx` now goes through the auth context. Password placeholder matches the 6-character rule. Added "Forgot password?".
- Plan review always said "Draft, not approved"; it now reflects the real state and hides Approve after approval.
- Regenerating a plan silently cancelled an approval and two parallel generations could collide; generation is now locked, versioned in a transaction and needs explicit confirmation to replace an approved plan.
- "Already advanced" was keyed by screening ID while interviews are per job + candidate; both now use job + candidate. A new screening refreshes the link of a not-yet-approved interview.
- Error messages now show the server's specific reason instead of misleading generic text.
- The email field no longer appends `@gmail.com` silently (suggestions remain).
- Job "Delete permanently" only hid the job; it now really deletes the file, screenings, interviews and reports.
- `.gitignore` was a Python template that ignored every `lib/` folder; replaced with a Node/Firebase one.

### Added
- Transcript step (Firestore-backed): paste or import `.txt`/`.vtt`/`.srt`, speaker mapping, server-side email/phone redaction.
- Final report generated by Gemini against the approved plan: per-question scores, quotes verified against the transcript, area and overall scores computed on the server, AI suggestion, evidence strength.
- Hiring decisions saved on the server with history; the candidate's stage follows the workflow (advanced → Interview Pending, approved → Interview Ready, decision → Offer / Interview Pending / Rejected).
- Reports list page (filterable by job and decision); old report URLs redirect.
- Editing interview questions before approval (wording, answer guide, follow-up, red flag, minutes, order, removal).
- Screening 1–5 candidates (was exactly 2–3) with real progress stages instead of a timer.
- Interview rounds: after "Another interview", advancing again starts round 2.
- Account deletion; full candidate/job erasure with an 8-second undo for candidates and a daily clean-up job.
- Privacy notes about Gemini data use on the Screening and Profile pages.
- Gemini mock mode for the emulator; Firebase emulator configuration; `frontend/.env.example`, `functions/.env.example`.

### Security
- Gemini keys are encrypted with a key from Secret Manager (`GEMINI_KEY_ENCRYPTION_KEY`) instead of a key stored next to them in Firestore; old keys keep working and are upgraded on use or by the migration script.
- Per-user rate limits for key checks, screenings, plans and reports.
- Optional App Check (frontend provider + `ENFORCE_APP_CHECK` for functions).
- Firestore rules validate field names, types and sizes; owner and file paths can't be changed.
- Prompts use `systemInstruction` and mark documents and recruiter text as untrusted data (prompt-injection hardening).
- Diagnostics and rate-limit records carry `expireAt` for TTL clean-up.

### AI reliability
- Structured output (`responseSchema`) for every Gemini call.
- Inconsistent responses are repaired instead of rejected: scores, labels, ranks, summary counts, question numbering, minute totals and topic coverage are computed on the server. One automatic retry with a correction note when a response is structurally unusable.
- Large PDF sets go through the Gemini Files API instead of inline data.
- Blocked or truncated Gemini responses produce clear messages.
- Screening findings are passed into the interview-plan prompt. Model IDs are configurable.

### Developer experience
- Backend split into `src/lib` (pure, unit-tested), `src/gemini`, `src/services`, `src/handlers`.
- Unit tests with Node's built-in runner: `functions` (26 tests) and `frontend` (13 tests).
- ESLint config for the frontend; lazy-loaded routes.
- Removed dead code (`data/screeningDemo.js`, the hardcoded mock report, Vite temp file, empty root lockfile).
- One-off migration script `functions/scripts/migrate-v2.js` (dry run by default).
