import { useEffect } from 'react'
import { Icon } from './Icon'

/** "‹ label ›" with arrow keys; "›" is disabled at the newest step. */
export function StepNav(props: {
  label: string
  prevLabel: string
  nextLabel: string
  atMax: boolean
  onPrev: () => void
  onNext: () => void
}) {
  const { atMax, onPrev, onNext } = props

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const modalOpen = [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !el.closest('[inert]'))
      if (modalOpen) return
      const target = e.target as HTMLElement | null
      if (target?.closest?.('input, select, textarea, dialog, [role="dialog"], [contenteditable="true"]')) return
      if (e.key === 'ArrowLeft') onPrev()
      if (e.key === 'ArrowRight' && !atMax) onNext()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [atMax, onPrev, onNext])

  return (
    <div className="month-nav">
      <button type="button" className="icon-button" aria-label={props.prevLabel} onClick={onPrev}>
        <Icon name="chevron-left" />
      </button>
      <span className="month-nav-label" aria-live="polite">
        {props.label}
      </span>
      <button type="button" className="icon-button" aria-label={props.nextLabel} disabled={atMax} onClick={onNext}>
        <Icon name="chevron-right" />
      </button>
    </div>
  )
}
