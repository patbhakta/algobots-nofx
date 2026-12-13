// t_d7c62f3e honest pause (unit test): the strategy card's Run/Paused state
// derives from the ENGINE-reported field (`strategy_state` served by the
// adapter mouth from /demo/api/engine/status), never from process
// liveness. The legacy `is_running` flag (worker process alive) is served
// alongside it — when the two disagree, the engine's word wins. This is
// exactly the live bug the card kills: worker process alive after pause,
// UI still green.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CoinflipStrategyCard } from './CoinflipStrategyCard'

const NOW_S = Math.floor(Date.now() / 1000)

function engineStatusPayload(overrides: Record<string, unknown> = {}) {
  return {
    trader_id: 'coinflip-kxbtc',
    trader_name: 'Coinflip (KXBTC 15m)',
    // legacy liveness-style field: the worker PROCESS is alive
    is_running: true,
    // the engine-reported truth
    strategy_state: 'paused',
    engine_worker_state: 'paused',
    worker: { account: 'coin', state: 'paused', pid: 4242, last_heartbeat: NOW_S },
    strategy: {
      id: 'coin',
      name: 'Coinflip',
      venue: 'kalshi',
      series: '15m',
      ticker: 'BTC',
      symbol: 'KXBTC15M',
      scan_interval: '15m',
    },
    stats: { fills: 654, wins: 308, losses: 346, hit_rate: 0.4701 },
    last_decision: {
      event: 'KXBTC15M-26DEC130515',
      side: 'up',
      qty: 1,
      status: 'FILLED',
      decided_at: '2026-12-13T10:00:27.122660+00:00',
    },
    title: { venue: 'Kalshi', series: '15m', ticker: 'BTC', name: 'Coinflip' },
    ...overrides,
  }
}

function statusFetchMock(overrides: Record<string, unknown> = {}) {
  return vi.fn().mockImplementation((url: string) => {
    if (url.includes('/api/decisions/latest')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve([]),
      })
    }
    if (url.includes('/api/nofx/strategies')) {
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({ strategies: [{ id: 'strat-1', name: 'Coinflip' }] }),
      })
    }
    // ONE data fetch: /api/status — the adapter mouth, engine truth
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve(engineStatusPayload(overrides)),
    })
  })
}

afterEach(cleanup)

describe('CoinflipStrategyCard honest pause (t_d7c62f3e)', () => {
  it('shows Paused from engine strategy_state even while the process-liveness flag says running', async () => {
    const fetchMock = statusFetchMock()
    vi.stubGlobal('fetch', fetchMock)

    render(<CoinflipStrategyCard token="tok" />)

    // is_running: true (process alive) BUT strategy_state: 'paused'
    // (the engine actor stopped deciding) -> the card must show Paused:
    // the Start button (not Pause) and the engine worker state 'paused'.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /start/i })).toBeTruthy()
    })
    expect(screen.queryByRole('button', { name: /^pause$/i })).toBeNull()
    expect(screen.getByText('paused')).toBeTruthy() // Worker tile: engine word
  })

  it('shows Running only when the engine says running', async () => {
    const fetchMock = statusFetchMock({
      strategy_state: 'running',
      engine_worker_state: 'ready',
      worker: { account: 'coin', state: 'ready', pid: 4242, last_heartbeat: NOW_S },
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<CoinflipStrategyCard token="tok" />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^pause$/i })).toBeTruthy()
    })
    expect(screen.getByText('ready')).toBeTruthy()
  })

  it('re-reads the engine word right after the toggle command — the flip is one fetch away, not one 15s poll', async () => {
    // first fetch: running. After the deactivate POST: the engine's status
    // endpoint already reports paused (the durable pause intent flips it
    // immediately) — the card refetches at once and flips within seconds.
    const running = engineStatusPayload({
      strategy_state: 'running',
      engine_worker_state: 'ready',
      worker: { account: 'coin', state: 'ready', pid: 4242, last_heartbeat: NOW_S },
    })
    const paused = engineStatusPayload()
    let statusCalls = 0
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/api/nofx/strategies') && !init?.method) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({ strategies: [{ id: 'strat-1', name: 'Coinflip' }] }),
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

    const user = { click: (el: HTMLElement) => fireEvent.click(el) }
    render(<CoinflipStrategyCard token="tok" />)

    const pauseBtn = await screen.findByRole('button', { name: /^pause$/i })
    await user.click(pauseBtn)

    // the engine mouth already reports paused on the immediate refetch
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /start/i })).toBeTruthy()
    })
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/status')).length)
      .toBeGreaterThanOrEqual(2)
  })
})
