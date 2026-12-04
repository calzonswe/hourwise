import { useEffect, useRef } from 'react'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import './AboutPanel.css'

/** Side sheet that enters and leaves along the same path (from the right). */
export function AboutPanel({ open, version, onClose }: { open: boolean; version: string; onClose: () => void }) {
  const { t } = useI18n()
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <div className={`about${open ? ' is-open' : ''}`} inert={!open} aria-hidden={!open}>
      <div className="about-scrim" onClick={onClose} />
      <div className="about-sheet" role="dialog" aria-modal="true" aria-labelledby="about-title">
        <div className="about-header">
          <h2 id="about-title">{t('about.title')}</h2>
          <button ref={closeRef} type="button" className="icon-button" aria-label={t('about.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <p>{t('about.body1')}</p>
        <p>{t('about.body2')}</p>
        <p>{t('about.sources')}</p>
        <p className="about-meta">{t('about.license')}</p>
        <p className="about-meta">{t('about.version', { version })}</p>
      </div>
    </div>
  )
}
