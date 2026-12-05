import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { LanguageProvider } from './i18n'
import { en } from './i18n/en'
import { clearPeriodMemory } from './state/usePeriodData'
import { octoberApiPeriod } from './test/apiFixture'
import { makeMonth } from './test/rangeFixture'
import { clearDayPriceMemory } from './state/useDayPrices'

vi.mock('react-chartjs-2', () => ({ Chart: () => <div data-testid="chart" /> }))

const now = () => new Date('2026-11-15T12:00:00Z')

type Route = [number, unknown] | ((url: URL) => [number, unknown])
function mockApi(routes: Record<string, Route>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://x')
      const route = routes[url.pathname]
      const [status, body] = typeof route === 'function' ? route(url) : route ?? [404, { error: 'not_found' }]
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
  clearDayPriceMemory()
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

test('Tibber down with saved data: token not verifiable (null) still shows the saved month', async () => {
  mockApi({
    '/api/status': [200, { tokenConfigured: true, tokenValid: null, version: 'v' }],
    // The server falls back to the homes it has saved data for (no address).
    '/api/homes': [200, [{ id: 'h1', address: '', priceArea: '', gridArea: '' }]],
    '/api/period': [
      200,
      {
        ...octoberApiPeriod(),
        source: { kind: 'saved', savedAt: '2026-11-14T06:12:00Z', reason: 'tibber_unreachable' },
      },
    ],
  })
  renderApp()
  expect(await screen.findByRole('heading', { name: /You saved|cost you/ })).toBeInTheDocument()
  expect(screen.getByText(/Saved data from .* Tibber couldn't be reached\./)).toBeInTheDocument()
})

test('period error: Try again refetches and shows the verdict', async () => {
  let periodCalls = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.split('?')[0]
      if (path === '/api/period') {
        periodCalls++
        return periodCalls === 1
          ? new Response(JSON.stringify({ error: 'tibber_unreachable' }), { status: 502 })
          : new Response(JSON.stringify(octoberApiPeriod()), { status: 200 })
      }
      const [status, body] = okRoutes[path as keyof typeof okRoutes]
      return new Response(JSON.stringify(body), { status })
    })
  )
  renderApp()
  expect(await screen.findByText("Couldn't reach Tibber. Try again.")).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('heading', { name: /You saved|cost you/ })).toBeInTheDocument()
  expect(periodCalls).toBe(2)
})

test('shows the empty state when the period has no consumption', async () => {
  mockApi({
    ...okRoutes,
    '/api/period': [200, { ...octoberApiPeriod(), consumption: [], profile: [], profileAvailable: false }],
  })
  renderApp()
  expect(await screen.findByText(en['state.empty'])).toBeInTheDocument()
})

test('shows the no-homes state', async () => {
  mockApi({ ...okRoutes, '/api/homes': [200, []] })
  renderApp()
  expect(await screen.findByText(en['state.noHomes'])).toBeInTheDocument()
})

test('a token rejected by the period call leads to the setup screen', async () => {
  mockApi({ ...okRoutes, '/api/period': [401, { error: 'token_rejected' }] })
  renderApp()
  expect(await screen.findByRole('heading', { name: 'Connect your Tibber account' })).toBeInTheDocument()
  expect(screen.getByText(en['setup.rejected'])).toBeInTheDocument()
})

test('the current month shows the "so far" caption', async () => {
  window.history.replaceState(null, '', '/?month=2026-11')
  mockApi({
    ...okRoutes,
    '/api/period': [
      200,
      octoberApiPeriod({
        period: { from: '2026-10-31T23:00:00Z', to: '2026-11-15T11:00:00Z', label: '2026-11', partial: true, expectedDays: 15 },
      }),
    ],
  })
  renderApp()
  expect(await screen.findByText(/November 2026 so far/)).toBeInTheDocument()
})

