import { useI18n } from '../i18n'
import type { PeriodSelection } from '../state/viewState'

export function PeriodMenu(props: {
  period: PeriodSelection
  lastDay: string
  lastWeek: string
  lastMonth: string
  lastYear: string
  onChange: (p: PeriodSelection) => void
}) {
  const { t } = useI18n()
  const isMonth = props.period.kind === 'month'
  return (
    <div className="segmented" role="group" aria-label={t('period.label')}>
      <button type="button" aria-pressed={props.period.kind === 'day'} onClick={() => props.period.kind !== 'day' && props.onChange({ kind: 'day', day: props.lastDay })}>
        {t('period.day')}
      </button>
      <button type="button" aria-pressed={props.period.kind === 'week'} onClick={() => props.period.kind !== 'week' && props.onChange({ kind: 'week', week: props.lastWeek })}>
        {t('period.week')}
      </button>
      <button type="button" aria-pressed={isMonth} onClick={() => !isMonth && props.onChange({ kind: 'month', month: props.lastMonth })}>
        {t('period.month')}
      </button>
      <button type="button" aria-pressed={props.period.kind === 'year'} onClick={() => props.period.kind !== 'year' && props.onChange({ kind: 'year', year: props.lastYear })}>
        {t('period.year')}
      </button>
      <button type="button" aria-pressed={props.period.kind === 'last32'} onClick={() => props.period.kind !== 'last32' && props.onChange({ kind: 'last32' })}>
        {t('period.last32')}
      </button>
    </div>
  )
}
