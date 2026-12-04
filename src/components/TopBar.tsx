import { useState } from 'react'
import { useI18n } from '../i18n'
import type { ApiHome } from '../api/types'
import { shiftMonth, type ViewState } from '../state/viewState'
import { HomePicker } from './HomePicker'
import { Icon } from './Icon'
import { LanguageSwitch } from './LanguageSwitch'
import { MonthNav } from './MonthNav'
import { PeriodMenu } from './PeriodMenu'
import './TopBar.css'

export function TopBar(props: {
  homes: ApiHome[]
  homeId: string | null
  view: ViewState
  maxMonth: string
  onViewChange: (v: ViewState) => void
  onOpenAbout: () => void
}) {
  const { t } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const { view, onViewChange } = props
  const lastMonth = view.period.kind === 'month' ? view.period.month : shiftMonth(props.maxMonth, -1)

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <h1 className="topbar-title">{t('app.name')}</h1>

        <div className="topbar-center">
          {view.period.kind === 'month' ? (
            <MonthNav
              month={view.period.month}
              maxMonth={props.maxMonth}
              onChange={(month) => onViewChange({ ...view, period: { kind: 'month', month } })}
            />
          ) : (
            <span className="month-nav-label">{t('period.last32')}</span>
          )}
        </div>

        <button
          type="button"
          className="icon-button topbar-more"
          aria-label={t('nav.more')}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}>
          <Icon name="more" />
        </button>

        <div className={`topbar-controls${menuOpen ? ' is-open' : ''}`}>
          {props.homeId && (
            <HomePicker homes={props.homes} value={props.homeId} onChange={(home) => onViewChange({ ...view, home })} />
          )}
          <PeriodMenu period={view.period} lastMonth={lastMonth} onChange={(period) => onViewChange({ ...view, period })} />
          <LanguageSwitch />
          <button type="button" className="button" onClick={props.onOpenAbout}>
            {t('about.open')}
          </button>
        </div>
      </div>
    </header>
  )
}
