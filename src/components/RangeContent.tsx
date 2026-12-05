import type { DayPricesState } from '../state/useDayPrices'
import type { RangeState } from '../state/useRangeData'
import { useI18n } from '../i18n'
import { formatMonthList } from '../i18n/format'
import { ChartCard } from './ChartCard'
import { DailyChart } from './DailyChart'
import { DayChart } from './DayChart'
import { HourlyChart } from './HourlyChart'
import { Sidebar } from './Sidebar'
import { EmptyView, ErrorView, LoadingView } from './StateViews'
import { savedNote } from './storageText'

/** The Day and Week pages: the range's sidebar and its charts. */
export function RangeContent(props: { kind: 'day' | 'week'; state: RangeState; dayPrices: DayPricesState; currentMonth: string; onRetry: () => void }) {
  const { t, lang } = useI18n()
  const { state } = props
  if (state.status === 'error') return <ErrorView error={state.error} onRetry={props.onRetry} />
  if (state.status !== 'ready') return <LoadingView />
  const s = state.summary
  if (s.verdict.kind === 'empty') return <EmptyView messageKey={props.kind === 'day' ? 'state.emptyDay' : 'state.emptyWeek'} />

  const note = savedNote(s.data.source, t, lang)
  const areaPriceLabel =
    s.contractMonths.length > 0
      ? t(s.contractMonths.includes(props.currentMonth) ? 'metrics.contractPriceSoFar' : 'metrics.contractPrice', {
          months: formatMonthList(s.contractMonths, lang),
        })
      : undefined
  const sidebar = (
    <Sidebar
      summary={s}
      range
      corrections={s.data.profileCorrections}
      savedNotes={note ? [note] : []}
      areaPriceLabel={areaPriceLabel}
    />
  )

  if (props.kind === 'day') {
    return (
      <div className="layout">
        {sidebar}
        <div className="layout-main">
          <ChartCard
            title={t('chart.day.title')}
            explain={t('chart.day.explain')}
            footnote={props.dayPrices.status === 'error' ? t('chart.day.priceFallback') : undefined}>
            <DayChart day={s.data} prices15={props.dayPrices.status === 'ready' ? props.dayPrices.prices : null} />
          </ChartCard>
        </div>
      </div>
    )
  }

  return (
    <div className="layout">
      {sidebar}
      <div className="layout-main">
        <ChartCard
          title={t('chart.daily.title')}
          explain={t('chart.daily.explain')}
          note={s.verdict.kind === 'unavailable' ? t('chart.daily.needsArea') : undefined}>
          <DailyChart days={s.aggregation.days} />
        </ChartCard>
        <ChartCard title={t('chart.hourly.title')} explain={t('chart.hourly.explain')}>
          <HourlyChart hourly={s.hourly} />
        </ChartCard>
      </div>
    </div>
  )
}
