import { useI18n, type MessageKey } from '../i18n'
import type { ApiError, ApiErrorCode } from '../api/types'
import { Icon } from './Icon'
import './StateViews.css'

export function LoadingView() {
  const { t } = useI18n()
  return (
    <div className="layout" aria-busy="true">
      <p className="sr-only" role="status">{t('state.loading')}</p>
      <div className="skeleton skeleton-sidebar" />
      <div className="layout-main">
        <div className="skeleton skeleton-chart" />
        <div className="skeleton skeleton-chart" />
      </div>
    </div>
  )
}

export function EmptyView({ messageKey }: { messageKey: MessageKey }) {
  const { t } = useI18n()
  return (
    <div className="state-view">
      <div className="card state-card"><p>{t(messageKey)}</p></div>
    </div>
  )
}

const errorKey: Record<ApiErrorCode, MessageKey> = {
  token_missing: 'setup.missing',
  token_rejected: 'setup.rejected',
  rate_limited: 'error.rateLimited',
  tibber_unreachable: 'error.tibber',
  server_unreachable: 'error.server',
  bad_request: 'error.badRequest',
  wrong_password: 'storage.wrongPassword',
  storage_unavailable: 'storage.unavailable',
  storage_write_failed: 'storage.writeError',
  bad_origin: 'storage.badOrigin',
  unknown: 'error.server',
}

export function ErrorView({ error, onRetry }: { error: ApiError; onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <div className="state-view" role="alert">
      <div className="card state-card">
        <p>{t(errorKey[error.code])}</p>
        <button type="button" className="button" onClick={onRetry}>
          <Icon name="refresh" size={18} />
          {t('error.retry')}
        </button>
      </div>
    </div>
  )
}
