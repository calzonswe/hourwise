import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/base.css'
import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { detectLanguage, LanguageProvider, readStoredLanguage } from './i18n'

const initial = detectLanguage(readStoredLanguage(), navigator.languages ?? [navigator.language])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <LanguageProvider initial={initial}>
        <App />
      </LanguageProvider>
    </ErrorBoundary>
  </StrictMode>
)
