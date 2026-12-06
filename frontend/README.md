# Shortlyst — web app

React 18 + Vite 8 front end. See the [project README](../README.md) for what the app does and the technology it uses.

```bash
npm ci
npm run dev              # against the dev project (.env.development)
npm run dev:emulators    # against local emulators (.env.emulators)
npm test                 # unit tests for utils (Node's built-in test runner)
npm run lint
npm run build            # production build (needs .env.production)
npm run build:dev        # build against the dev project
```

## Structure

```
src/
  App.jsx                routes (pages are lazy-loaded), wrapped in an error boundary; "/" shows
                         the public homepage (Landing) when signed out and the Overview when signed in
  auth.jsx               AuthProvider: sign in/up, reset password, email verification, profile sync
  authContext.js         useAuth() hook
  authErrors.js          password rule and Firebase Auth error messages
  firebase.js            Firebase init from env files, optional emulators and App Check
  components/            AppLayout (sidebar + top bar), VerifyEmailBanner, ErrorBoundary, DialogCard
                         (accessible dialog box), PasswordInput, ScreeningReportView, Brand, NavIcon
  constants/statuses.js  candidate stages and interview statuses (mirrors the backend)
  services/              Firestore/Storage access and callable wrappers (api.js)
  emailVerification.js   re-reads the verified state and refreshes the ID token after verification
  utils/                 pure helpers: candidate model, CSV, email, transcript, formatting,
                         generation locks, interview plan export (Word / print)
  hooks/                 useToasts, useDialogFocus, useGenerationState, useElapsedSeconds
  pages/                 one file per route; pages/candidates/ holds the Candidates page parts
  styles.css             design tokens (navy & yellow, light) and shared components
public/favicon.svg       site icon
```

Conventions:

- **Design:** colours, radii and shadows are CSS variables at the top of `styles.css`. Navy
  (`--navy`) is the primary colour; yellow (`--yellow`) is only a fill or highlight, never text on
  white. Page-specific styles sit next to their page (`pages/*.css`).

- **Dialogs** use `DialogCard` (or `Modal` in `pages/candidates/parts.jsx`, which wraps it), so focus
  moves into the dialog, stays inside it while tabbing, and returns to the opener on close.
- **Errors** shown to the user stay until dismissed; only success messages hide themselves.
- **No third-party requests on page load:** the Manrope font is bundled (`@fontsource-variable/manrope`).
  Anything new that loads from another domain must also be added to the Content-Security-Policy in
  `../firebase.json`.
- **Libraries** are split into `vendor-react`, `vendor-firestore` and `vendor-firebase` chunks
  (`vite.config.js`), which stay cached between releases.
