import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../../contexts/LanguageContext'
import type { PositionHistoryResponse } from '../../types'
import type { HistoricalPosition, TraderStats } from '../../types'
import { PositionHistory } from './PositionHistory'

/**
 * Cold test, wiring law t_753371df: the fee and P&L the UI shows are the
 * engine's fill-record values rendered verbatim — the frontend computes
 * nothing.
 *
 * Known fill is the live engine fill KXBTC15M-26DEC130445: qty 20 @ 0.49,
 * stake 9.80, engine-charged Kalshi taker fee 0.35 (0.07 * 20 * 0.49 * 0.51 =
 * 0.34986 → ceil to the cent), realized P&L -10.15.
 */
const KNOWN_FILL: HistoricalPosition = {
  id: 1,
  trader_id: 'coinflip-kxbtc',
  exchange_id: 'kalshi-paper',
  exchange_type: 'prediction',
  symbol: 'KXBTC15M-26DEC130445',
  side: 'long',
  quantity: 20,
  entry_quantity: 20,
  entry_price: 0.49,
  entry_order_id: 'engine',
  entry_time: Date.parse('2026-12-13T09:30:35.115Z'),
  exit_price: 0,
  exit_order_id: 'engine',
  exit_time: Date.parse('2026-12-13T09:45:20.877Z'),
  realized_pnl: -10.15,
  fee: 0.35,
  leverage: 1,
  status: 'closed',
  close_reason: 'expiry',
  created_at: '2026-12-13T09:30:35Z',
  updated_at: '2026-12-13T09:45:20Z',
}

const KNOWN_STATS: TraderStats = {
  total_trades: 684,
  win_trades: 321,
  loss_trades: 363,
  win_rate: 46.93,
  profit_factor: 0.82,
  sharpe_ratio: 0.1,
  // engine truth: total_pnl IS net (fees already included); the engine also
  // serves net_pnl/gross_pnl verbatim so the UI never derives either.
  total_pnl: -656.91,
  total_fee: 234.89,
  net_pnl: -656.91,
  avg_win: 9.39,
  avg_loss: -10.11,
  max_drawdown_pct: 12.5,
}

const response: PositionHistoryResponse = {
  positions: [KNOWN_FILL],
  stats: KNOWN_STATS,
  symbol_stats: [],
  direction_stats: [],
}

const mocks = vi.hoisted(() => ({ history: vi.fn() }))
vi.mock('../../lib/api', () => ({
  api: { getPositionHistory: mocks.history },
}))

describe('PositionHistory — engine-computed fees + P&L rendered verbatim', () => {
  beforeEach(() => {
    mocks.history.mockResolvedValue(response)
  })
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('renders the known fill fee 0.35 exactly as the engine recorded it', async () => {
    render(
      <LanguageProvider>
        <PositionHistory traderId="coinflip-kxbtc" />
      </LanguageProvider>
    )
    await waitFor(() => {
      expect(mocks.history).toHaveBeenCalledWith('coinflip-kxbtc', 200, true)
    })
    const fees = await screen.findAllByText('-0.35')
    expect(fees.length).toBeGreaterThanOrEqual(1)
  })

  it('renders Net P&L from the engine net_pnl — never total_pnl - total_fee', async () => {
    render(
      <LanguageProvider>
        <PositionHistory traderId="coinflip-kxbtc" />
      </LanguageProvider>
    )
    // engine net_pnl is -656.91; the old UI-side derivation
    // (total_pnl - total_fee = -656.91 - 234.89 = -891.80) must never appear.
    await screen.findAllByText('-656.91')
    expect(screen.queryByText('-891.80')).toBeNull()
  })
})
