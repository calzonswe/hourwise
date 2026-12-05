import { useCallback, useEffect, useRef, useState } from 'react'
import { deleteSavedData, getStorage, setStorageEnabled } from '../api/client'
import { ApiError, type ApiStorageStatus } from '../api/types'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import { storageLines } from './storageText'
import './AboutPanel.css'
import './SettingsPanel.css'

export interface StorageApi {
  getStorage: () => Promise<ApiStorageStatus>
  setStorageEnabled: (enabled: boolean, password?: string) => Promise<ApiStorageStatus>
  deleteSavedData: (password?: string) => Promise<ApiStorageStatus>
}

const defaultApi: StorageApi = { getStorage, setStorageEnabled, deleteSavedData }
const POLL_MS = 5000

type Action = 'toggle' | 'delete'

/** Side sheet (same look as the About panel) with the local-storage switch and its status. */
export function SettingsPanel({
  open,
  onClose,
  api = defaultApi,
}: {
  open: boolean
  onClose: () => void
  api?: StorageApi
}) {
  const { t, lang } = useI18n()
  const closeRef = useRef<HTMLButtonElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  const [status, setStatus] = useState<ApiStorageStatus | null>(null)
  const [pending, setPending] = useState(false)
  const [errorCode, setErrorCode] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  // Which action is waiting for a password (the field is only shown then).
  const [askFor, setAskFor] = useState<Action | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const [focusAfter, setFocusAfter] = useState<'delete' | 'switch' | null>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  const switchRef = useRef<HTMLButtonElement>(null)

  const onCloseRef = useRef(onClose)
  const apiRef = useRef(api)
  useEffect(() => {
    onCloseRef.current = onClose
    apiRef.current = api
  })

  // Focus handling, Escape, and clearing of local state when the panel closes.
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      setPassword('')
      setAskFor(null)
      setConfirming(false)
      setErrorCode(null)
      setLoadError(false)
      if (opener && opener.isConnected) opener.focus()
    }
  }, [open])

  // Load on open.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    apiRef.current.getStorage().then(
      (s) => {
        if (cancelled) return
        setStatus(s)
        setLoadError(false)
      },
      (e) => {
        console.error('settings: could not load storage status', e)
        if (!cancelled) setLoadError(true)
      }
    )
    return () => {
      cancelled = true
    }
  }, [open, retryTick])

  // While the panel is open and storage is on, refresh every 5 s. The server
  // starts the history download only after the switch answer has come back,
  // so waiting for `downloading` in that answer would never start polling.
  const polling = open && !!status?.enabled
  useEffect(() => {
    if (!polling) return
    let cancelled = false
    const id = window.setInterval(() => {
      apiRef.current.getStorage().then(
        (s) => {
          if (cancelled) return
          setStatus(s)
          setLoadError(false)
        },
        (e) => {
          console.error('settings: could not refresh storage status', e)
          if (!cancelled) setLoadError(true)
        }
      )
    }, POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [polling])

  useEffect(() => {
    if (askFor) passwordRef.current?.focus()
  }, [askFor])
  useEffect(() => {
    if (confirming) cancelRef.current?.focus()
  }, [confirming])

  useEffect(() => {
    if (!focusAfter) return
    const el = focusAfter === 'delete' ? deleteRef.current : switchRef.current
    if (el) {
      el.focus()
      setFocusAfter(null)
    }
  }, [focusAfter, status, confirming])

  const run = useCallback(
    async (action: Action, pw: string) => {
      if (!status) return
      setPending(true)
      setErrorCode(null)
      try {
        const next =
          action === 'toggle'
            ? await apiRef.current.setStorageEnabled(!status.enabled, pw || undefined)
            : await apiRef.current.deleteSavedData(pw || undefined)
        setStatus(next)
        setAskFor(null)
        setConfirming(false)
        setFocusAfter('switch')
      } catch (e) {
        const code = e instanceof ApiError ? e.code : 'unknown'
        console.error('settings: storage request failed', code)
        setErrorCode(code)
        setAskFor(code === 'wrong_password' ? action : null)
      } finally {
        setPending(false)
      }
    },
    [status]
  )

  const start = (action: Action) => {
    if (status?.passwordRequired && !password) {
      setAskFor(action)
      setErrorCode(null)
      return
    }
    void run(action, password)
  }

  const errorText =
    errorCode === 'wrong_password'
      ? t('storage.wrongPassword')
      : errorCode === 'storage_write_failed'
        ? t('storage.writeError')
        : errorCode === 'storage_unavailable'
          ? t('storage.unavailable')
          : errorCode === 'bad_origin'
            ? t('storage.badOrigin')
            : errorCode === 'unknown' || errorCode === 'server_unreachable'
              ? t('storage.saveFailed')
              : errorCode
                ? t('storage.reason.internal')
                : null

  const lines = status ? storageLines(status, t, lang, new Date()) : []

  return (
    <div className={`about settings${open ? ' is-open' : ''}`} inert={!open} aria-hidden={!open}>
      <div className="about-scrim" onClick={onClose} />
      <div className="about-sheet" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="about-header">
          <h2 id="settings-title">{t('settings.title')}</h2>
          <button ref={closeRef} type="button" className="icon-button" aria-label={t('settings.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>

        <h3 className="settings-section">{t('storage.title')}</h3>

        {status?.available && (
          <div className="settings-row">
            <span id="storage-switch-label">{t('storage.switch')}</span>
            <button
              ref={switchRef}
              type="button"
              role="switch"
              className="settings-switch"
              aria-checked={status.enabled}
              aria-labelledby="storage-switch-label"
              disabled={pending}
              onClick={() => start('toggle')}
            />
          </div>
        )}
        {loadError && (
          <div role="alert" className="settings-error">
            <p>{t('storage.loadFailed')}</p>
            <button type="button" className="button settings-button" onClick={() => setRetryTick((n) => n + 1)}>
              {t('error.retry')}
            </button>
          </div>
        )}
        {status?.available && <p className="about-meta">{t('storage.explain')}</p>}

        <div aria-live="polite" className="settings-lines">
          {lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>

        {askFor && (
          <form
            className="settings-password"
            onSubmit={(e) => {
              e.preventDefault()
              if (password) void run(askFor, password)
            }}>
            <label>
              <span>{t('storage.password')}</span>
              <input
                ref={passwordRef}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button type="submit" className="button settings-button" disabled={pending || !password}>
              {t('storage.passwordOk')}
            </button>
          </form>
        )}

        {errorText && (
          <p role="alert" className="settings-error">
            {errorText}
          </p>
        )}

        {status?.available && status.months > 0 && !confirming && (
          <button
            ref={deleteRef}
            type="button"
            className="button settings-button settings-delete"
            disabled={pending}
            onClick={() => {
              setConfirming(true)
              setErrorCode(null)
            }}>
            {t('storage.delete')}
          </button>
        )}

        {confirming && status && (
          <div role="alertdialog" aria-labelledby="settings-confirm" className="settings-confirm">
            <p id="settings-confirm">{t('storage.deleteConfirm', { count: status.months })}</p>
            <div className="settings-confirm-buttons">
              <button
                ref={cancelRef}
                type="button"
                className="button settings-button"
                disabled={pending}
                onClick={() => {
                  setConfirming(false)
                  setAskFor(null)
                  setErrorCode(null)
                  setFocusAfter('delete')
                }}>
                {t('storage.cancel')}
              </button>
              <button
                type="button"
                className="button settings-button settings-danger"
                disabled={pending}
                onClick={() => start('delete')}>
                {t('storage.deleteYes')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
