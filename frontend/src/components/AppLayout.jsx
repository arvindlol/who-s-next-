/**
 * Frame of every signed-in page: sidebar navigation, top bar, email-verification banner, content
 * and footer.
 */
import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import Brand from './Brand.jsx'
import NavIcon from './NavIcon.jsx'
import VerifyEmailBanner from './VerifyEmailBanner.jsx'
import { useAuth } from '../authContext.js'
import { getInitials } from '../utils/format.js'

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: 'overview', end: true },
  { to: '/jobs', label: 'Jobs', icon: 'jobs' },
  { to: '/candidates', label: 'Candidates', icon: 'candidates' },
  { to: '/screening', label: 'Screening', icon: 'screening' },
  { to: '/interviews', label: 'Interviews', icon: 'interviews' },
  { to: '/reports', label: 'Reports', icon: 'reports' },
]

/** Name of the section the current path belongs to, for the breadcrumb. */
function sectionTitle(pathname) {
  if (pathname === '/profile') return 'Profile'
  const item = NAV_ITEMS.find(nav => nav.to !== '/' && pathname.startsWith(nav.to))
  return item ? item.label : 'Overview'
}

/** Shared page frame: sidebar, top bar, main content and footer. */
export default function AppLayout({
  children,
  mainClassName = 'page',
  footer = 'Shortlyst assists interviewers. Hiring decisions stay with you.',
  actions = null,
}) {
  const { user, signOut } = useAuth()
  const { pathname } = useLocation()
  const [navOpen, setNavOpen] = useState(false)

  useEffect(() => { setNavOpen(false) }, [pathname])

  const handleSignOut = () => {
    signOut().catch(error => console.error('Sign out failed:', error?.code || error))
  }

  const name = user?.name || user?.email || 'You'

  return (
    <div className={`shell${navOpen ? ' nav-open' : ''}`}>
      <aside className="sidebar">
        <Link to="/" className="sidebar__brand" aria-label="Shortlyst overview">
          <Brand subtitle={user?.name ? `${user.name.split(' ')[0]}’s workspace` : 'Your workspace'} />
        </Link>
        <div className="sidebar__group">Hiring</div>
        <nav aria-label="Main">
          {NAV_ITEMS.map(item => (
            <NavLink key={item.to} to={item.to} end={item.end}><NavIcon name={item.icon} />{item.label}</NavLink>
          ))}
        </nav>
        <div className="sidebar__group">Account</div>
        <nav aria-label="Account">
          <NavLink to="/profile"><NavIcon name="profile" />Profile</NavLink>
        </nav>
        <NavLink to="/profile" className="sidebar__user" title={user?.email}>
          <span className="avatar" aria-hidden="true">{getInitials(name)}</span>
          <span><b>{name}</b><small>{user?.emailVerified === false ? 'Email not verified' : user?.email}</small></span>
        </NavLink>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <button type="button" className="btn btn--ghost topbar__menu" aria-label="Open menu" aria-expanded={navOpen} onClick={() => setNavOpen(open => !open)}>
            <NavIcon name="menu" />
          </button>
          <div className="topbar__crumb"><span>Hiring</span><span aria-hidden="true">/</span><b>{sectionTitle(pathname)}</b></div>
          <span className="spacer" />
          {actions}
          <button type="button" className="btn btn--ghost" onClick={handleSignOut}><NavIcon name="logout" />Log out</button>
        </header>

        <main className={mainClassName}>
          <VerifyEmailBanner />
          {children}
        </main>

        {footer && <footer className="footer">{footer}</footer>}
      </div>
    </div>
  )
}
