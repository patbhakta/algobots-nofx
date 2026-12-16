// t_9243cd53 (pause split B) unit test: the CoinflipStrategyCard's
// Run/Paused render derives from the ENGINE-reported `paused` boolean
// (delivered by pause split A — fresh on the control-plane strategies row
// and the toggle response; /api/status serves it too but behind the
// adapter's 12s cache), never from process liveness. The legacy
// `is_running` flag / live worker heartbeat describe the worker PROCESS —
// the process stays alive ('ready', fresh heartbeat) while the strategy is
// paused, which is exactly the live bug this kills: pause stopped
// decisions at 01:45:28Z Dec 13 yet the UI showed running.
// Repo test law is vitest + React Testing Library.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CoinflipStrategyCard } from './CoinflipStrategyCard'
import {
  composedStrategyTitle,
  marketPartsFromStatus,
  partsFromSeriesSlug,
  venueLabel,
} from '../../lib/strategyTitle'

// Fixture identity derives from the engine-served symbol through the shared
// parser, so this file carries no venue/timeframe literal of its own.
const ENGINE_SYMBOL = 'KXBTC15M'
const MARKET = partsFromSeriesSlug(ENGINE_SYMBOL)!

const NOW_S = Math.floor(Date.now() / 1000)

// A live worker PROCESS: running flag true, 'ready' state, fresh heartbeat.
// The engine word (`paused`) is the ONLY field that says the strategy stopped.
const liveProcess = {
  is_running: true,
  engine_worker_state: 'ready',
  worker: { account: 'coin', state: 'ready', pid: 4242, last_heartbeat: NOW_S },
}

function engineStatusPayload(overrides: Record<string, unknown> = {}) {
  return {
    trader_id: 'coinflip-kxbtc',
    trader_name: `Coinflip (${ENGINE_SYMBOL})`,
    ...liveProcess,
    // the engine-reported truth (split A contract)
    paused: true,
    strategy_state: 'paused',
    strategy: {
      id: 'coin',
      name: 'Coinflip',
      venue: MARKET.venue,
      series: MARKET.series,
      ticker: MARKET.ticker,
      symbol: ENGINE_SYMBOL,
      scan_interval: MARKET.series,
    },
    stats: { fills: 654, wins: 308, losses: 346, hit_rate: 0.4701 },
    last_decision: {
      event: 'KXBTC15M-26DEC130515',
      side: 'up',
      qty: 1,
      status: 'FILLED',
      decided_at: '2026-12-13T10:00:27.122660+00:00',
    },
    title: {
      venue: venueLabel(MARKET.venue),
      series: MARKET.series,
      ticker: MARKET.ticker,
      name: 'Coinflip',
    },
    ...overrides,
  }
}

