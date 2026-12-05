import { useEffect, useRef } from 'react'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import './AboutPanel.css'

// AGPL section 13: users of the running service must be able to get the source.
const SOURCE_URL = 'https://github.com/calzonswe/hourwise'
// Hourwise started as a fork of this project; credit kept as the AGPL asks.
const ORIGIN_URL = 'https://github.com/dhogborg/off-peak'

/** Side sheet that enters and leaves along the same path (from the right). */
export function AboutPanel({ open, version, onClose }: { open: boolean; version: string; onClose: () => void }) {
  const { t } = useI18n()
  const closeRef = useRef<HTMLButtonElement>(null)

  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (opener && opener.isConnected) opener.focus()
    }
  }, [open])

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
        <p className="about-meta">
          {t('about.license')}{' '}
          <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
            {SOURCE_URL.replace('https://', '')}
          </a>
        </p>
        <p className="about-meta">
          {t('about.credit')}{' '}
          <a href={ORIGIN_URL} target="_blank" rel="noopener noreferrer">
            {ORIGIN_URL.replace('https://', '')}
          </a>
        </p>
        <p className="about-meta">{t('about.version', { version })}</p>
      </div>
    </div>
  )
}
