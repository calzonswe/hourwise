import { useCallback, useEffect, useMemo, useState } from 'react'
import { getHomes, getStatus, toApiError } from './api/client'
import type { ApiError, ApiHome, ApiStatus } from './api/types'
import { currentWeek, yesterdayKey } from './calc/calendar'
import { summarize } from './calc/summary'
import { summarizeYear, type YearSummary } from './calc/year'
import { AboutPanel } from './components/AboutPanel'
import { ChartCard } from './components/ChartCard'
import { DailyChart } from './components/DailyChart'
import { HourlyChart } from './components/HourlyChart'
import { Icon } from './components/Icon'
import { MonthlyChart } from './components/MonthlyChart'
import { SettingsPanel } from './components/SettingsPanel'
import { SetupScreen } from './components/SetupScreen'
import { RangeContent } from './components/RangeContent'
import { Sidebar } from './components/Sidebar'
import { EmptyView, ErrorView, LoadingView } from './components/StateViews'
import { TopBar } from './components/TopBar'
import { savedNote } from './components/storageText'
import { weekHeader } from './components/periodLabels'
import { verdictText } from './components/verdictText'
import { useI18n, type Lang } from './i18n'
import { formatDayLabel, formatDayLong, formatMonth, formatMonthList, formatMonthRuns, formatSoFar } from './i18n/format'
import { useDayPrices } from './state/useDayPrices'
import { usePeriodData } from './state/usePeriodData'
import { useRangeData } from './state/useRangeData'
import { useYearData } from './state/useYearData'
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
  const rangeKind = view.period.kind === 'day' || view.period.kind === 'week' ? view.period.kind : null
  const range = useRangeData(homeId, view.period, now)
  const dayPrices = useDayPrices(homeId, view.period.kind === 'day' ? view.period.day : null)
  const periodData = period.status === 'ready' ? period.data : null
  // Depend on the data object, not the hook result, so the maths runs once per period.
  const summary = useMemo(() => (periodData ? summarize(periodData) : null), [periodData])
  const yearSel = view.period.kind === 'year' ? view.period.year : null
  const yearData = useYearData(homeId, yearSel, now)
  const yearMonths = yearData.months
  // Depend on the months list, not the hook result, so the maths runs once per change.
  const ys = useMemo(() => (yearSel ? summarizeYear(yearMonths) : null), [yearSel, yearMonths])
  const yearBusy = yearMonths.some((m) => m.status === 'loading')
  const yearAllReady = yearMonths.length > 0 && yearMonths.every((m) => m.status === 'ready')
  const yearEmpty = !!ys && yearAllReady && ys.verdict.kind === 'empty'
  const yearFailedText = ys ? failedMonthsText(ys, yearBusy, t, lang) : null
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
        : view.period.kind === 'day'
          ? formatDayLong(view.period.day, lang)
          : view.period.kind === 'week'
            ? weekHeader(view.period.week, yesterdayKey(now()), t, lang)
            : t('period.last32')
  let announcement = ''
  if (ys && yearSel) {
    // Once per load, not per month; then a "done" line: verdict, empty or failed.
    const text = verdictText(ys.verdict, t, lang, yearSel, ys.firstProfileMonth)
    if (yearBusy) announcement = t('year.loading', { year: yearSel })
    else if (text) announcement = `${periodLabel}: ${text.heading}`
    else if (yearEmpty) announcement = `${periodLabel}: ${t('state.empty')}`
    else if (yearFailedText) announcement = `${periodLabel}: ${yearFailedText}`
  } else {
    const v = rangeKind ? (range.status === 'ready' ? range.summary.verdict : null) : summary?.verdict ?? null
    const verdict = v ? verdictText(v, t, lang, undefined, null, !!rangeKind) : null
    announcement = verdict ? `${periodLabel}: ${verdict.heading}` : ''
  }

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
  if (rangeKind && range.status === 'error' && range.error.code === 'token_rejected') return <SetupScreen reason="rejected" />
  if (yearSel && yearData.tokenRejected) return <SetupScreen reason="rejected" />

  let content
  if (status.state === 'error') content = <ErrorView error={status.error} onRetry={retryAll} />
  else if (homes.state === 'error') content = <ErrorView error={homes.error} onRetry={retryAll} />
  else if (status.state === 'loading' || homes.state === 'loading') content = <LoadingView />
  else if (homeList.length === 0) content = <EmptyView messageKey="state.noHomes" />
  else if (ys && yearSel)
    content = (
      <YearContent
        year={yearSel}
        ys={ys}
        busy={yearBusy}
        empty={yearEmpty}
        failedText={yearFailedText}
        now={now()}
        lang={lang}
        t={t}
        onRetry={yearData.retry}
        onOpenMonth={(month) => setView({ ...view, period: { kind: 'month', month } })}
      />
    )
  else if (rangeKind)
    content = <RangeContent kind={rangeKind} state={range} dayPrices={dayPrices} currentMonth={stockholmMonth(now())} onRetry={range.retry} />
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
        maxDay={yesterdayKey(now())}
        maxWeek={currentWeek(now())}
        yearEmpty={yearEmpty}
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