test('the back button restores the previous month', async () => {
  mockApi({ ...okRoutes, '/api/period': [200, octoberApiPeriod()] })
  renderApp()
  expect(await screen.findByText('October 2026')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Previous month' }))
  expect(await screen.findByText('September 2026')).toBeInTheDocument()
  expect(window.location.search).toBe('?month=2026-09')
  window.history.back()
  await waitFor(() => expect(screen.getByText('October 2026')).toBeInTheDocument())
})

test('announces the period and verdict once in a persistent status element', async () => {
  mockApi({ ...okRoutes, '/api/period': [200, octoberApiPeriod()] })
  renderApp()
  await screen.findByRole('heading', { name: /You saved|cost you/ })
  const status = screen.getAllByRole('status').find((el) => /October 2026:/.test(el.textContent ?? ''))
  expect(status).toBeDefined()
  expect(status).toHaveTextContent(/October 2026: (You saved|Hourly metering cost you)/)
})

// --- Year page ---

function mockYear(periodFor: (month: string, call: number) => [number, unknown]) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const [path, query] = url.split('?')
      if (path === '/api/period') {
        const month = new URLSearchParams(query).get('month') ?? ''
        calls.push(month)
        const [status, body] = periodFor(month, calls.filter((m) => m === month).length)
        return new Response(JSON.stringify(body), { status })
      }
      const [status, body] = okRoutes[path as keyof typeof okRoutes] ?? [404, { error: 'not_found' }]
      return new Response(JSON.stringify(body), { status })
    })
  )
  return calls
}

test('the year page shows the year verdict and both charts', async () => {
  window.history.replaceState(null, '', '/?year=2024')
  const calls = mockYear(() => [200, octoberApiPeriod()])
  renderApp()
  expect(await screen.findByRole('heading', { name: /^In 2024 you saved/ })).toBeInTheDocument()
  await waitFor(() => expect(calls).toHaveLength(12))
  expect(screen.getByRole('heading', { name: 'Month by month' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'By hour of day' })).toBeInTheDocument()
  expect(screen.getAllByTestId('chart')).toHaveLength(2)
  await waitFor(() => expect(screen.getAllByRole('status').some((el) => /^2024: In 2024 you saved/.test(el.textContent ?? ''))).toBe(true))
})

test('a failed month is named and Try again refetches only that month', async () => {
  window.history.replaceState(null, '', '/?year=2024')
  const calls = mockYear((month, n) =>
    month === '2024-03' && n === 1 ? [502, { error: 'tibber_unreachable' }] : [200, octoberApiPeriod()]
  )
  renderApp()
  expect(await screen.findByText("March couldn't be loaded")).toBeInTheDocument()
  await waitFor(() => expect(calls).toHaveLength(12))
  expect(screen.getByText('Based on 11 of 12 months')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.queryByText("March couldn't be loaded")).not.toBeInTheDocument())
  expect(calls).toHaveLength(13)
  expect(calls[12]).toBe('2024-03')
  expect(screen.queryByText(/Based on .* months/)).not.toBeInTheDocument()
})

test('the Month button goes from the year to January of that year', async () => {
  window.history.replaceState(null, '', '/?year=2024')
  mockYear(() => [200, octoberApiPeriod()])
  renderApp()
  await screen.findByRole('heading', { name: /^In 2024 you saved/ })
  await userEvent.click(screen.getByRole('button', { name: 'Month' }))
  expect(window.location.search).toBe('?month=2024-01')
  expect(await screen.findByText('January 2024')).toBeInTheDocument()
})

test('a year without any usage shows the empty state and stops stepping back', async () => {
  window.history.replaceState(null, '', '/?year=2019')
  mockYear(() => [200, { ...octoberApiPeriod(), consumption: [], profile: [], profileAvailable: false }])
  renderApp()
  expect(await screen.findByText(en['state.empty'])).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Previous year' })).toBeDisabled())
  expect(screen.queryByText('Month by month')).not.toBeInTheDocument()
})

