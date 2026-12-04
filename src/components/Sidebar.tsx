import { useI18n } from '../i18n'
import { formatKr, formatKwh, formatPercent, formatPrice } from '../i18n/format'
import type { Summary } from '../calc/summary'
import type { PeriodSelection } from '../state/viewState'
import './Sidebar.css'

export function Sidebar({ summary }: { summary: Summary; period: PeriodSelection; partial: boolean }) {
  const { t, lang } = useI18n()
  const v = summary.verdict

  let heading: string
  let detail: string
  let tone: string
  switch (v.kind) {
    case 'saved':
      heading = t('verdict.saved', { amount: formatKr(v.difference ?? 0, lang) })
      detail = t('verdict.savedDetail', { percent: formatPercent(v.percent ?? 0, lang) })
      tone = 'verdict-positive'
      break
    case 'cost-more':
      heading = t('verdict.costMore', { amount: formatKr(Math.abs(v.difference ?? 0), lang) })
      detail = t('verdict.costMoreDetail', { percent: formatPercent(Math.abs(v.percent ?? 0), lang) })
      tone = 'verdict-caution'
      break
    default:
      heading = t('verdict.unavailable')
      detail = t('verdict.unavailableDetail')
      tone = 'verdict-neutral'
  }

  const metrics: [string, string][] = [
    [t('metrics.used'), formatKwh(v.consumption, lang)],
    [t('metrics.yourPrice'), v.avgPrice != null ? formatPrice(v.avgPrice, lang) : '–'],
    [t('metrics.areaPrice'), v.areaAvgPrice != null ? formatPrice(v.areaAvgPrice, lang) : '–'],
    [t('metrics.totalCost'), formatKr(v.totalCost, lang)],
  ]

  return (
    <div className="sidebar">
      <section className={`verdict ${tone}`} aria-live="polite">
        <h2 className="verdict-heading">{heading}</h2>
        <p className="verdict-detail">{detail}</p>
      </section>

      <dl className="metrics">
        {metrics.map(([label, value]) => (
          <div key={label} className="metric">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <div className="sidebar-notes">
        {summary.daysCovered < summary.expectedDays && (
          <p>{t('metrics.coverage', { covered: summary.daysCovered, expected: summary.expectedDays })}</p>
        )}
        <p>{t('metrics.vatNote')}</p>
      </div>
    </div>
  )
}
