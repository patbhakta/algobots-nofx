import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FIELDS,
  FieldError,
  buildDraft,
  deployGate,
  fieldsFromDraft,
  newId,
  ownerField,
  parseDetail,
  pickSnapshot,
  receipt,
  studioApi,
  type BacktestOut,
} from './studioLoop'

const f = (over = {}) => ({ ...DEFAULT_FIELDS, name: 'T', ...over })

describe('buildDraft (mirror of studio_page.build_draft)', () => {
  it('rsi-reversal uses lt/gt with threshold values', () => {
    const d = buildDraft(f())
    expect(d.schema_version).toBe(1)
    expect(d.universe).toEqual({ asset_class: 'prediction', symbols: ['KXBTC15M.KALSHI'], datafeed: 'kalshi' })
    expect(d.signals.indicators).toEqual([{ kind: 'rsi', period: 14 }])
    expect(d.signals.entry.all[0]).toEqual({ left: { indicator: 'rsi', params: { period: 14 } }, op: 'lt', right: { value: 30 } })
    expect(d.signals.exit.all[0].op).toBe('gt')
    expect(d.risk).toEqual({ max_positions: 1, max_order_value: '20', max_daily_loss: '1000' })
  })
  it('rsi-momentum uses crosses_above/crosses_below', () => {
    const d = buildDraft(f({ template: 'rsi-momentum', entry: '50', exit: '50' }))
    expect(d.signals.entry.all[0].op).toBe('crosses_above')
    expect(d.signals.exit.all[0].op).toBe('crosses_below')
  })
  it('sma-trend builds two SMA indicators and a cross', () => {
    const d = buildDraft(f({ template: 'sma-trend', cadence: '15m' }))
    expect(d.signals.cadence).toBe('15m')
    expect(d.signals.indicators).toEqual([{ kind: 'sma', period: 9 }, { kind: 'sma', period: 21 }])
    expect(d.signals.entry.all[0]).toEqual({
      left: { indicator: 'sma', params: { period: 9 } },
      op: 'crosses_above',
      right: { indicator: 'sma', params: { period: 21 } },
    })
  })
  it('raises FieldError at the owning field', () => {
    const cases: Array<[object, string]> = [
      [{ name: '  ' }, 'name'],
      [{ bars: '0' }, 'bars'],
      [{ bars: '1.5' }, 'bars'],
      [{ period: 'x' }, 'period'],
      [{ entry: '' }, 'entry'],
      [{ template: 'sma-trend', fast: '9', slow: '9' }, 'slow'],
      [{ maxOrderValue: '$20' }, 'maxOrderValue'],
      [{ maxDailyLoss: '1.234' }, 'maxDailyLoss'],
    ]
    for (const [over, field] of cases) {
      try {
        buildDraft(f(over))
        throw new Error('expected FieldError for ' + field)
      } catch (e) {
        expect(e).toBeInstanceOf(FieldError)
        expect((e as FieldError).field).toBe(field)
      }
    }
  })
  it('fieldsFromDraft round-trips all three templates', () => {
    for (const t of ['rsi-reversal', 'rsi-momentum', 'sma-trend'] as const) {
      const src = f({ template: t, name: 'X', cadence: '15m', bars: '50', period: '7', entry: '25', exit: '60', fast: '5', slow: '30' })
      const d = buildDraft(src)
      expect(buildDraft(fieldsFromDraft('X', d))).toEqual(d)
    }
  })
})

describe('API error handling', () => {
  it('parses string, StudioError object and pydantic array details', () => {
    expect(parseDetail(409, { detail: 'Draft is at revision 2' }).message).toBe('Draft is at revision 2')
    const se = parseDetail(422, { detail: { field: 'signals.entry', message: 'bad op' } })
    expect(se.fields).toEqual([{ path: 'signals.entry', message: 'bad op' }])
    const pa = parseDetail(422, { detail: [{ loc: ['body', 'risk', 'max_daily_loss'], msg: 'bad money' }] })
    expect(pa.fields[0].path).toBe('body.risk.max_daily_loss')
    expect(pa.message).toContain('bad money')
    expect(parseDetail(502, null).message).toBe('HTTP 502')
  })
  it('maps server paths to builder fields', () => {
    expect(ownerField('body.risk.max_daily_loss', 'rsi-reversal')).toBe('maxDailyLoss')
    expect(ownerField('signals.entry', 'rsi-reversal')).toBe('entry')
    expect(ownerField('signals.entry', 'sma-trend')).toBe('fast')
    expect(ownerField('snapshot_id', 'rsi-reversal')).toBe('backtest')
    expect(ownerField('weird', 'rsi-reversal')).toBe('form')
  })
  it('studioApi throws on !r.ok, survives non-JSON bodies and sends the bearer token', async () => {
    let seen: RequestInit | undefined
    const ok = (async (_u: string, init?: RequestInit) => {
      seen = init
      return new Response('{"a":1}', { status: 200 })
    }) as typeof fetch
    expect(await studioApi(ok, 'tok', '/x', 'POST', { b: 2 })).toEqual({ a: 1 })
    expect((seen?.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    const bad = (async () => new Response('<html>504</html>', { status: 504 })) as typeof fetch
    await expect(studioApi(bad, null, '/x')).rejects.toMatchObject({ status: 504, message: 'HTTP 504' })
  })
})

describe('snapshot lane, receipt and deploy gate', () => {
  const snaps = [
    { snapshot_id: 'massive-btc15m-a', dataset: 'massive-btc15m', event_end: 5 },
    { snapshot_id: 'binance-btc5m-old', dataset: 'binance-btc5m', event_end: 1 },
    { snapshot_id: 'binance-btc5m-9011059942ee0cdf', dataset: 'binance-btc5m', event_end: 9 },
  ]
  it('auto-matches the snapshot to cadence, newest first', () => {
    expect(pickSnapshot(snaps, '5m')?.snapshot_id).toBe('binance-btc5m-9011059942ee0cdf')
    expect(pickSnapshot(snaps, '15m')?.snapshot_id).toBe('massive-btc15m-a')
    expect(pickSnapshot([], '5m')).toBeNull()
  })
  const bt: BacktestOut = {
    id: 'b',
    artifact: { artifact_hash: 'h1' },
    dataset: { snapshot_id: 'binance-btc5m-9011059942ee0cdf', sha256: 'abc' },
  }
  it('receipt needs snapshot id and sha256', () => {
    expect(receipt(bt)).toEqual({ snapshotId: 'binance-btc5m-9011059942ee0cdf', sha256: 'abc' })
    expect(receipt({ id: 'x', dataset: { snapshot_id: 's' } })).toBeNull()
  })
  it('deploy only on compiled deployable artifact + matching evidence', () => {
    const art = { artifact_hash: 'h1', implementation: 'condition_dsl.v1', strategy_id: 's1', deployable: true }
    expect(deployGate(null, bt).ok).toBe(false)
    expect(deployGate({ ...art, deployable: false }, bt).ok).toBe(false)
    expect(deployGate(art, null).ok).toBe(false)
    expect(deployGate({ ...art, artifact_hash: 'h2' }, bt).ok).toBe(false)
    expect(deployGate(art, bt).ok).toBe(true)
  })
  it('newId works without crypto.randomUUID', () => {
    const orig = crypto.randomUUID
    // @ts-expect-error simulate an insecure (http) context
    crypto.randomUUID = undefined
    try {
      expect(newId()).toMatch(/^id-/)
    } finally {
      crypto.randomUUID = orig
    }
  })
})
