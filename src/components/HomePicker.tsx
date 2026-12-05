import { useI18n } from '../i18n'
import type { ApiHome } from '../api/types'

export function HomePicker(props: { homes: ApiHome[]; value: string; onChange: (id: string) => void }) {
  const { t } = useI18n()
  if (props.homes.length < 2) return null
  return (
    <label className="home-picker">
      <span className="sr-only">{t('home.label')}</span>
      <select aria-label={t('home.label')} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.homes.map((h) => (
          <option key={h.id} value={h.id}>
            {h.address || h.id}
          </option>
        ))}
      </select>
    </label>
  )
}
