import { useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Chart } from 'react-chartjs-2'
import type { Chart as ChartJS } from 'chart.js'
import './chartSetup'
import type { MonthRow } from '../calc/year'
import { useI18n } from '../i18n'
import { formatNumber } from '../i18n/format'
import { monthlyChartData, monthlyRowLines, monthlyRowNote, monthlySummary } from './chartData'
import { prefersReducedMotion, useChartColors } from './chartColors'

/** Show the tooltip for one month (both bars) so keyboard users see what a mouse user would. */
function showMonth(chart: ChartJS | null, index: number) {
  if (!chart) return
  const els = chart.data.datasets.map((_, datasetIndex) => ({ datasetIndex, index }))
  chart.setActiveElements(els)
  chart.tooltip?.setActiveElements(els, { x: 0, y: 0 })
  chart.update()
}

export function MonthlyChart({ rows, onOpenMonth }: { rows: MonthRow[]; onOpenMonth: (month: string) => void }) {
  const { t, lang } = useI18n()
  const c = useChartColors()
  const summaryId = useId()
  const listId = useId()
  const chartRef = useRef<ChartJS | null>(null)
  const [focused, setFocused] = useState<number | null>(null)
  const summary = useMemo(() => monthlySummary(rows, t, lang) ?? '', [rows, t, lang])
  const lines = useMemo(() => monthlyRowLines(rows, t, lang), [rows, t, lang])
  const data = useMemo(() => monthlyChartData(rows, c, t, lang), [rows, c, t, lang])

  const move = (index: number) => {
    setFocused(index)
    showMonth(chartRef.current, index)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (rows.length === 0) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const step = e.key === 'ArrowRight' ? 1 : -1
      move(focused === null ? (step === 1 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, focused + step)))
    } else if (e.key === 'Enter' && focused !== null && rows[focused]) {
      e.preventDefault()
      onOpenMonth(rows[focused].month)
    }
  }

  return (
    <>
      <Chart
        ref={chartRef}
        type="bar"
        aria-label={t('chart.monthly.title')}
        role="img"
        tabIndex={0}
        aria-describedby={[summary ? summaryId : '', lines.length ? listId : ''].filter(Boolean).join(' ') || undefined}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setFocused(null)
          const chart = chartRef.current
          if (chart) {
            chart.setActiveElements([])
            chart.tooltip?.setActiveElements([], { x: 0, y: 0 })
            chart.update()
          }
        }}
        data={data}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          animation: prefersReducedMotion() ? false : { duration: 400 },
          interaction: { mode: 'index', intersect: false },
          onClick: (_e, elements) => {
            const hit = elements[0]
            if (hit && rows[hit.index]) onOpenMonth(rows[hit.index].month)
          },
          plugins: {
            legend: { position: 'bottom', labels: { color: c.text, usePointStyle: true, boxWidth: 8 } },
            tooltip: {
              // One kr line per month: the saved or the paid-extra bar, whichever the month has.
              // A month without a comparison says so once, on the saved line.
              filter: (ctx) => {
                if (ctx.dataset.yAxisID !== 'kr') return true
                const value = ctx.parsed.y
                if (value !== null && value !== undefined && !Number.isNaN(value)) return true
                const row = rows[ctx.dataIndex]
                return ctx.datasetIndex === 1 && (row?.difference === null || row?.difference === undefined || !Number.isFinite(row.difference))
              },
              callbacks: {
                label: (ctx) => {
                  const row = rows[ctx.dataIndex]
                  const value = ctx.parsed.y
                  if (value === null || value === undefined || Number.isNaN(value)) {
                    const note = row ? monthlyRowNote(row, t) : null
                    return `${ctx.dataset.label}: ${note ?? t('chart.monthly.noComparison')}`
                  }
                  return `${ctx.dataset.label}: ${formatNumber(Number(value), lang, ctx.dataset.yAxisID === 'kwh' ? 1 : 0)}`
                },
              },
            },
          },
          scales: {
            // Stacked scales so the usage bar and the one kr bar sit side by side per month.
            x: { stacked: true, grid: { display: false }, ticks: { color: c.text, maxRotation: 0, autoSkipPadding: 8 } },
            kwh: { position: 'left', stacked: true, beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.text }, title: { display: true, text: 'kWh', color: c.text } },
            kr: { position: 'right', stacked: true, beginAtZero: true, grid: { display: false }, ticks: { color: c.text }, title: { display: true, text: 'kr', color: c.text } },
          },
        }}
      />
      <ul className="sr-only" id={listId}>
        {lines.map((l, i) => (
          <li key={rows[i].month}>{l}</li>
        ))}
      </ul>
      {summary && (
        <p className="sr-only" id={summaryId}>
          {summary}
        </p>
      )}
    </>
  )
}
