import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SHA = '142a7da8164433e222dedc0fed0b0e21431459933c6234609630187bf76d786e'

const mockApi = vi.hoisted(() => ({
  createStudioStrategy: vi.fn(),
  compileStudioStrategy: vi.fn(),
  getStudioSnapshots: vi.fn(),
  runStudioBacktest: vi.fn(),
  reviseStudioStrategy: vi.fn(),
  getStudioAccounts: vi.fn(),
  createStudioDeployment: vi.fn(),
}))

vi.mock('../lib/api', () => ({ api: mockApi }))

import { StudioApiError } from '../lib/api/data'
import { NautilusBacktestLab, labDeployGate } from './StrategyStudioPage'

const row = (revision: number, draft: unknown = {}) => ({
  id: 'draft-1234abcd',
  name: 'RSI momentum',
  revision,
  draft: { ...(draft as object), risk: { max_order_value: '500.00', max_daily_loss: '100.00' } },
  artifacts: [],
  backtests: [],
  created_at: '2026-12-08T00:00:00Z',
})

const compiled = (hash: string) => ({
  artifact_hash: hash,
  compiler_version: 'studio-compiler/1',
  source_schema_version: 1,
  implementation: 'condition_dsl.v1',
  strategy_id: 'spec-5678',
  deployable: true,
  nautilus: { instrument_ids: ['KXBTC15M.KALSHI'], params: {}, risk_envelope: {} },
})

const backtest = (hash: string) => ({
  id: 'bt-1',
  artifact: { artifact_hash: hash },
  metrics: {
    intervals: 10080,
    filled: 2,
    blocked: 0,
    starting_equity: '1000.00',
    ending_equity: '997.10',
    pnl: '-2.90',
    fees: '0.00',
    max_drawdown: '4.47',
  },
  equity_curve: [
    { ts: 1793491500, event: '1', equity: '1000.00' },
    { ts: 1793491800, event: '2', equity: '998.00' },
    { ts: 1793492100, event: '3', equity: '997.10' },
  ],
  trades: [
    { event: '1793491800000000000', side: 'BUY', qty: '0.0003', price: '60000.00', fee: '0.00' },
    { event: '1793492100000000000', side: 'SELL', qty: '0.0003', price: '59990.00', fee: '0.00' },
  ],
  dataset: { id: 'binance-btc5m-9011059942ee0cdf', sha256: SHA, rows: 10080, instrument_id: 'KXBTC15M.KALSHI' },
  risk_envelope: {},
  executor: 'NautilusTrader BacktestEngine 2.0.0rc6',
  params: { lane: 'btc5m' },
})

const snapshots = [
  { catalog_path: 'massive-btc15m-9b40c0de2be1b962', dataset: 'massive-btc15m', instrument_id: 'KXBTC15M.KALSHI', event_start: 'a', event_end: 'b', engine_events: 480 },
  { catalog_path: 'binance-btc5m-9011059942ee0cdf', dataset: 'binance-btc5m', instrument_id: 'KXBTC15M.KALSHI', event_start: 'a', event_end: 'b', engine_events: 10080 },
]

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.getStudioAccounts.mockResolvedValue([{ id: 'acc-1', label: 'Demo Paper', mode: 'paper' }])
  mockApi.createStudioStrategy.mockImplementation(async (d: unknown) => row(1, d))
  mockApi.compileStudioStrategy.mockResolvedValue(compiled('hash-rev1'))
  mockApi.getStudioSnapshots.mockResolvedValue(snapshots)
  mockApi.runStudioBacktest.mockResolvedValue(backtest('hash-rev1'))
  mockApi.createStudioDeployment.mockResolvedValue({
    id: 'dep-99887766', status: 'running', symbol: 'KXBTC15M/USD.SIM', max_order_value: '500.00', max_daily_loss: '100.00',
  })
})

const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }))

async function createOn5mBtc() {
  render(<NautilusBacktestLab />)
  // third template = RSI momentum (5m)
  fireEvent.click(screen.getAllByRole('button', { name: 'Use template' })[2])
  fireEvent.change(screen.getByLabelText('Symbol'), { target: { value: 'KXBTC15M.KALSHI' } })
  click(/Create draft and compile/)
  await screen.findByTestId('lab-compile-status')
}

