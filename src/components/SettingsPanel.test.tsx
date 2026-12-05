import { afterEach, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LanguageProvider, type Lang } from '../i18n'
import { ApiError, type ApiStorageStatus } from '../api/types'
import { SettingsPanel } from './SettingsPanel'

const status = (over: Partial<ApiStorageStatus> = {}): ApiStorageStatus => ({
  available: true,
  enabled: false,
  passwordRequired: false,
  months: 0,
  bytes: 0,
  downloading: null,
  lastUpdate: null,
  lastError: null,
  ...over,
})

const makeApi = (initial: ApiStorageStatus) => ({
  getStorage: vi.fn().mockResolvedValue(initial),
  setStorageEnabled: vi.fn().mockResolvedValue(status({ enabled: true })),
  deleteSavedData: vi.fn().mockResolvedValue(status()),
})

const show = (api: ReturnType<typeof makeApi>, onClose = vi.fn(), lang: Lang = 'en', open = true) =>
  render(
    <LanguageProvider initial={lang}>
      <SettingsPanel open={open} onClose={onClose} api={api} />
    </LanguageProvider>
  )

afterEach(() => vi.useRealTimers())

test('shows the switch off and the saved / last update lines', async () => {
  const api = makeApi(
    status({ enabled: true, months: 65, firstMonth: '2021-01', lastMonth: '2026-11', bytes: 3_200_000, lastUpdate: '2026-12-05T10:00:00Z' })
  )
  show(api)
  const sw = await screen.findByRole('switch', { name: 'Save data on this server' })
  expect(sw).toHaveAttribute('aria-checked', 'true')
  expect(await screen.findByText(/Saved: .*65 months/)).toBeInTheDocument()
  expect(screen.getByText(/Last update:/)).toBeInTheDocument()
})

test('clicking the switch enables storage', async () => {
  const api = makeApi(status())
  show(api)
  const sw = await screen.findByRole('switch', { name: 'Save data on this server' })
  expect(sw).toHaveAttribute('aria-checked', 'false')
  await userEvent.click(sw)
  expect(api.setStorageEnabled).toHaveBeenCalledWith(true, undefined)
  expect(await screen.findByRole('switch', { name: 'Save data on this server', checked: true })).toBeInTheDocument()
})

test('password flow: prompt, OK, and wrong password keeps the field', async () => {
  const api = makeApi(status({ passwordRequired: true }))
  api.setStorageEnabled.mockRejectedValueOnce(new ApiError('wrong_password'))
  show(api)
  await userEvent.click(await screen.findByRole('switch'))
  expect(api.setStorageEnabled).not.toHaveBeenCalled()
  const field = screen.getByLabelText('Settings password')
  expect(field).toHaveAttribute('type', 'password')
  await userEvent.type(field, 'pw')
  await userEvent.click(screen.getByRole('button', { name: 'OK' }))
  expect(api.setStorageEnabled).toHaveBeenCalledWith(true, 'pw')
  expect(await screen.findByRole('alert')).toHaveTextContent('Wrong password.')
  expect(screen.getByLabelText('Settings password')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'OK' }))
  expect(api.setStorageEnabled).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('Wrong password.')).not.toBeInTheDocument()
})

test('a write failure is shown as an alert', async () => {
  const api = makeApi(status())
  api.setStorageEnabled.mockRejectedValueOnce(new ApiError('storage_write_failed'))
  show(api)
  await userEvent.click(await screen.findByRole('switch'))
  expect(await screen.findByRole('alert')).toHaveTextContent(/cannot write its data folder/)
})

test('delete: confirmation focuses Cancel; Cancel does nothing; Delete deletes', async () => {
  const api = makeApi(status({ enabled: true, months: 65, firstMonth: '2021-01', lastMonth: '2026-11' }))
  show(api)
  await userEvent.click(await screen.findByRole('button', { name: 'Delete saved data' }))
  const dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent('Delete 65 saved months?')
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(api.deleteSavedData).not.toHaveBeenCalled()

  await userEvent.click(screen.getByRole('button', { name: 'Delete saved data' }))
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(api.deleteSavedData).toHaveBeenCalledWith(undefined)
  expect(await screen.findByRole('switch')).toBeInTheDocument()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
})

test('unavailable storage shows only the unavailable line', async () => {
  show(makeApi(status({ available: false })))
  expect(await screen.findByText(/Storage is not available/)).toBeInTheDocument()
  expect(screen.queryByRole('switch')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Delete saved data' })).not.toBeInTheDocument()
})

test('polls every 5 s while downloading and stops on close', async () => {
  vi.useFakeTimers()
  const api = makeApi(status({ enabled: true, months: 3, firstMonth: '2026-01', lastMonth: '2026-03', downloading: { done: 3, total: 60 } }))
  const ui = (open: boolean) => (
    <LanguageProvider initial="en">
      <SettingsPanel open={open} onClose={() => {}} api={api} />
    </LanguageProvider>
  )
  const { rerender } = render(ui(true))
  await act(async () => {})
  expect(api.getStorage).toHaveBeenCalledTimes(1)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(api.getStorage).toHaveBeenCalledTimes(2)
  rerender(ui(false))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20000)
  })
  expect(api.getStorage).toHaveBeenCalledTimes(2)
})

test('Escape closes; Swedish texts render', async () => {
  const onClose = vi.fn()
  show(makeApi(status()), onClose, 'sv')
  expect(await screen.findByRole('switch', { name: /Spara data på den här servern/ })).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(onClose).toHaveBeenCalled()
})
