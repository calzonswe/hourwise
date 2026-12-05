import { useI18n } from '../i18n'
import './StateViews.css'

export function SetupScreen({ reason }: { reason: 'missing' | 'rejected' }) {
  const { t } = useI18n()
  return (
    <main className="state-view">
      <div className="card state-card setup">
        <h1 className="setup-app">{t('app.name')}</h1>
        <h2>{t('setup.title')}</h2>
        <p>{t(reason === 'missing' ? 'setup.missing' : 'setup.rejected')}</p>
        <ol>
          <li>{t('setup.step1')}</li>
          <li>{t('setup.step2')}</li>
          <li>{t('setup.step3')} <code>docker compose up -d</code></li>
          <li>{t('setup.step4')}</li>
        </ol>
        <p className="state-note">{t('setup.note')}</p>
      </div>
    </main>
  )
}
