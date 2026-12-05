import { useId } from 'react'
import { useI18n } from '../i18n'
import { formatDateTime, formatKr, formatKwh, formatNumber, formatPrice } from '../i18n/format'
import type { ApiCorrection } from '../api/types'
import type { Summary } from '../calc/summary'
import { verdictText } from './verdictText'
import './Sidebar.css'

export function Sidebar({
  summary,
  caption,
  corrections = [],
  savedNotes = [],
}: {
  summary: Summary
  caption?: string
  corrections?: ApiCorrection[]
  savedNotes?: string[]
}) {
  const { t, lang } = useI18n()
  const headingId = useId()
  const v = summary.verdict
  const text = verdictText(v, t, lang)
  if (!text) return null

  const metrics: [string, string][] = [
    [t('metrics.used'), formatKwh(v.consumption, lang)],
    [t('metrics.yourPrice'), v.avgPrice != null ? formatPrice(v.avgPrice, lang) : '–'],
    [t('metrics.areaPrice'), v.areaAvgPrice != null ? formatPrice(v.areaAvgPrice, lang) : '–'],
    [t('metrics.totalCost'), formatKr(v.totalCost, lang)],
  ]

  return (
    <section className="layout-sidebar" aria-labelledby={headingId}>
      {caption && <p className="period-caption">{caption}</p>}
      <div className="sidebar">
        <div className={`verdict ${text.tone}`}>
          <h2 className="verdict-heading" id={headingId}>{text.heading}</h2>
          <p className="verdict-detail">{text.detail}</p>
        </div>

        <dl className="metrics">
          {metrics.map(([label, value]) => (
            <div key={label} className="metric">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>

        <div className="sidebar-notes">
          {savedNotes.map((note) => (
            <p key={note}>{note}</p>
          ))}
          {summary.daysCovered < summary.expectedDays && (
            <p>{t('metrics.coverage', { covered: summary.daysCovered, expected: summary.expectedDays })}</p>
          )}
          {corrections.length > 0 && (
            <p className="sidebar-correction">{correctionText(corrections, t, lang)}</p>
          )}
          <p>{t('metrics.vatNote')}</p>
        </div>
      </div>
    </section>
  )
}

type T = ReturnType<typeof useI18n>['t']
type L = ReturnType<typeof useI18n>['lang']

function correctionText(c: ApiCorrection[], t: T, lang: L): string {
  const when = formatDateTime(new Date(c[0].start), lang)
  if (c.length === 1) {
    return t('metrics.correctedOne', {
      when,
      original: formatNumber(c[0].original, lang, 1),
      replacement: formatNumber(c[0].replacement, lang, 1),
    })
  }
  return t('metrics.correctedMany', { count: c.length, when })
}
