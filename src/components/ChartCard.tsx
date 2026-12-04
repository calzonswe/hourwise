import type { ReactNode } from 'react'
import { useI18n } from '../i18n'
import { Disclosure } from './Disclosure'
import './ChartCard.css'

export function ChartCard(props: { title: string; explain: string; children: ReactNode }) {
  const { t } = useI18n()
  return (
    <section className="card chart-card">
      <h2 className="chart-card-title">{props.title}</h2>
      <div className="chart-card-canvas">{props.children}</div>
      <Disclosure label={t('explain.toggle')}>
        <p>{props.explain}</p>
      </Disclosure>
    </section>
  )
}
