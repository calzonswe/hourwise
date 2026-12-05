import { useId, useMemo } from 'react'
import { Chart } from 'react-chartjs-2'
import './chartSetup'
import type { Summary } from '../calc/summary'
import { useI18n } from '../i18n'
import { formatNumber } from '../i18n/format'
import { hourlyChartData, hourlySummary, describedBy } from './chartData'
import { prefersReducedMotion, useChartColors } from './chartColors'

export function HourlyChart({ hourly }: { hourly: Summary['hourly'] }) {
  const { t, lang } = useI18n()
  const c = useChartColors()
  const summaryId = useId()
  const summary = useMemo(() => hourlySummary(hourly, t), [hourly, t])
  const data = useMemo(() => hourlyChartData(hourly, c, t), [hourly, c, t])
  return (
    <>
    <Chart
      type="bar"
      aria-label={t('chart.hourly.title')}
      role="img"
      aria-describedby={describedBy(summary, summaryId)}
      data={data}
      options={{
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 400 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { color: c.text, usePointStyle: true, boxWidth: 8 } },
          tooltip: {
            callbacks: {
              label: (ctx) =>
                `${ctx.dataset.label}: ${formatNumber(Number(ctx.parsed.y), lang, ctx.dataset.yAxisID === 'share' ? 1 : 2)}`,
            },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: c.text, maxRotation: 0, autoSkipPadding: 8 } },
          share: { position: 'left', beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text }, title: { display: true, text: '%', color: c.text } },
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