describe('NautilusBacktestLab (ALG-3554 port)', () => {
  it('template -> compile -> backtest on the 5m lane -> fills + provenance -> deploy armed only with evidence', async () => {
    await createOn5mBtc()
    expect(screen.getByTestId('lab-compile-status')).toHaveTextContent('compiled · condition_dsl.v1 · deployable')
    expect(screen.getByTestId('lab-deploy')).toBeDisabled()
    expect(screen.getByTestId('lab-deploy-gate')).toHaveTextContent(/Run a backtest/)

    click(/Run backtest/)
    await screen.findByTestId('lab-fills')
    expect(mockApi.runStudioBacktest).toHaveBeenCalledWith('draft-1234abcd', 'binance-btc5m-9011059942ee0cdf')
    expect(screen.getByTestId('prov-dataset')).toHaveTextContent('binance-btc5m-9011059942ee0cdf')
    expect(screen.getByTestId('prov-sha256')).toHaveTextContent(SHA)
    const rows = within(screen.getByTestId('lab-fills')).getAllByRole('row')
    expect(rows).toHaveLength(3) // header + 2 fills
    expect(rows[1]).toHaveTextContent('BUY')
    expect(screen.getByTestId('lab-deploy')).toBeEnabled()
    expect(screen.getByTestId('lab-deploy-gate')).toHaveTextContent('Compiled + backtest evidence present.')

    fireEvent.click(screen.getByTestId('lab-deploy'))
    await waitFor(() =>
      expect(screen.getByTestId('lab-deploy-gate')).toHaveTextContent('Deployed dep-9988 · running · KXBTC15M/USD.SIM')
    )
    expect(mockApi.createStudioDeployment).toHaveBeenCalledWith({
      strategy_id: 'spec-5678',
      account_id: 'acc-1',
      symbol: 'KXBTC15M/USD.SIM',
      max_order_value: '500.00',
      max_daily_loss: '100.00',
    })
  })

  it('PATCHes a new revision, recompiles it and disarms deploy until it is backtested', async () => {
    await createOn5mBtc()
    click(/Run backtest/)
    await screen.findByTestId('lab-fills')
    expect(screen.getByTestId('lab-deploy')).toBeEnabled()

    click('2 · Edit')
    expect(screen.getByRole('button', { name: /Save revision 2/ })).toBeDisabled() // no edits yet
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: '21' } })
    mockApi.reviseStudioStrategy.mockImplementation(async (_id: string, _rev: number, d: unknown) => row(2, d))
    mockApi.compileStudioStrategy.mockResolvedValue(compiled('hash-rev2'))
    click(/Save revision 2/)

    expect(await screen.findByTestId('lab-notice')).toHaveTextContent('Saved revision 2 and recompiled it.')
    const [id, rev, sent] = mockApi.reviseStudioStrategy.mock.calls[0]
    expect([id, rev]).toEqual(['draft-1234abcd', 1])
    expect(sent.signals.indicators).toEqual([{ kind: 'rsi', period: 21 }])
    expect(mockApi.compileStudioStrategy).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('lab-draft')).toHaveTextContent('rev 2')
    expect(screen.queryByTestId('lab-fills')).toBeNull()
    expect(screen.getByTestId('lab-deploy')).toBeDisabled()
  })

  it('surfaces a stale-revision 409 instead of overwriting', async () => {
    await createOn5mBtc()
    click('2 · Edit')
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: '9' } })
    mockApi.reviseStudioStrategy.mockRejectedValue(
      new StudioApiError('Draft is at revision 2, not 1; reload and retry', 409)
    )
    click(/Save revision 2/)
    expect(await screen.findByTestId('lab-error')).toHaveTextContent(
      'Stale revision (409): Draft is at revision 2, not 1; reload and retry'
    )
  })

  it('reports backtest errors without crashing and keeps deploy disarmed', async () => {
    await createOn5mBtc()
    mockApi.runStudioBacktest.mockRejectedValue(new StudioApiError('snapshot_id: instrument mismatch', 422))
    click(/Run backtest/)
    expect(await screen.findByTestId('lab-error')).toHaveTextContent('snapshot_id: instrument mismatch')
    expect(screen.getByTestId('lab-deploy')).toBeDisabled()
  })
})

describe('labDeployGate', () => {
  const c = compiled('h1')
  const b = backtest('h1')
  it('requires compiled deployable artifact + matching backtest with a dataset hash', () => {
    expect(labDeployGate(null, b, false).ok).toBe(false)
    expect(labDeployGate({ ...c, deployable: false }, b, false).ok).toBe(false)
    expect(labDeployGate({ ...c, strategy_id: undefined }, b, false).ok).toBe(false)
    expect(labDeployGate(c, null, false).ok).toBe(false)
    expect(labDeployGate(c, { ...b, artifact: { artifact_hash: 'h0' } }, false).ok).toBe(false)
    expect(labDeployGate(c, { ...b, dataset: { ...b.dataset, sha256: '' } }, false).ok).toBe(false)
    expect(labDeployGate(c, b, true).ok).toBe(false)
    expect(labDeployGate(c, b, false)).toEqual({ ok: true, reason: 'Compiled + backtest evidence present.' })
  })
})
