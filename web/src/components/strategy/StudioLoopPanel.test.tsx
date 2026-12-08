import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StudioLoopPanel } from './StudioLoopPanel'

type Call = { url: string; method: string; body: unknown }

const SHA = '142a7da8164433e222dedc0fed0b0e21431459933c6234609630187bf76d786e'

function makeServer(overrides: Record<string, (body: unknown) => [number, unknown]> = {}) {
  const calls: Call[] = []
  let draft: Record<string, unknown> | null = null
  const routes: Record<string, (body: unknown) => [number, unknown]> = {
    'GET /api/studio/strategies': () => [200, { strategies: draft ? [draft] : [] }],
    'GET /api/accounts': () => [200, [{ id: 'acc-1', label: 'Demo Paper', mode: 'paper' }]],
    'POST /api/studio/strategies': (b) => {
      draft = { id: 'd-1', name: (b as { name: string }).name, revision: 1, draft: b, artifacts: [], evidence: [] }
      return [201, draft]
    },
    'PATCH /api/studio/strategies/d-1': (b) => {
      const p = b as { revision: number; draft: { name: string } }
      draft = { ...draft!, revision: p.revision + 1, draft: p.draft, name: p.draft.name }
      return [200, draft]
    },
    'POST /api/studio/strategies/d-1/compile': () => [
      201,
      { artifact_hash: 'h'.repeat(64), implementation: 'condition_dsl.v1', strategy_id: 'strat-123456', deployable: true, draft_revision: 1 },
    ],
    'GET /api/studio/strategies/d-1/snapshots': () => [
      200,
      {
        snapshots: [
          { snapshot_id: 'massive-btc15m-9b40c0de2be1b962', dataset: 'massive-btc15m', row_count: 480, event_end: 2 },
          { snapshot_id: 'binance-btc5m-9011059942ee0cdf', dataset: 'binance-btc5m', row_count: 10080, event_end: 2 },
        ],
      },
    ],
    'POST /api/studio/strategies/d-1/backtest': () => [
      201,
      {
        id: 'bt-1',
        artifact: { artifact_hash: 'h'.repeat(64), strategy_id: 'strat-123456' },
        dataset: { snapshot_id: 'binance-btc5m-9011059942ee0cdf', sha256: SHA, rows: 10080, instrument_id: 'KXBTC15M.KALSHI' },
        executor: 'NautilusTrader BacktestEngine 2.0.0rc6',
        metrics: { starting_equity: '1000.00', ending_equity: '997.10', pnl: '-2.90', filled: 2, max_drawdown: '4.00' },
        equity_curve: [
          { ts: 1793491500, equity: '1000.00' },
          { ts: 1793491800, equity: '998.00' },
          { ts: 1793492100, equity: '997.10' },
        ],
        trades: [
          { event: '1793491800000000000', side: 'BUY', qty: '0.0003', price: '60000', fee: '0.00' },
          { event: '1793492100000000000', side: 'SELL', qty: '0.0003', price: '59990', fee: '0.00' },
        ],
      },
    ],
    'POST /api/deployments': () => [201, { id: 'dep-12345678', status: 'running', symbol: 'KXBTC15M/USD.SIM', max_order_value: '20', max_daily_loss: '1000' }],
    ...overrides,
  }
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method || 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url, method, body })
    const h = routes[`${method} ${url}`]
    if (!h) return new Response(JSON.stringify({ detail: 'Not Found' }), { status: 404 })
    const [status, json] = h(body)
    return new Response(JSON.stringify(json), { status })
  }) as typeof fetch
  return { calls, fetcher }
}

const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))