test('a year without a comparison says so and still shows the month chart', async () => {
  window.history.replaceState(null, '', '/?year=2022')
  mockYear(() => [200, { ...octoberApiPeriod(), profile: [], profileAvailable: false }])
  renderApp()
  expect(await screen.findByRole('heading', { name: /^No comparison for 2022/ })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Month by month' })).toBeInTheDocument()
})

test('a token rejected while loading the year leads to the setup screen', async () => {
  window.history.replaceState(null, '', '/?year=2024')
  mockYear(() => [401, { error: 'token_rejected' }])
  renderApp()
  expect(await screen.findByRole('heading', { name: 'Connect your Tibber account' })).toBeInTheDocument()
})

test('the current year has a "so far" caption and stops at the current month', async () => {
  window.history.replaceState(null, '', '/?year=2026')
  const calls = mockYear(() => [200, octoberApiPeriod()])
  renderApp()
  expect(await screen.findByText(/^2026 so far \(1 Jan – 15 Nov\)$/)).toBeInTheDocument()
  await waitFor(() => expect(calls).toHaveLength(11))
})

test('the status line says "Loading 2024…" once while the year loads, then the verdict', async () => {
  window.history.replaceState(null, '', '/?year=2024')
  const pending: Record<string, (r: Response) => void> = {}
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const [path, query] = url.split('?')
      if (path === '/api/period') {
        const month = new URLSearchParams(query).get('month') ?? ''
        return new Promise<Response>((resolve) => (pending[month] = resolve))
      }
      const [status, body] = okRoutes[path as keyof typeof okRoutes]
      return new Response(JSON.stringify(body), { status })
    })
  )
  renderApp()
  const announcer = () => screen.getAllByRole('status').find((el) => el.closest('.app') && !el.closest('.layout'))!
  await waitFor(() => expect(announcer()).toHaveTextContent(/^Loading 2024…$/))
  expect(screen.getByRole('heading', { name: 'Month by month' })).toBeInTheDocument()
  // One month done: the line does not change.
  pending['2024-01'](new Response(JSON.stringify(octoberApiPeriod()), { status: 200 }))
  await waitFor(() => expect(pending['2024-03']).toBeDefined())
  expect(announcer()).toHaveTextContent(/^Loading 2024…$/)
  // Answer the rest as they are asked for.
  for (let i = 2; i <= 12; i++) {
    const m = `2024-${String(i).padStart(2, '0')}`
    await waitFor(() => expect(pending[m]).toBeDefined())
    pending[m](new Response(JSON.stringify(octoberApiPeriod()), { status: 200 }))
  }
  await waitFor(() => expect(announcer()).toHaveTextContent(/^2024: In 2024 you saved/))
})

test('an empty year announces that it is done', async () => {
  window.history.replaceState(null, '', '/?year=2019')
  mockYear(() => [200, { ...octoberApiPeriod(), consumption: [], profile: [], profileAvailable: false }])
  renderApp()
  await waitFor(() =>
    expect(screen.getAllByRole('status').some((el) => el.textContent === `2019: ${en['state.empty']}`)).toBe(true)
  )
})

