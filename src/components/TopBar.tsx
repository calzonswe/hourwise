import { useEffect, useId, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { shiftDay, shiftWeek } from '../calc/calendar'
import { formatDayLong } from '../i18n/format'
import type { ApiHome } from '../api/types'
import { shiftMonth, yearOfMonth, type ViewState } from '../state/viewState'
import { HomePicker } from './HomePicker'
import { Icon } from './Icon'
import { LanguageSwitch } from './LanguageSwitch'
import { MonthNav } from './MonthNav'
import { YearNav } from './YearNav'
import { PeriodMenu } from './PeriodMenu'
import { StepNav } from './StepNav'
import { weekHeader } from './periodLabels'
import './TopBar.css'

export function TopBar(props: {
  homes: ApiHome[]
  homeId: string | null
  view: ViewState
  maxMonth: string
  maxYear: string
  maxDay: string
  maxWeek: string
  yearEmpty: boolean
  onViewChange: (v: ViewState) => void
  onOpenAbout: () => void
  onOpenSettings: () => void
  inert?: boolean
}) {
  const { t, lang } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const { view, onViewChange } = props
  const controlsId = useId()
  const headerRef = useRef<HTMLElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setMenuOpen(false)
      moreRef.current?.focus()
    }
    const onDown = (e: MouseEvent) => {
      if (!headerRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [menuOpen])
  const lastMonth =
    view.period.kind === 'month'
      ? view.period.month
      : view.period.kind === 'year'
        ? (yearOfMonth(props.maxMonth) === view.period.year ? props.maxMonth : `${view.period.year}-01`)
        : shiftMonth(props.maxMonth, -1)
  const lastYear = view.period.kind === 'month' ? yearOfMonth(view.period.month) : props.maxYear

  return (
    <header className="topbar" ref={headerRef} inert={props.inert}>
      <div className="topbar-inner">
        <h1 className="topbar-title">{t('app.name')}</h1>

        <div className="topbar-center">
          {view.period.kind === 'month' ? (
            <MonthNav
              month={view.period.month}
              maxMonth={props.maxMonth}
              onChange={(month) => onViewChange({ ...view, period: { kind: 'month', month } })}
            />
          ) : view.period.kind === 'year' ? (
            <YearNav
              year={view.period.year}
              maxYear={props.maxYear}
              prevDisabled={props.yearEmpty}
              onChange={(year) => onViewChange({ ...view, period: { kind: 'year', year } })}
            />
          ) : view.period.kind === 'day' ? (
            <StepNav
              label={formatDayLong(view.period.day, lang)}
              prevLabel={t('nav.previousDay')}
              nextLabel={t('nav.nextDay')}
              atMax={view.period.day >= props.maxDay}
              onPrev={() => view.period.kind === 'day' && onViewChange({ ...view, period: { kind: 'day', day: shiftDay(view.period.day, -1) } })}
              onNext={() => view.period.kind === 'day' && onViewChange({ ...view, period: { kind: 'day', day: shiftDay(view.period.day, 1) } })}
            />
          ) : view.period.kind === 'week' ? (
            <StepNav
              label={weekHeader(view.period.week, props.maxDay, t, lang)}
              prevLabel={t('nav.previousWeek')}
              nextLabel={t('nav.nextWeek')}
              atMax={view.period.week >= props.maxWeek}
              onPrev={() => view.period.kind === 'week' && onViewChange({ ...view, period: { kind: 'week', week: shiftWeek(view.period.week, -1) } })}
              onNext={() => view.period.kind === 'week' && onViewChange({ ...view, period: { kind: 'week', week: shiftWeek(view.period.week, 1) } })}
            />
          ) : (
            <span className="month-nav-label">{t('period.last32')}</span>
          )}
        </div>

        <button
          type="button"
          ref={moreRef}
          className="icon-button topbar-more"
          aria-controls={controlsId}
          aria-label={t('nav.more')}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}>
          <Icon name="more" />
        </button>

        <div id={controlsId} className={`topbar-controls${menuOpen ? ' is-open' : ''}`}>
          {props.homeId && (
            <HomePicker homes={props.homes} value={props.homeId} onChange={(home) => {
                setMenuOpen(false)
                onViewChange({ ...view, home })
              }} />
          )}
          <PeriodMenu period={view.period} lastDay={props.maxDay} lastWeek={props.maxWeek} lastMonth={lastMonth} lastYear={lastYear} onChange={(period) => {
              setMenuOpen(false)
              onViewChange({ ...view, period })
            }} />
          <LanguageSwitch />
          <button type="button" className="button" onClick={() => {
              setMenuOpen(false)
              props.onOpenSettings()
            }}>
            {t('settings.open')}
          </button>
          <button type="button" className="button" onClick={() => {
              setMenuOpen(false)
              props.onOpenAbout()
            }}>
            {t('about.open')}
          </button>
        </div>
      </div>
    </header>
  )
}
