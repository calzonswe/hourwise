import { useId } from 'react'
import { useI18n } from '../i18n'
import { formatDateTime, formatKr, formatKrSmall, formatKwh, formatNumber, formatPrice } from '../i18n/format'
import type { ApiCorrection } from '../api/types'
import type { Summary } from '../calc/summary'
import { Icon } from './Icon'
import { verdictText } from './verdictText'
import './Sidebar.css'

/**
 * Verdict, the four numbers and the notes. With `year` it shows a year:
 * year headings, `coverage` instead of the day coverage, the failed-months
 * note, and the notes in the year order (coverage, failed, corrections,
 * saved data, VAT).
 */
export function Sidebar({
  summary,
  caption,
  corrections = [],
  savedNotes = [],
  year,
  firstProfileMonth = null,
  coverage,
  areaPriceLabel,
  failed,
  range = false,
}: {
  summary: Pick<Summary, 'verdict' | 'daysCovered' | 'expectedDays'>
  caption?: string
  corrections?: ApiCorrection[]
  savedNotes?: string[]
  /** "YYYY": year mode. */
  year?: string
  /** First month with an area profile, for a year without any comparison. */
  firstProfileMonth?: string | null
  /** Year mode: replaces the day coverage line. */
  coverage?: string
  /** Replaces the "Area average price" label (e.g. to name its months). */
  areaPriceLabel?: string
  /** Months that could not be loaded, with a retry. */
  failed?: { text: string; onRetry: () => void }
  /** Day or week: small amounts keep a decimal; unavailable explains the eSett delay. */
  range?: boolean
}) {
  const { t, lang } = useI18n()
  const headingId = useId()
  const v = summary.verdict
  const text = verdictText(v, t, lang, year, firstProfileMonth, range)
  if (!text) return null

  const metrics: [string, string][] = [
    [t('metrics.used'), formatKwh(v.consumption, lang)],
    [t('metrics.yourPrice'), v.avgPrice != null ? formatPrice(v.avgPrice, lang) : '–'],
    [areaPriceLabel ?? t('metrics.areaPrice'), v.areaAvgPrice != null ? formatPrice(v.areaAvgPrice, lang) : '–'],
    [t('metrics.totalCost'), range ? formatKrSmall(v.totalCost, lang) : formatKr(v.totalCost, lang)],
  ]

  return (
    <section className="layout-sidebar" aria-labelledby={headingId}>
      {caption && <p className="period-caption">{caption}</p>}
      <div className="sidebar">
        <div className={`verdict ${text.tone}`}>
          <h2 className="verdict-heading" id={headingId}>{text.heading}</h2>
          {text.detail && <p className="verdict-detail">{text.detail}</p>}
        </div>

        <dl className="metrics">
          {metrics.map(([label, value]) => (
            <div key={label} className="metric">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>

        {year ? (
          <div className="sidebar-notes">
            {coverage && <p>{coverage}</p>}
            {failed && (
              <p className="sidebar-failed">
                {failed.text}{' '}
                <button type="button" className="button" onClick={failed.onRetry}>
                  <Icon name="refresh" size={18} />
                  {t('error.retry')}
                </button>
              </p>
            )}
            {yearCorrectionTexts(corrections, t, lang).map((line, i) => (
              <p key={i} className="sidebar-correction">{line}</p>
            ))}
            {savedNotes.map((note, i) => (
              <p key={i}>{note}</p>
            ))}
            <p>{t('metrics.vatNote')}</p>
          </div>
        ) : (
          <div className="sidebar-notes">
            {savedNotes.map((note, i) => (
              <p key={i}>{note}</p>
            ))}
            {summary.daysCovered < summary.expectedDays && (
              <p>{t('metrics.coverage', { covered: summary.daysCovered, expected: summary.expectedDays })}</p>
            )}
            {corrections.length > 0 && (
              <p className="sidebar-correction">{correctionText(corrections, t, lang)}</p>
            )}
            <p>{t('metrics.vatNote')}</p>
          </div>
        )}
      </div>
    </section>
  )
}

type T = ReturnType<typeof useI18n>['t']
type L = ReturnType<typeof useI18n>['lang']

const oneCorrection = (c: ApiCorrection, t: T, lang: L): string =>
  t('metrics.correctedOne', {
    when: formatDateTime(new Date(c.start), lang),
    original: formatNumber(c.original, lang, 1),
    replacement: formatNumber(c.replacement, lang, 1),
  })

function correctionText(c: ApiCorrection[], t: T, lang: L): string {
  if (c.length === 1) return oneCorrection(c[0], t, lang)
  return t('metrics.correctedMany', { count: c.length, when: formatDateTime(new Date(c[0].start), lang) })
}

/** A year collects many months: up to three corrections one by one, more as a count with the first. */
const MAX_LISTED_CORRECTIONS = 3
function yearCorrectionTexts(c: ApiCorrection[], t: T, lang: L): string[] {
  if (c.length === 0) return []
  if (c.length <= MAX_LISTED_CORRECTIONS) return c.map((x) => oneCorrection(x, t, lang))
  return [correctionText(c, t, lang)]
}
