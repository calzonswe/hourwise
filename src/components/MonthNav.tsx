import { useEffect } from 'react'
import { useI18n } from '../i18n'
import { formatMonth } from '../i18n/format'
import { shiftMonth } from '../state/viewState'
import { Icon } from './Icon'

export function MonthNav(props: { month: string; maxMonth: string; onChange: (m: string) => void }) {
  const { month, maxMonth, onChange } = props
  const { t, lang } = useI18n()
  const atMax = month >= maxMonth

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const modalOpen = [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.closest('[inert]'))
      if (modalOpen) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, select, textarea, dialog, [role="dialog"], [contenteditable="true"]')) return
      if (e.key === 'ArrowLeft') onChange(shiftMonth(month, -1))
      if (e.key === 'ArrowRight' && !atMax) onChange(shiftMonth(month, 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [month, atMax, onChange])

  return (
    <div className="month-nav">
      <button type="button" className="icon-button" aria-label={t('nav.previousMonth')} onClick={() => onChange(shiftMonth(month, -1))}>
        <Icon name="chevron-left" />
      </button>
      <span className="month-nav-label" aria-live="polite">
        {formatMonth(month, lang)}
      </span>
      <button type="button" className="icon-button" aria-label={t('nav.nextMonth')} disabled={atMax} onClick={() => onChange(shiftMonth(month, 1))}>
        <Icon name="chevron-right" />
      </button>
    </div>
  )
}
