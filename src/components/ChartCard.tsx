import type { ReactNode } from 'react'
import { useI18n } from '../i18n'
import { Disclosure } from './Disclosure'
import './ChartCard.css'

/** A titled chart with an explanation. With `note`, the note replaces the chart and the explanation. */
export function ChartCard(props: { title: string; explain: string; note?: string; footnote?: string; children: ReactNode }) {
  const { t } = useI18n()
  return (
    <section className="card chart-card">
      <h2 className="chart-card-title">{props.title}</h2>
      {props.note ? (
        <p className="chart-note">{props.note}</p>
      ) : (
        <>
          <div className="chart-card-canvas">{props.children}</div>
          {props.footnote && <p className="chart-footnote">{props.footnote}</p>}
          <Disclosure label={t('explain.toggle')}>
            <p>{props.explain}</p>
          </Disclosure>
        </>
      )}
    </section>
  )
}
