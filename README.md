# Shortlyst

AI-assisted interview preparation and candidate evaluation for recruiters. The recruiter stays in
charge: the AI screens resumes, drafts structured interview plans and evaluates transcripts, while
every decision is made and recorded by a person.

## Workflow

1. **Jobs**: upload a job description (PDF) with optional extra hiring criteria.
2. **Candidates**: add candidates with a PDF resume (one by one or CSV import) and track their stage in a list or board view.
3. **Screening**: compare 1–5 resumes with a job description; Gemini scores, ranks and explains each fit.
4. **Interview plan**: advance a candidate; generate a timed, structured plan with answer guides; edit and approve it.
5. **Interview**: run it outside the app using the approved plan.
6. **Transcript**: paste or import (.txt/.vtt/.srt) the transcript; contact details are redacted by default.
7. **Final report**: Gemini scores each planned question against its answer guide with verified quotes; the recruiter records the decision (offer / another interview / do not progress), which also updates the candidate's stage. Once a report exists, that round's transcript is locked.
8. **Next round** (optional): after "Another interview", **Plan round N** on the report starts a new round with its own plan, transcript and report.

## Technology

| Part | Technology | Folder / file |
|---|---|---|
| Web app | React 18, Vite 8, React Router 7 | `frontend/` |
| Backend | Cloud Functions v2, Node 22 | `functions/` |
| Data | Cloud Firestore | `firestore.rules`, `firestore.indexes.json` |
| Files | Cloud Storage (PDF only, ≤ 10 MB) | `storage.rules` |
| Auth | Firebase Authentication (email and password, verified email) | `frontend/src/auth.jsx` |
| AI | Google Gemini REST API, each user's own key (stored encrypted) | `functions/src/gemini/` |
| Hosting | Firebase Hosting with security headers | `firebase.json` |

## Requirements

- Node.js 22.12 or newer
- Firebase CLI: `npm i -g firebase-tools`, then `firebase login`
- Java 21, only for the local emulators and the emulator tests
- A Gemini API key (from [Google AI Studio](https://aistudio.google.com/app/apikey)) for real AI results
- To deploy: a Firebase project on the Blaze plan, and Owner access (or Firebase Admin, Cloud
  Functions Admin, Secret Manager Admin and Service Account User)

## Getting started

Install the dependencies once:

```bash
cd functions && npm ci && cd ..
cd frontend && npm ci && cd ..
```

### Option A: against the dev project

Uses the deployed dev backend and its data. You need access to the dev project.

```bash
cd frontend
npm run dev          # http://localhost:5173
```

Sign up, open the link in the verification email, then save your Gemini API key in **Profile**.

### Option B: everything local, Gemini mocked

No cloud project or Gemini key needed; AI results are fixed test answers.

1. Create `functions/.env.local`:
   ```
   GEMINI_MOCK=true
   REQUIRE_VERIFIED_EMAIL=false
   ```
2. Create a throw-away encryption key:
   ```bash
   node -e "console.log('GEMINI_KEY_ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('base64'))" > functions/.secret.local
   ```
3. Start the emulators, then the web app in a second terminal:
   ```bash
   firebase emulators:start --project demo-shortlyst
   cd frontend && npm run dev:emulators
   ```
4. Open http://localhost:5173, sign up, and save any text of 20+ characters as the API key.

## Configuration

Firebase projects are chosen by alias (`.firebaserc`): `dev` for testing, `prod` for real
candidate data.

| File | Used for | In git |
|---|---|---|
| `frontend/.env.development` | Web app against dev (`npm run dev`, `npm run build:dev`) | Yes |
| `frontend/.env.production` | Web app against prod (`npm run build`); copy from `.env.production.example` | No |
| `frontend/.env.emulators` | Web app against the local emulators | Yes |
| `functions/.env.dev`, `functions/.env.prod` | Functions region per project; Gemini models can be set here too | Yes |
| `functions/.env.local`, `functions/.secret.local` | Local emulators only | No |

- `VITE_FUNCTIONS_REGION` in the web app must equal `FUNCTIONS_REGION` in the functions' file:
  `asia-south1` for dev, `europe-west2` for prod.
- Each project needs the secret `GEMINI_KEY_ENCRYPTION_KEY` (a base64 32-byte key) in Secret
  Manager; without it, saving a Gemini key fails:
  ```bash
  firebase functions:secrets:set GEMINI_KEY_ENCRYPTION_KEY --project <dev|prod>
  ```
- Limits, timeouts and default models are in `functions/src/config.js`.
- Never put secrets in `VITE_*` variables: they end up in the browser.

## Deployment in brief

Deploy in this order, always naming the project. The example is for dev; for production use
`--project prod` and `npm run build`.

```bash
firebase deploy --only firestore,storage --project dev     # rules and indexes (indexes take minutes to build)
firebase deploy --only functions --project dev
cd frontend && npm run build:dev && cd ..
firebase deploy --only hosting --project dev
firebase functions:list --project dev                      # expect 13 functions
```

- When the CLI offers to delete functions that are no longer in the code, accept.
- To undo a release, redeploy the previous version; hosting can also be rolled back in the
  Firebase console.
- Monitoring, alerts and backups are set up once per project with `ops/setup-operations.sh`.

### Web app on Render (instead of Firebase Hosting)

The backend always stays on Firebase (first two commands above). The web app can be served by
Render as a static site from `render.yaml`: in Render choose **New → Blueprint**, pick this
repository, and enter the `VITE_*` values from the Firebase web config when asked. Then add the
Render address (for example `shortlyst.onrender.com`) to **Firebase console → Authentication →
Settings → Authorized domains**, and to the API key's website restrictions if the key is restricted.

## Privacy

Resumes, job descriptions and transcripts are sent to Google Gemini with the recruiter's own key;
a key from a billing-enabled Google Cloud project should be used for real candidate data.
Interview plans, transcripts and reports are deleted 3 months after the hiring decision; deleting
a candidate, job or account removes all related data and files.
