import { BarElement, CategoryScale, Chart as ChartJS, Legend, LineElement, LinearScale, PointElement, Tooltip } from 'chart.js'
import { Chart } from 'react-chartjs-2'
import type { Day } from '../calc/types'
import { useI18n } from '../i18n'
import { formatNumber } from '../i18n/format'
import { dailyChartData } from './chartData'
import { prefersReducedMotion, useChartColors } from './chartColors'

ChartJS.register(BarElement, CategoryScale, Legend, LineElement, LinearScale, PointElement, Tooltip)

export function DailyChart({ days }: { days: Day[] }) {
  const { t, lang } = useI18n()
  const c = useChartColors()
  return (
    <Chart
      type="bar"
      aria-label={t('chart.daily.title')}
      role="img"
      data={dailyChartData(days, c, t, lang)}
      options={{
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 400 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { position: 'bottom', labels: { color: c.text, usePointStyle: true, boxWidth: 8 } },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${formatNumber(Number(ctx.parsed.y), lang, ctx.dataset.yAxisID === 'kwh' ? 1 : 2)}`,
            },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: c.text, maxRotation: 0, autoSkipPadding: 12 } },
          kwh: { position: 'left', beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text }, title: { display: true, text: 'kWh', color: c.text } },
          price: { position: 'right', beginAtZero: true, grid: { display: false }, ticks: { color: c.text }, title: { display: true, text: 'kr/kWh', color: c.text } },
        },
      }}
    />
  )
}
