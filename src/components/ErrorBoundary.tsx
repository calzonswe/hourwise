import { Component, type ReactNode } from 'react'
import { detectLanguage, readStoredLanguage, translate } from '../i18n'
import './StateViews.css'

/** Last line of defence: a reload panel instead of a blank white page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('Off-peak crashed:', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    const lang = detectLanguage(readStoredLanguage(), navigator.languages ?? [])
    return (
      <div className="state-view" role="alert">
        <div className="card state-card">
          <p>{translate(lang, 'error.crash')}</p>
          <button type="button" className="button" onClick={() => window.location.reload()}>
            {translate(lang, 'error.reload')}
          </button>
        </div>
      </div>
    )
  }
}
