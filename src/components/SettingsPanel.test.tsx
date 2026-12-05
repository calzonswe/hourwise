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

test('after switching on, polls every 5 s and shows the download once it starts', async () => {
  vi.useFakeTimers()
  const api = makeApi(status())
  api.setStorageEnabled.mockResolvedValueOnce(status({ enabled: true, downloading: null }))
  api.getStorage
    .mockResolvedValueOnce(status())
    .mockResolvedValue(status({ enabled: true, months: 2, firstMonth: '2026-01', lastMonth: '2026-02', downloading: { done: 2, total: 60 } }))
  show(api)
  await act(async () => {})
  await act(async () => {
    fireEvent.click(screen.getByRole('switch'))
  })
  expect(api.setStorageEnabled).toHaveBeenCalledWith(true, undefined)
  expect(screen.queryByText(/Downloading history/)).not.toBeInTheDocument()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(api.getStorage).toHaveBeenCalledTimes(2)
  expect(screen.getByText('Downloading history: 2 of 60 months…')).toBeInTheDocument()
})

test('polls while open and enabled even without a download; not when disabled; stops on close', async () => {
  vi.useFakeTimers()
  const enabled = makeApi(status({ enabled: true, months: 3, firstMonth: '2026-01', lastMonth: '2026-03' }))
  const ui = (open: boolean) => (
    <LanguageProvider initial="en">
      <SettingsPanel open={open} onClose={() => {}} api={enabled} />
    </LanguageProvider>
  )
  const { rerender, unmount } = render(ui(true))
  await act(async () => {})
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000)
  })
  expect(enabled.getStorage).toHaveBeenCalledTimes(3)
  rerender(ui(false))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20000)
  })
  expect(enabled.getStorage).toHaveBeenCalledTimes(3)
  unmount()

  const disabled = makeApi(status())
  show(disabled)
  await act(async () => {})
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20000)
  })
  expect(disabled.getStorage).toHaveBeenCalledTimes(1)
})

test('Escape closes; Swedish texts render', async () => {
  const onClose = vi.fn()
  show(makeApi(status()), onClose, 'sv')
  expect(await screen.findByRole('switch', { name: /Spara data på den här servern/ })).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(onClose).toHaveBeenCalled()
})

test('load failure shows an alert and Try again re-fetches', async () => {
  const api = makeApi(status())
  api.getStorage.mockRejectedValueOnce(new ApiError('server_unreachable'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  show(api)
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the storage status')
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('switch')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('a network failure on save is not called a server problem', async () => {
  const api = makeApi(status())
  api.setStorageEnabled.mockRejectedValueOnce(new ApiError('server_unreachable'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  show(api)
  await userEvent.click(await screen.findByRole('switch'))
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Could not save the change. Check that the server is running.')
  expect(alert).not.toHaveTextContent('Could not load')
  expect(alert).not.toHaveTextContent('went wrong on the server')
})

test('a failed delete says the change could not be saved (Swedish too)', async () => {
  const api = makeApi(status({ enabled: true, months: 3, firstMonth: '2026-01', lastMonth: '2026-03' }))
  api.deleteSavedData.mockRejectedValueOnce(new ApiError('unknown'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  show(api, vi.fn(), 'sv')
  await userEvent.click(await screen.findByRole('button', { name: 'Radera sparad data' }))
  await userEvent.click(screen.getByRole('button', { name: 'Radera' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Kunde inte spara ändringen. Kontrollera att servern är igång.')
})

test('bad_origin has its own reverse-proxy text', async () => {
  const api = makeApi(status())
  api.setStorageEnabled.mockRejectedValueOnce(new ApiError('bad_origin'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  show(api)
  await userEvent.click(await screen.findByRole('switch'))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The change was refused because the address did not match. If you use a reverse proxy, make sure it forwards the original Host.'
  )
})

test('password is cleared on close; focus goes to close button and back to opener', async () => {
  const api = makeApi(status({ passwordRequired: true }))
  const Harness = ({ open }: { open: boolean }) => (
    <LanguageProvider initial="en">
      <button>opener</button>
      <SettingsPanel open={open} onClose={() => {}} api={api} />
    </LanguageProvider>
  )
  const { rerender } = render(<Harness open={false} />)
  screen.getByText('opener').focus()
  rerender(<Harness open={true} />)
  expect(screen.getByRole('button', { name: 'Close settings' })).toHaveFocus()
  await userEvent.click(await screen.findByRole('switch'))
  await userEvent.type(screen.getByLabelText('Settings password'), 'secret')
  rerender(<Harness open={false} />)
  expect(screen.getByText('opener')).toHaveFocus()
  rerender(<Harness open={true} />)
  expect(screen.queryByLabelText('Settings password')).not.toBeInTheDocument()
  await userEvent.click(await screen.findByRole('switch'))
  expect(api.setStorageEnabled).not.toHaveBeenCalled()
  expect(screen.getByLabelText('Settings password')).toHaveValue('')
})

test('scrim click closes and the explanation is shown', async () => {
  const onClose = vi.fn()
  const { container } = show(makeApi(status()), onClose)
  expect(await screen.findByText(/Keeps your history on this server/)).toBeInTheDocument()
  await userEvent.click(container.querySelector('.about-scrim')!)
  expect(onClose).toHaveBeenCalled()
})

test('delete with a required password, and focus is restored', async () => {
  const api = makeApi(status({ enabled: true, passwordRequired: true, months: 4, firstMonth: '2026-01', lastMonth: '2026-04' }))
  show(api)
  const del = await screen.findByRole('button', { name: 'Delete saved data' })
  await userEvent.click(del)
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('button', { name: 'Delete saved data' })).toHaveFocus()
  await userEvent.click(screen.getByRole('button', { name: 'Delete saved data' }))
  await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
  expect(api.deleteSavedData).not.toHaveBeenCalled()
  await userEvent.type(screen.getByLabelText('Settings password'), 'pw')
  await userEvent.click(screen.getByRole('button', { name: 'OK' }))
  expect(api.deleteSavedData).toHaveBeenCalledWith('pw')
  expect(await screen.findByRole('switch')).toHaveFocus()
})

test('Swedish switch, explanation and delete confirmation', async () => {
  const api = makeApi(status({ enabled: true, months: 7, firstMonth: '2026-01', lastMonth: '2026-07' }))
  show(api, vi.fn(), 'sv')
  expect(await screen.findByText(/Sparar din historik/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Radera sparad data' }))
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Radera 7 sparade månader?')
})
