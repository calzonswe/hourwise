import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import App from './App'
import { LanguageProvider } from './i18n'
import { en } from './i18n/en'
import { clearPeriodMemory } from './state/usePeriodData'
import { octoberApiPeriod } from './test/apiFixture'

vi.mock('react-chartjs-2', () => ({ Chart: () => <div data-testid="chart" /> }))

const now = () => new Date('2026-11-15T12:00:00Z')

function mockApi(routes: Record<string, [number, unknown]>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.split('?')[0]
      const [status, body] = routes[path] ?? [404, { error: 'not_found' }]
      return new Response(JSON.stringify(body), { status })
    })
  )
}

const renderApp = () =>
  render(
    <LanguageProvider initial="en">
      <App now={now} />
    </LanguageProvider>
  )

const okRoutes = {
  '/api/status': [200, { tokenConfigured: true, tokenValid: true, version: 'v' }] as [number, unknown],
  '/api/homes': [200, [{ id: 'h1', address: 'A', priceArea: 'SE3', gridArea: 'X' }]] as [number, unknown],
}

beforeEach(() => {
  clearPeriodMemory()
  window.history.replaceState(null, '', '/')
})
afterEach(() => vi.unstubAllGlobals())

test('shows the setup screen when no token is configured', async () => {
  mockApi({ '/api/status': [200, { tokenConfigured: false, tokenValid: null, version: 'v' }] })
  renderApp()
  expect(await screen.findByRole('heading', { name: 'Connect your Tibber account' })).toBeInTheDocument()
})

test('shows the verdict, numbers and both charts for last month', async () => {
  mockApi({ ...okRoutes, '/api/period': [200, octoberApiPeriod()] })
  renderApp()
  expect(await screen.findByRole('heading', { name: /You saved|cost you/ })).toBeInTheDocument()
  expect(screen.getByText('October 2026')).toBeInTheDocument()
  expect(screen.getAllByTestId('chart')).toHaveLength(2)
  expect(screen.getByText('Based on 30 of 31 days')).toBeInTheDocument()
  expect(window.location.search).toBe('')
})

test('shows a note instead of the daily chart when the area profile is unavailable', async () => {
  mockApi({
    ...okRoutes,
    '/api/period': [200, { ...octoberApiPeriod(), profile: [], profileAvailable: false }],
  })
  renderApp()
  expect(await screen.findByText(en['chart.daily.needsArea'])).toBeInTheDocument()
  expect(screen.getAllByTestId('chart')).toHaveLength(1)
})

test('shows an error with retry when Tibber is unreachable', async () => {
  mockApi({
    '/api/status': [200, { tokenConfigured: true, tokenValid: null, version: 'v' }],
    '/api/homes': [502, { error: 'tibber_unreachable' }],
  })
  renderApp()
  expect(await screen.findByText("Couldn't reach Tibber. Try again.")).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
})