function statusFetchMock(overrides: Record<string, unknown> = {}) {
  return vi.fn().mockImplementation((url: string) => {
    if (url.includes('/api/decisions/latest')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
    }
    if (url.includes('/api/nofx/strategies')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ strategies: [{ id: 'strat-1', name: 'Coinflip' }] }),
      })
    }
    // ONE data fetch: /api/status — the adapter mouth, engine truth
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve(engineStatusPayload(overrides)),
    })
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('CoinflipStrategyCard renders engine-reported pause state (t_9243cd53)', () => {
  it('shows Paused from the engine `paused` boolean while every process-liveness signal says running', async () => {
    // paused: true (engine actor stopped deciding) BUT is_running: true,
    // worker.state 'ready', fresh heartbeat — the process is alive. The
    // card must show Paused: Start button, no Pause button, engine word.
    const fetchMock = statusFetchMock()
    vi.stubGlobal('fetch', fetchMock)

    render(<CoinflipStrategyCard token="tok" />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /start/i })).toBeTruthy()
    })
    expect(screen.queryByRole('button', { name: /^pause$/i })).toBeNull()
    // Worker tile still reports the PROCESS ('ready' + fresh heartbeat) —
    // the engine's paused boolean flips only the strategy Run/Paused render.
    expect(screen.getByText('ready')).toBeTruthy()
  })

  it('shows Running only when the engine reports paused: false', async () => {
    const fetchMock = statusFetchMock({
      paused: false,
      strategy_state: 'running',
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<CoinflipStrategyCard token="tok" />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^pause$/i })).toBeTruthy()
    })
    expect(screen.queryByRole('button', { name: /start/i })).toBeNull()
  })

  it('boolean wins over the strategy_state string when the engine serves both', async () => {
    // split A contract edge: paused: false delivered while the string field
    // lags (still 'paused') — the boolean is the engine's authoritative word.
    const fetchMock = statusFetchMock({
      paused: false,
      strategy_state: 'paused',
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<CoinflipStrategyCard token="tok" />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^pause$/i })).toBeTruthy()
    })
  })

  it('falls back to the engine strategy_state string when the boolean is absent (older engine build)', async () => {
    const fetchMock = statusFetchMock({
      paused: undefined,
      strategy_state: 'running',
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<CoinflipStrategyCard token="tok" />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^pause$/i })).toBeTruthy()
    })
  })

  it('re-reads the engine word right after the toggle command — one fetch away, not one poll', async () => {
    // first fetch: running. After the deactivate POST the engine already
    // reports paused: true — the card refetches at once and flips.
    const running = engineStatusPayload({ paused: false, strategy_state: 'running' })
    const paused = engineStatusPayload()
    let statusCalls = 0
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/api/nofx/strategies') && !init?.method) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ strategies: [{ id: 'strat-1', name: 'Coinflip' }] }),
        })
      }
      if (url.includes('/api/nofx/strategies') && init?.method === 'POST') {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) })
      }
      if (url.includes('/api/decisions/latest')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
      }
      if (url.includes('/api/status')) {
        statusCalls += 1
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(statusCalls === 1 ? running : paused),
        })
      }
      return Promise.reject(new Error(`unexpected fetch: ${url}`))
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<CoinflipStrategyCard token="tok" />)

    const pauseBtn = await screen.findByRole('button', { name: /^pause$/i })
    fireEvent.click(pauseBtn)

    // the engine mouth already reports paused on the immediate refetch
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /start/i })).toBeTruthy()
    })
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/status')).length)
      .toBeGreaterThanOrEqual(2)
  })

  it('polls the engine at a 5s cadence — a pause triggered outside the card is on screen within 5s', async () => {
    // no toggle: the engine flips paused on its own (e.g. paused from the
    // control plane elsewhere). The card's poll must pick it up within 5s.
    const running = engineStatusPayload({ paused: false, strategy_state: 'running' })
    const paused = engineStatusPayload()
    let statusCalls = 0
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/decisions/latest')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
      }
      if (url.includes('/api/nofx/strategies')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ strategies: [{ id: 'strat-1', name: 'Coinflip' }] }),
        })
      }
      statusCalls += 1
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve(statusCalls === 1 ? running : paused),
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()

    render(<CoinflipStrategyCard token="tok" />)

    // initial load: Running
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByRole('button', { name: /^pause$/i })).toBeTruthy()
    expect(statusCalls).toBe(1)

    // engine pauses on its own — one 5s poll later the card shows Paused
    await vi.advanceTimersByTimeAsync(5000)
    expect(statusCalls).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('button', { name: /start/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^pause$/i })).toBeNull()
  })

  it('the fresh control-plane row outranks a stale cached /api/status (12s adapter cache)', async () => {
    // Live defect found during the 5s verification: /api/status is cached
    // ~12s on the adapter, so right after a resume it still says
    // paused: true while the control-plane row already says paused: false.
    // The fresh row must win or the card shows Paused for up to ~16s.
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/decisions/latest')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
      }
      if (url.includes('/api/nofx/strategies')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              strategies: [{ id: 'strat-1', name: 'Coinflip', paused: false }],
            }),
        })
      }
      // stale adapter-mouth cache: still says paused (pre-resume)
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve(engineStatusPayload()),
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<CoinflipStrategyCard token="tok" />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^pause$/i })).toBeTruthy()
    })
  })

  it('renders the toggle response paused immediately — before the post-toggle refetch lands', async () => {
    // The engine word arrives with the POST response itself; the card must
    // not wait for the refetch (or a 5s poll) to show it. Mount resolves
    // normally (Running); the post-toggle refetch hangs so ONLY the
    // response can have driven the Start render.
    let statusCalls = 0
    const resolvingMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/api/nofx/strategies') && init?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ id: 'strat-1', paused: true }),
        })
      }
      if (url.includes('/api/nofx/strategies')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              strategies: [{ id: 'strat-1', name: 'Coinflip', paused: false }],
            }),
        })
      }
      if (url.includes('/api/decisions/latest')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
      }
      statusCalls += 1
      if (statusCalls === 1) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve(engineStatusPayload({ paused: false, strategy_state: 'running' })),
        })
      }
      // post-toggle refetch: engine truth (paused) — arrives LATE
      return new Promise(() => {})
    })
    vi.stubGlobal('fetch', resolvingMock)

    render(<CoinflipStrategyCard token="tok" />)

    const pauseBtn = await screen.findByRole('button', { name: /^pause$/i })
    fireEvent.click(pauseBtn)

    // the response's paused: true renders Start without the refetch
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /start/i })).toBeTruthy()
    })
  })
})

describe('CoinflipStrategyCard title is formatted from the engine-served /api/status title', () => {
  it('renders the composed title, venue subtitle and read-only engine series', async () => {
    vi.stubGlobal('fetch', statusFetchMock())
    const payload = engineStatusPayload()
    const expected = composedStrategyTitle(marketPartsFromStatus(payload), 'Coinflip')
    // sanity: the full three-segment form, not a degraded one
    expect(expected.split(' - ')).toHaveLength(3)

    render(<CoinflipStrategyCard token="tok" />)

    expect(await screen.findByRole('heading', { name: expected })).toBeTruthy()
    expect(screen.getByText(new RegExp(`real ${venueLabel(MARKET.venue)} prices`))).toBeTruthy()

    // the series control is a read-only engine value, not a dead <select>
    fireEvent.click(screen.getAllByRole('button')[0])
    expect(screen.getByText(MARKET.series)).toBeTruthy()
    expect(screen.getAllByRole('combobox')).toHaveLength(2) // contracts + window timing only
  })

  it('degrades honestly when the engine serves no title — no guessed venue/series', async () => {
    vi.stubGlobal('fetch', statusFetchMock({ title: undefined }))

    render(<CoinflipStrategyCard token="tok" />)

    expect(await screen.findByRole('heading', { name: 'Coinflip' })).toBeTruthy()
    expect(screen.getByText(/real market prices/)).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button')[0])
    expect(screen.queryByText('Series')).toBeNull()
  })
})
