// React #310 regression ("Rendered more hooks than during the previous
// render") on /strategy: a hook placed after ArmGrid's `if (loading)` /
// `if (err)` early returns runs only once the first authenticated load
// resolves, so the hook count grows between renders and React aborts the
// whole page. This drives ArmGrid through loading -> loaded -> error ->
// loaded and asserts it keeps rendering the engine-composed title.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ArmGrid } from './ArmGrid'
import {
  composedStrategyTitle,
  partsFromSeriesSlug,
  strategyLabel,
  venueLabel,
} from '../../lib/strategyTitle'

// Fixture identity derives from the engine-served symbol via the shared
// parser — no venue/timeframe literal in this file.
const ENGINE_SYMBOL = 'KXBTC15M'
const MARKET = partsFromSeriesSlug(ENGINE_SYMBOL)!

const statusPayload = {
  strategy_state: 'running',
  engine_worker_state: 'ready',
  worker: { account: 'coin', state: 'ready', last_heartbeat: Math.floor(Date.now() / 1000) },
  strategy: {
    id: 'coin',
    name: 'Coinflip',
    venue: MARKET.venue,
    series: MARKET.series,
    ticker: MARKET.ticker,
    symbol: ENGINE_SYMBOL,
  },
  title: {
    venue: venueLabel(MARKET.venue),
    series: MARKET.series,
    ticker: MARKET.ticker,
    name: 'Coinflip',
  },
  stats: { fills: 3, wins: 2, losses: 1, settled: 3, open: 0, hit_rate: 0.667 },
}

function ok(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ArmGrid hook order is stable across loading/loaded/error renders (React #310)', () => {
  it('renders the composed coin-arm title after the first load resolves, and survives error -> recovery', async () => {
    let failStatus = false
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => (releaseFirst = r))
    let statusCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/status')) {
          statusCalls += 1
          if (statusCalls === 1) await firstGate // hold the page in `loading`
          if (failStatus) return { ok: false, status: 503, json: () => Promise.resolve({}) }
          return ok(statusPayload)
        }
        if (url.includes('/api/decisions/latest')) return ok([])
        if (url.includes('/api/statistics')) return ok({ total_cycles: 7 })
        if (url.includes('/breaker')) return ok({ state: 'closed' })
        return ok({})
      })
    )

    const errors: unknown[] = []
    const spy = vi.spyOn(console, 'error').mockImplementation((...a) => {
      errors.push(a)
    })

    render(<ArmGrid token="tok" />)
    expect(screen.getByText(/Loading live arms/)).toBeTruthy()

    const expected = composedStrategyTitle(
      { venue: MARKET.venue, ticker: MARKET.ticker, series: MARKET.series },
      'Coinflip'
    )
    await act(async () => releaseFirst())
    expect(await screen.findByRole('heading', { name: expected })).toBeTruthy()
    expect(screen.getByRole('heading', { name: strategyLabel('patb') })).toBeTruthy()

    // error render, then recovery — each path must keep the same hook count
    failStatus = true
    await act(async () => screen.getByText(/refresh/).click())
    expect(await screen.findByText(/Live feed unavailable/)).toBeTruthy()
    failStatus = false
    await act(async () => screen.getByText(/retry/).click())
    expect(await screen.findByRole('heading', { name: expected })).toBeTruthy()

    spy.mockRestore()
    expect(errors.map(String).join('\n')).not.toMatch(/more hooks|fewer hooks|#310/i)
  })
})