describe('StudioLoopPanel', () => {
  it('runs the full loop: template -> create -> compile -> backtest (5m lane) -> receipt -> deploy', async () => {
    const { calls, fetcher } = makeServer()
    render(<StudioLoopPanel token="tok" fetcher={fetcher} />)
    fireEvent.click(screen.getByLabelText('SMA trend cross'))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Pat SMA Trend 5m' } })
    expect(screen.getByRole('button', { name: /Compile/ })).toBeDisabled()
    expect(screen.getByTestId('deploy-btn')).toBeDisabled()

    click(/Create draft/)
    await screen.findByText(/Created “Pat SMA Trend 5m”/)
    const post = calls.find((c) => c.method === 'POST' && c.url === '/api/studio/strategies')!
    expect((post.body as { signals: { indicators: unknown[] } }).signals.indicators).toEqual([
      { kind: 'sma', period: 9 },
      { kind: 'sma', period: 21 },
    ])
    expect(screen.getByRole('button', { name: /Run backtest/ })).toBeDisabled()

    click(/^Compile$/)
    await waitFor(() => expect(screen.getByTestId('compile-status')).toHaveTextContent(/Compiled · condition_dsl.v1/))
    expect(screen.getByTestId('deploy-gate')).toHaveTextContent(/Run a backtest/)

    click(/Run backtest/)
    await screen.findByTestId('dataset-receipt')
    const bt = calls.find((c) => c.url.endsWith('/backtest'))!
    expect(bt.body).toEqual({ snapshot_id: 'binance-btc5m-9011059942ee0cdf' })
    expect(screen.getByTestId('receipt-snapshot')).toHaveTextContent('binance-btc5m-9011059942ee0cdf')
    expect(screen.getByTestId('receipt-sha')).toHaveTextContent(SHA)
    expect(screen.getByTestId('metric-starting-equity')).toHaveTextContent('1000.00')
    expect(screen.getByTestId('metric-ending-equity')).toHaveTextContent('997.10')
    expect(screen.getByTestId('fills-body').querySelectorAll('tr')).toHaveLength(2)
    expect(screen.getByTestId('equity-chart')).toBeInTheDocument()

    expect(screen.getByTestId('deploy-btn')).toBeEnabled()
    fireEvent.click(screen.getByTestId('deploy-btn'))
    await waitFor(() => expect(screen.getByTestId('deploy-gate')).toHaveTextContent(/Deployed dep-1234 · running/))
    const dep = calls.find((c) => c.url === '/api/deployments')!
    expect(dep.body).toMatchObject({ strategy_id: 'strat-123456', account_id: 'acc-1', max_order_value: '20' })
    expect(calls.every((c) => c.url.startsWith('/api/'))).toBe(true)
  })

  it('15m drafts pick the massive-btc15m snapshot', async () => {
    const { calls, fetcher } = makeServer()
    render(<StudioLoopPanel token="tok" fetcher={fetcher} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'R15' } })
    fireEvent.change(screen.getByLabelText('Cadence (snapshot lane)'), { target: { value: '15m' } })
    click(/Create draft/)
    await screen.findByText(/Created/)
    click(/^Compile$/)
    await screen.findByText(/Compiled ·/)
    click(/Run backtest/)
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/backtest'))).toBe(true))
    expect(calls.find((c) => c.url.endsWith('/backtest'))!.body).toEqual({ snapshot_id: 'massive-btc15m-9b40c0de2be1b962' })
  })

  it('client-side validation lands at the owning field and sends nothing', async () => {
    const { calls, fetcher } = makeServer()
    render(<StudioLoopPanel token="tok" fetcher={fetcher} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } })
    fireEvent.change(screen.getByLabelText('Max daily loss (USD)'), { target: { value: 'lots' } })
    click(/Create draft/)
    expect(await screen.findByTestId('err-maxDailyLoss')).toHaveTextContent(/plain USD amount/)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('server StudioError and pydantic detail arrays surface at the owning field', async () => {
    const { fetcher } = makeServer({
      'POST /api/studio/strategies': () => [422, { detail: { field: 'signals.entry', message: 'threshold out of range' } }],
    })
    render(<StudioLoopPanel token="tok" fetcher={fetcher} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } })
    click(/Create draft/)
    expect(await screen.findByTestId('err-entry')).toHaveTextContent('threshold out of range')

    const two = makeServer({
      'POST /api/studio/strategies': () => [422, { detail: [{ loc: ['body', 'risk', 'max_order_value'], msg: 'too big' }] }],
    })
    render(<StudioLoopPanel token="tok" fetcher={two.fetcher} />)
    fireEvent.change(screen.getAllByLabelText('Name')[1], { target: { value: 'Y' } })
    fireEvent.click(screen.getAllByRole('button', { name: /Create draft/ })[1])
    expect(await screen.findByTestId('err-maxOrderValue')).toHaveTextContent('too big')
  })

  it('compile errors surface, backtest with no lane snapshot errors, and deploy stays gated', async () => {
    const { fetcher } = makeServer({
      'GET /api/studio/strategies/d-1/snapshots': () => [200, { snapshots: [] }],
    })
    render(<StudioLoopPanel token="tok" fetcher={fetcher} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } })
    click(/Create draft/)
    await screen.findByText(/Created/)
    click(/^Compile$/)
    await screen.findByText(/Compiled ·/)
    click(/Run backtest/)
    expect(await screen.findByTestId('err-backtest')).toHaveTextContent(/no binance-btc5m snapshot/)
    expect(screen.getByTestId('deploy-btn')).toBeDisabled()
  })

  it('backtest gateway timeout (non-JSON 504) is reported, not a crash', async () => {
    const { fetcher } = makeServer({
      'POST /api/studio/strategies/d-1/backtest': () => [504, null],
    })
    render(<StudioLoopPanel token="tok" fetcher={fetcher} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } })
    click(/Create draft/)
    await screen.findByText(/Created/)
    click(/^Compile$/)
    await screen.findByText(/Compiled ·/)
    click(/Run backtest/)
    expect(await screen.findByText(/Backtest failed: HTTP 504/)).toBeInTheDocument()
  })

  it('editing a saved draft PATCHes the revision and clears stale compile/evidence', async () => {
    const { calls, fetcher } = makeServer()
    render(<StudioLoopPanel token="tok" fetcher={fetcher} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'X' } })
    click(/Create draft/)
    await screen.findByText(/Created/)
    click(/^Compile$/)
    await screen.findByText(/Compiled ·/)
    fireEvent.change(screen.getByLabelText('RSI period'), { target: { value: '21' } })
    expect(screen.getByTestId('compile-status')).toHaveTextContent(/Save your edits/)
    expect(screen.getByRole('button', { name: /Run backtest/ })).toBeDisabled()
    click(/Save revision 2/)
    await screen.findByText(/Saved “X” at revision 2/)
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.body).toMatchObject({ revision: 1 })
    expect(screen.getByTestId('compile-status')).toHaveTextContent(/Revision 2 not compiled yet/)
  })
})
