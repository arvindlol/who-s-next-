import { Component } from 'react'

const RELOAD_FLAG = 'shortlyst:reloaded-after-chunk-error'

/** True for the error a browser raises when a page file of an older release no longer exists. */
function isChunkLoadError(error) {
  const text = `${error?.name || ''} ${error?.message || ''}`
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(text)
}

function readFlag() {
  try {
    return window.sessionStorage.getItem(RELOAD_FLAG) === '1'
  } catch {
    return false
  }
}

function writeFlag(value) {
  try {
    if (value) window.sessionStorage.setItem(RELOAD_FLAG, '1')
    else window.sessionStorage.removeItem(RELOAD_FLAG)
  } catch {
    // Storage unavailable: at worst the reload screen is shown instead of an automatic reload.
  }
}

/**
 * Catches errors while a page renders, so one broken page shows a recovery screen instead of a
 * blank window.
 *
 * After a new release, an open tab may ask for page files that no longer exist. That case reloads
 * the page once automatically (a session flag prevents a reload loop); anything else shows the
 * screen with "Reload" and "Go to Overview". Remount it with a `key` (for example the path) to
 * clear the error when the user navigates.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    if (isChunkLoadError(error) && !readFlag()) {
      writeFlag(true)
      window.location.reload()
      return
    }
    console.error('Page error:', error?.message || error, info?.componentStack?.split('\n').slice(0, 4).join('\n'))
  }

  componentDidMount() {
    // A page that rendered fine means the last automatic reload (if any) worked.
    writeFlag(false)
  }

  render() {
    if (!this.state.error) return this.props.children
    const outdated = isChunkLoadError(this.state.error)
    return (
      <main className="page" role="alert" style={{ maxWidth: 560, margin: '12vh auto' }}>
        <div className="glass glass--lg" style={{ padding: 28 }}>
          <h1 style={{ fontSize: 24, margin: '0 0 8px' }}>{outdated ? 'A new version is available' : 'Something went wrong on this page'}</h1>
          <p style={{ margin: '0 0 20px' }}>
            {outdated
              ? 'Shortlyst was updated while this tab was open. Reload to continue.'
              : 'Your data is safe. Reload the page to try again; if it keeps happening, go back to the overview.'}
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>Reload</button>
            <a className="btn" href="/">Go to Overview</a>
          </div>
        </div>
      </main>
    )
  }
}