type T = ReturnType<typeof useI18n>['t']

/** The year page: sidebar for the year, the month-by-month chart and the hour-of-day chart. */
function YearContent(props: {
  year: string
  ys: YearSummary
  /** a month request is running */
  busy: boolean
  /** every month loaded and none had usage */
  empty: boolean
  /** "March couldn't be loaded", or null */
  failedText: string | null
  now: Date
  lang: Lang
  t: T
  onRetry: () => void
  onOpenMonth: (month: string) => void
}) {
  const { year, ys, busy, now, lang, t } = props
  if (props.empty) return <EmptyView messageKey="state.empty" />

  const failed = props.failedText ? { text: props.failedText, onRetry: props.onRetry } : undefined
  const n = ys.comparableMonths.length
  const m = ys.rows.length
  const coverage = n > 0 && n < m ? t('year.coverage', { n, m }) : undefined
  const areaPriceLabel = ys.areaMonths
    ? t('metrics.areaPriceRange', { range: formatMonthRuns(ys.areaMonths, lang) })
    : undefined
  const savedNotes = [
    ...new Set(ys.sources.map((s) => savedNote(s, t, lang)).filter((x): x is string => x !== null)),
  ]
  const caption =
    stockholmYear(now) === year
      ? t('period.yearSoFar', {
          year,
          range: `${formatDayLabel(new Date(`${year}-01-01T12:00:00Z`), lang)} – ${formatDayLabel(now, lang)}`,
        })
      : undefined
  const hasData = ys.verdict.kind !== 'empty'

  return (
    <div className="layout">
      {hasData ? (
        <Sidebar
          summary={{ verdict: ys.verdict, daysCovered: 0, expectedDays: 0 }}
          year={year}
          firstProfileMonth={ys.firstProfileMonth}
          caption={caption}
          coverage={coverage}
          areaPriceLabel={areaPriceLabel}
          failed={failed}
          corrections={ys.corrections}
          savedNotes={savedNotes}
        />
      ) : failed && !busy ? (
        <section className="layout-sidebar">
          {caption && <p className="period-caption">{caption}</p>}
          <div className="card state-card" role="alert">
            <p>{failed.text}</p>
            <button type="button" className="button" onClick={failed.onRetry}>
              <Icon name="refresh" size={18} />
              {t('error.retry')}
            </button>
          </div>
        </section>
      ) : (
        <div className="skeleton skeleton-sidebar" aria-busy="true" />
      )}
      <div className="layout-main">
        <ChartCard title={t('chart.monthly.title')} explain={t('chart.monthly.explain')}>
          <MonthlyChart rows={ys.rows} onOpenMonth={props.onOpenMonth} />
        </ChartCard>
        {/* No usage yet means no hour-of-day shares (they would be NaN). */}
        {hasData ? (
          <ChartCard title={t('chart.hourly.title')} explain={t('chart.hourly.explain')}>
            <HourlyChart hourly={ys.hourly} />
          </ChartCard>
        ) : (
          busy && <div className="skeleton skeleton-chart" />
        )}
      </div>
    </div>
  )
}

/**
 * "March couldn't be loaded" for the months that failed. Months still waiting
 * in the queue are not failures while others are loading; once nothing is
 * running (e.g. after a rate limit) they are.
 */
function failedMonthsText(ys: YearSummary, busy: boolean, t: T, lang: Lang): string | null {
  const months = ys.rows
    .filter((r) => r.status === 'failed' || (!busy && r.status === 'not-started'))
    .map((r) => r.month)
  return months.length > 0 ? capitalize(t('year.failed', { months: formatMonthList(months, lang) })) : null
}

const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1)