test('every month failing shows the failed note with Try again instead of a verdict', async () => {
  window.history.replaceState(null, '', '/?year=2024')
  mockYear(() => [502, { error: 'tibber_unreachable' }])
  renderApp()
  expect(await screen.findByText(/^January, February, .*December couldn't be loaded$/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Try again' }).querySelector('svg')).not.toBeNull()
  expect(screen.queryByRole('heading', { name: 'By hour of day' })).not.toBeInTheDocument()
  expect(screen.getAllByRole('status').some((el) => /^2024: January, .*couldn't be loaded$/.test(el.textContent ?? ''))).toBe(true)
})

// --- Day and Week pages ---

const novDays = Array.from({ length: 14 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`)
const novMonth = makeMonth('2026-11', novDays, { price: 2, paidPerKwh: 1.8 })

test('Day: yesterday with a savings figure, one chart and 15-minute prices', async () => {
  window.history.replaceState(null, '', '/?day=2026-11-14')
  mockApi({ ...okRoutes, '/api/period': [200, novMonth], '/api/prices': [200, { day: '2026-11-14', resolution: 'PT15M', prices: [] }] })
  renderApp()
  // 24 kWh × (2 − 1.8) = 4.8 kr
  expect(await screen.findByRole('heading', { name: 'You saved 4.8 kr' })).toBeInTheDocument()
  expect(screen.getByText('Saturday 14 November 2026')).toBeInTheDocument()
  expect(screen.getByText('Monthly contract price (November, so far)')).toBeInTheDocument()
  expect(screen.getAllByTestId('chart')).toHaveLength(1)
  expect(screen.queryByText(en['chart.day.priceFallback'])).not.toBeInTheDocument()
})

test('Day: 15-minute prices failing shows the hourly fallback note', async () => {
  window.history.replaceState(null, '', '/?day=2026-11-14')
  mockApi({ ...okRoutes, '/api/period': [200, novMonth], '/api/prices': [502, { error: 'tibber_unreachable' }] })
  renderApp()
  expect(await screen.findByText(en['chart.day.priceFallback'])).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'You saved 4.8 kr' })).toBeInTheDocument()
})

test('Day: a day without usage shows the empty view', async () => {
  window.history.replaceState(null, '', '/?day=2026-11-14')
  mockApi({ ...okRoutes, '/api/period': [200, makeMonth('2026-11', ['2026-11-01'], { price: 2, paidPerKwh: 1.8 })], '/api/prices': [200, { day: '2026-11-14', resolution: 'PT15M', prices: [] }] })
  renderApp()
  expect(await screen.findByText(en['state.emptyDay'])).toBeInTheDocument()
})

test('Week: October only, one day with data on the clock-change day', async () => {
  window.history.replaceState(null, '', '/?week=2026-W43') // Mon 19 Oct – Sun 25 Oct
  const oct = makeMonth('2026-10', ['2026-10-25'], { price: 1, paidPerKwh: 1.2 })
  mockApi({ ...okRoutes, '/api/period': [200, oct] })
  renderApp()
  // 25 Oct has 25 hours: 25 kWh × (1 − 1.2) = −5.0 kr
  expect(await screen.findByRole('heading', { name: 'Hourly metering cost you 5.0 kr more' })).toBeInTheDocument()
  expect(screen.getByText('Monthly contract price (October)')).toBeInTheDocument()
  expect(screen.queryByText(/so far/)).not.toBeInTheDocument()
  expect(screen.getAllByTestId('chart')).toHaveLength(2)
  expect(screen.getByText('Based on 1 of 7 days')).toBeInTheDocument()
})

test('Week: spanning two months uses each month’s contract price', async () => {
  window.history.replaceState(null, '', '/?week=2026-W44') // Mon 26 Oct – Sun 1 Nov
  const oct = makeMonth('2026-10', ['2026-10-31'], { price: 1, paidPerKwh: 1.1 })
  mockApi({
    ...okRoutes,
    '/api/period': (url) => (url.searchParams.get('month') === '2026-10' ? [200, oct] : [200, novMonth]),
  })
  renderApp()
  // 31 Oct: 24 × (1 − 1.1) = −2.4; 1 Nov: 24 × (2 − 1.8) = 4.8 → saved 2.4 kr
  expect(await screen.findByRole('heading', { name: 'You saved 2.4 kr' })).toBeInTheDocument()
  expect(screen.getByText('Monthly contract price (October, November, so far)')).toBeInTheDocument()
  expect(screen.getByText('Based on 2 of 7 days')).toBeInTheDocument()
})

test('Week: the current week reads "so far"', async () => {
  window.history.replaceState(null, '', '/?week=2026-W46') // Mon 9 Nov – Sun 15 Nov; today is 15 Nov
  mockApi({ ...okRoutes, '/api/period': [200, novMonth] })
  renderApp()
  expect(await screen.findByText('Week 46 so far (9 Nov – 14 Nov)')).toBeInTheDocument()
})
