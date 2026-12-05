import { useCallback, useEffect, useMemo, useState } from 'react'
import { getHomes, getStatus, toApiError } from './api/client'
import type { ApiError, ApiHome, ApiStatus } from './api/types'
import { summarize } from './calc/summary'
import { AboutPanel } from './components/AboutPanel'
import { ChartCard } from './components/ChartCard'
import { DailyChart } from './components/DailyChart'
import { HourlyChart } from './components/HourlyChart'
import { SettingsPanel } from './components/SettingsPanel'
import { SetupScreen } from './components/SetupScreen'
import { Sidebar } from './components/Sidebar'
import { EmptyView, ErrorView, LoadingView } from './components/StateViews'
import { TopBar } from './components/TopBar'
import { savedNote } from './components/storageText'
import { verdictText } from './components/verdictText'
import { useI18n } from './i18n'
import { formatMonth, formatSoFar } from './i18n/format'
import { usePeriodData } from './state/usePeriodData'
import { stockholmMonth, stockholmYear, useViewState } from './state/viewState'
import './App.css'

type Loadable<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'error'; error: ApiError }

const defaultNow = () => new Date()

export default function App({ now = defaultNow }: { now?: () => Date }) {
  const { t, lang } = useI18n()
  const [view, setView] = useViewState(now)
  const [status, setStatus] = useState<Loadable<ApiStatus>>({ state: 'loading' })
  const [homes, setHomes] = useState<Loadable<ApiHome[]>>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const sheetOpen = aboutOpen || settingsOpen

  useEffect(() => {
    let cancelled = false
    setStatus({ state: 'loading' })
    getStatus().then(
      (value) => !cancelled && setStatus({ state: 'ready', value }),
      (e) => !cancelled && setStatus({ state: 'error', error: toApiError(e) })
    )
    return () => {
      cancelled = true
    }
  }, [attempt])

  const tokenOk = status.state === 'ready' && status.value.tokenConfigured && status.value.tokenValid !== false

  useEffect(() => {
    if (!tokenOk) return
    let cancelled = false
    setHomes({ state: 'loading' })
    getHomes().then(
      (value) => !cancelled && setHomes({ state: 'ready', value }),
      (e) => !cancelled && setHomes({ state: 'error', error: toApiError(e) })
    )
    return () => {
      cancelled = true
    }
  }, [tokenOk, attempt])

  const homeList = homes.state === 'ready' ? homes.value : []
  const homeId = homeList.find((h) => h.id === view.home)?.id ?? homeList[0]?.id ?? null
  const period = usePeriodData(homeId, view.period)
  const periodData = period.status === 'ready' ? period.data : null
  // Depend on the data object, not the hook result, so the maths runs once per period.
  const summary = useMemo(() => (periodData ? summarize(periodData) : null), [periodData])
  const retryPeriod = period.retry
  const retryAll = useCallback(() => {
    setAttempt((a) => a + 1)
    retryPeriod()
  }, [retryPeriod])

  // One persistent live region; the sidebar itself is not live, so a period change is announced once.
  const periodLabel =
    view.period.kind === 'month'
      ? formatMonth(view.period.month, lang)
      : view.period.kind === 'year'
        ? view.period.year
        : t('period.last32')
  const verdict = summary ? verdictText(summary.verdict, t, lang) : null
  const announcement = verdict ? `${periodLabel}: ${verdict.heading}` : ''

  const openAbout = useCallback(() => setAboutOpen(true), [])
  const closeAbout = useCallback(() => setAboutOpen(false), [])
  const openSettings = useCallback(() => setSettingsOpen(true), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])

  const version = status.state === 'ready' ? status.value.version : ''
  const maxMonth = stockholmMonth(now())

  // --- Screens that replace the whole page ---
  if (status.state === 'ready' && !status.value.tokenConfigured) return <SetupScreen reason="missing" />
  if (status.state === 'ready' && status.value.tokenValid === false) return <SetupScreen reason="rejected" />
  if (homes.state === 'error' && homes.error.code === 'token_rejected') return <SetupScreen reason="rejected" />
  if (period.status === 'error' && period.error.code === 'token_rejected') return <SetupScreen reason="rejected" />

  let content
  if (status.state === 'error') content = <ErrorView error={status.error} onRetry={retryAll} />
  else if (homes.state === 'error') content = <ErrorView error={homes.error} onRetry={retryAll} />
  else if (status.state === 'loading' || homes.state === 'loading') content = <LoadingView />
  else if (homeList.length === 0) content = <EmptyView messageKey="state.noHomes" />
  else if (period.status === 'error') content = <ErrorView error={period.error} onRetry={period.retry} />
  else if (!summary) content = <LoadingView />
  else if (summary.verdict.kind === 'empty') content = <EmptyView messageKey="state.empty" />
  else {
    const partialMonth = view.period.kind === 'month' && period.status === 'ready' && period.data.period.partial
    const note = period.status === 'ready' ? savedNote(period.data.source, t, lang) : null
    content = (
      <div className="layout">
        <Sidebar
          summary={summary}
          corrections={period.status === 'ready' ? period.data.profileCorrections : []}
          savedNotes={note ? [note] : []}
          caption={
            partialMonth && view.period.kind === 'month'
              ? t('period.soFar', {
                  month: formatMonth(view.period.month, lang),
                  range: formatSoFar(view.period.month, summary.expectedDays, lang),
                })
              : undefined
          }
        />
        <div className="layout-main">
          <ChartCard
            title={t('chart.daily.title')}
            explain={t('chart.daily.explain')}
            note={summary.verdict.kind === 'unavailable' ? t('chart.daily.needsArea') : undefined}>
            <DailyChart days={summary.aggregation.days} />
          </ChartCard>
          <ChartCard title={t('chart.hourly.title')} explain={t('chart.hourly.explain')}>
            <HourlyChart hourly={summary.hourly} />
          </ChartCard>
        </div>
      </div>
    )
  }

  return (
    <div className="app">
      {/* While a side sheet is open, the page behind it cannot take focus. */}
      <TopBar
        homes={homeList}
        homeId={homeId}
        view={view}
        maxMonth={maxMonth}
        maxYear={stockholmYear(now())}
        yearEmpty={false}
        onViewChange={setView}
        onOpenAbout={openAbout}
        onOpenSettings={openSettings}
        inert={sheetOpen}
      />
      <p className="sr-only" role="status">{announcement}</p>
      <main className="app-main" inert={sheetOpen}>
        {content}
      </main>
      <AboutPanel open={aboutOpen} version={version} onClose={closeAbout} />
      <SettingsPanel open={settingsOpen} onClose={closeSettings} />
    </div>
  )
}
