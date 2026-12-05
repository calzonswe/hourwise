import { useState, type ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LanguageProvider } from '../i18n'
import { SetupScreen } from './SetupScreen'
import { AboutPanel } from './AboutPanel'
import { EmptyView, ErrorView, LoadingView } from './StateViews'
import { ChartCard } from './ChartCard'
import { ErrorBoundary } from './ErrorBoundary'
import { ApiError } from '../api/types'

const wrap = (ui: ReactNode) => render(<LanguageProvider initial="en">{ui}</LanguageProvider>)

test('setup screen explains how to add the token, without an input', () => {
  wrap(<SetupScreen reason="rejected" />)
  expect(screen.getByRole('heading', { name: 'Connect your Tibber account' })).toBeInTheDocument()
  expect(screen.getByText(/was rejected/)).toBeInTheDocument()
  expect(screen.getByText(/TIBBER_TOKEN/)).toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

test('about panel closes with Escape and the close button', async () => {
  const onClose = vi.fn()
  wrap(<AboutPanel open version="v1.2" onClose={onClose} />)
  expect(screen.getByRole('dialog', { name: 'About Hourwise' })).toBeInTheDocument()
  expect(screen.getByText('Version v1.2')).toBeInTheDocument()
  expect(screen.getByText(/Based on Off-peak by David Högborg/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /github\.com\/dhogborg\/off-peak/ })).toHaveAttribute(
    'href',
    'https://github.com/dhogborg/off-peak'
  )
  fireEvent.keyDown(window, { key: 'Escape' })
  await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(onClose).toHaveBeenCalledTimes(2)
})

test('error view maps codes to messages and retries', async () => {
  const onRetry = vi.fn()
  wrap(<ErrorView error={new ApiError('rate_limited')} onRetry={onRetry} />)
  expect(screen.getByText('Tibber is busy right now. Try again in a minute.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(onRetry).toHaveBeenCalled()
})

test('loading and empty views', () => {
  wrap(<><LoadingView /><EmptyView messageKey="state.empty" /></>)
  expect(screen.getByText('Loading your data…')).toBeInTheDocument()
  expect(screen.getByText('No usage recorded for this period yet.')).toBeInTheDocument()
})

test('error boundary shows a reload panel instead of a blank page', () => {
  const Boom = () => {
    throw new Error('boom')
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  render(<ErrorBoundary><Boom /></ErrorBoundary>)
  expect(screen.getByRole('button', { name: /Reload|Ladda om/ })).toBeInTheDocument()
})

test('about panel returns focus to the opener when closed', async () => {
  const Host = () => {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>About</button>
        <AboutPanel open={open} version="v1" onClose={() => setOpen(false)} />
      </>
    )
  }
  wrap(<Host />)
  const opener = screen.getByRole('button', { name: 'About' })
  await userEvent.click(opener)
  expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(opener).toHaveFocus()
})

test('about panel keeps focus when the parent passes a new onClose', () => {
  const first = vi.fn()
  const latest = vi.fn()
  const ui = (onClose: () => void) => (
    <LanguageProvider initial="en"><AboutPanel open version="v1" onClose={onClose} /></LanguageProvider>
  )
  const { rerender } = render(ui(first))
  const dialog = screen.getByRole('dialog')
  dialog.setAttribute('tabindex', '-1')
  dialog.focus()
  rerender(ui(latest))
  expect(dialog).toHaveFocus()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(first).not.toHaveBeenCalled()
  expect(latest).toHaveBeenCalledTimes(1)
})

test('bad_request has its own message, not the crash text', () => {
  wrap(<ErrorView error={new ApiError('bad_request')} onRetry={() => {}} />)
  expect(screen.getByText("Something in the request wasn't valid. Try again, or reload the page.")).toBeInTheDocument()
})

test('setup screen has the app name as h1 and only the command in code', () => {
  wrap(<SetupScreen reason="missing" />)
  expect(screen.getByRole('heading', { level: 1, name: 'Hourwise' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 2, name: 'Connect your Tibber account' })).toBeInTheDocument()
  expect(screen.getByText('docker compose up -d').tagName).toBe('CODE')
  expect(screen.getByText(/Restart Hourwise with:/)).toBeInTheDocument()
})

test('chart card with a note shows it instead of the chart and hides the explanation', () => {
  wrap(<ChartCard title="T" explain="E" note="Needs the area profile">chart-body</ChartCard>)
  expect(screen.getByText('Needs the area profile')).toBeInTheDocument()
  expect(screen.queryByText('chart-body')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /explain|How/i })).not.toBeInTheDocument()
})

test('about panel credits the original project in Swedish too', () => {
  render(
    <LanguageProvider initial="sv">
      <AboutPanel open version="v" onClose={() => {}} />
    </LanguageProvider>
  )
  expect(screen.getByRole('dialog', { name: 'Om Hourwise' })).toBeInTheDocument()
  expect(screen.getByText(/Bygger på Off-peak av David Högborg/)).toBeInTheDocument()
})
