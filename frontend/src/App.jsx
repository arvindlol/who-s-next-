import { createElement, lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { AuthProvider } from './auth.jsx'
import { useAuth } from './authContext.js'
import ErrorBoundary from './components/ErrorBoundary.jsx'

// Each page is loaded on first visit, so its code (and page-specific CSS) is only fetched when needed.
const Auth = lazy(() => import('./pages/Auth.jsx'))
const Landing = lazy(() => import('./pages/Landing.jsx'))
const Home = lazy(() => import('./pages/Home.jsx'))
const JobsPage = lazy(() => import('./pages/JobsPage.jsx'))
const Candidates = lazy(() => import('./pages/Candidates.jsx'))
const ScreeningPage = lazy(() => import('./pages/ScreeningPage.jsx'))
const ScreeningReportPage = lazy(() => import('./pages/ScreeningReportPage.jsx'))
const InterviewsPage = lazy(() => import('./pages/InterviewsPage.jsx'))
const InterviewPlanPage = lazy(() => import('./pages/InterviewPlanPage.jsx'))
const InterviewPlanReviewPage = lazy(() => import('./pages/InterviewPlanReviewPage.jsx'))
const InterviewTranscriptPage = lazy(() => import('./pages/InterviewTranscriptPage.jsx'))
const InterviewReportPage = lazy(() => import('./pages/InterviewReportPage.jsx'))
const ReportsPage = lazy(() => import('./pages/ReportsPage.jsx'))
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx'))

function AppLoading() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div className="pill pill--live"><span className="dot" /><span>Loading Shortlyst…</span></div>
    </div>
  )
}

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth()
  if (loading) return <AppLoading />
  return user ? children : <Navigate to="/login" replace />
}

function PublicRoute({ children }) {
  const { user, loading } = useAuth()
  if (loading) return <AppLoading />
  return user ? <Navigate to="/" replace /> : children
}

/** "/" is the public homepage for visitors and the Overview for signed-in users. */
function HomeRoute() {
  const { user, loading } = useAuth()
  if (loading) return <AppLoading />
  return user ? <Home /> : <Landing />
}

/** Old report links (/interviews/:id/reports/:candidateId) now live at /interviews/:id/report. */
function LegacyReportRedirect() {
  const { interviewId } = useParams()
  return <Navigate to={`/interviews/${interviewId}/report`} replace />
}

const protectedRoutes = [
  ['/jobs', JobsPage],
  ['/candidates', Candidates],
  ['/screening', ScreeningPage],
  ['/screening/:screeningId/report/:candidateId', ScreeningReportPage],
  ['/interviews', InterviewsPage],
  ['/interviews/:interviewId/plan', InterviewPlanPage],
  ['/interviews/:interviewId/review', InterviewPlanReviewPage],
  ['/interviews/:interviewId/transcript', InterviewTranscriptPage],
  ['/interviews/:interviewId/report', InterviewReportPage],
  ['/reports', ReportsPage],
  ['/profile', ProfilePage],
]

/** Routes of the app. Signed-out visitors only reach the homepage, /login and /signup. */
export default function App() {
  const { pathname } = useLocation()
  return (
    <AuthProvider>
      {/* Keyed by path: moving to another page clears an error shown on the previous one. */}
      <ErrorBoundary key={pathname}>
        <Suspense fallback={<AppLoading />}>
          <Routes>
            <Route path="/login" element={<PublicRoute><Auth mode="login" /></PublicRoute>} />
            <Route path="/signup" element={<PublicRoute><Auth mode="signup" /></PublicRoute>} />
            <Route path="/" element={<HomeRoute />} />
            {protectedRoutes.map(([path, Page]) => (
              <Route key={path} path={path} element={<ProtectedRoute>{createElement(Page)}</ProtectedRoute>} />
            ))}
            <Route path="/interviews/:interviewId/reports/:candidateId" element={<ProtectedRoute><LegacyReportRedirect /></ProtectedRoute>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </AuthProvider>
  )
}
