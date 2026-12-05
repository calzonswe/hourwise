import { useEffect } from 'react'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

const shiftYear = (y: string, d: number) => String(Number(y) + d)

export function YearNav(props: { year: string; maxYear: string; prevDisabled: boolean; onChange: (y: string) => void }) {
  const { year, maxYear, prevDisabled, onChange } = props
  const { t } = useI18n()
  const atMax = year >= maxYear

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const modalOpen = [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.closest('[inert]'))
      if (modalOpen) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, select, textarea, dialog, [role="dialog"], [contenteditable="true"]')) return
      if (e.key === 'ArrowLeft' && !prevDisabled) onChange(shiftYear(year, -1))
      if (e.key === 'ArrowRight' && !atMax) onChange(shiftYear(year, 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [year, atMax, prevDisabled, onChange])

  return (
    <div className="month-nav">
      <button type="button" className="icon-button" aria-label={t('nav.previousYear')} disabled={prevDisabled} onClick={() => onChange(shiftYear(year, -1))}>
        <Icon name="chevron-left" />
      </button>
      <span className="month-nav-label" aria-live="polite">
        {year}
      </span>
      <button type="button" className="icon-button" aria-label={t('nav.nextYear')} disabled={atMax} onClick={() => onChange(shiftYear(year, 1))}>
        <Icon name="chevron-right" />
      </button>
    </div>
  )
}
