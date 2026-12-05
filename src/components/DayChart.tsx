import { useId, useMemo } from 'react'
import { Chart } from 'react-chartjs-2'
import './chartSetup'
import type { ApiPeriod, ApiPrice } from '../api/types'
import { useI18n } from '../i18n'
import { formatNumber } from '../i18n/format'
import { dayChartData, daySummary } from './dayChartData'
import { describedBy } from './chartData'
import { prefersReducedMotion, useChartColors } from './chartColors'

/** Hour by hour: usage bars, the typical-home line and the (15-minute) price line on a second, hidden x axis. */
export function DayChart({ day, prices15 }: { day: ApiPeriod; prices15: ApiPrice[] | null }) {
  const { t, lang } = useI18n()
  const c = useChartColors()
  const summaryId = useId()
  const chart = useMemo(() => dayChartData(day, prices15, c, t), [day, prices15, c, t])
  const summary = useMemo(() => daySummary(day, prices15, t, lang), [day, prices15, t, lang])
  return (
    <>
      <Chart
        type="bar"
        aria-label={t('chart.day.title')}
        role="img"
        aria-describedby={describedBy(summary ?? '', summaryId)}
        data={chart.data}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          animation: prefersReducedMotion() ? false : { duration: 400 },
          interaction: { mode: 'nearest', axis: 'x', intersect: false },
          plugins: {
            legend: { position: 'bottom', labels: { color: c.text, usePointStyle: true, boxWidth: 8 } },
            tooltip: {
              callbacks: {
                label: (ctx) => `${ctx.dataset.label}: ${formatNumber(Number(ctx.parsed.y), lang, 2)}`,
              },
            },
          },
          scales: {
            x: { offset: true, grid: { display: false }, ticks: { color: c.text, maxRotation: 0, autoSkipPadding: 8 } },
            ...(chart.labels15 ? { x15: { type: 'category' as const, labels: chart.labels15, display: false, offset: true } } : {}),
            kwh: { position: 'left', beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text }, title: { display: true, text: 'kWh', color: c.text } },
            price: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { color: c.text }, title: { display: true, text: 'kr/kWh', color: c.text } },
          },
        }}
      />
      {summary && (
        <p className="sr-only" id={summaryId}>
          {summary}
        </p>
      )}
    </>
  )
}
