import { describe, expect, it } from 'vitest'
import {
  composedStrategyTitle,
  marketPartsFromLive,
  marketPartsFromStatus,
  partsFromSeriesSlug,
  seriesFeedDescription,
  seriesSlugFromInstrument,
  strategyLabel,
  strategyTitle,
  venueLabel,
} from './strategyTitle'

// The REAL /api/status payload shape served by the engine (adapter :8214 ->
// /demo/api/engine/status), trimmed to the fields the formatter reads plus
// neighbours to prove it ignores them.
const LIVE_STATUS = {
  title: { venue: 'Kalshi', series: '15m', ticker: 'BTC', name: 'Coinflip' },
  strategy: {
    id: 'coin',
    name: 'Coinflip',
    venue: 'kalshi',
    series: '15m',
    ticker: 'BTC',
    symbol: 'KXBTC15M',
    scan_interval: '15m',
  },
  paused: false,
  strategy_state: 'running',
  worker: { state: 'ready' },
  stats: { fills: 3, wins: 2, losses: 1, hit_rate: 0.667 },
  last_decision: null,
}

describe('strategyTitle — pure formatter', () => {
  it('1. spec string: kalshi + BTC + 15m + coinflip', () => {
    expect(
      strategyTitle({ venue: 'kalshi', ticker: 'BTC', series: '15m', strategy: 'coinflip' })
    ).toBe('Kalshi - 15mBTC - Coinflip')
  })

  it('2. venue swap: polymarket + BTC + 5m + coinflip', () => {
    expect(
      strategyTitle({ venue: 'polymarket', ticker: 'BTC', series: '5m', strategy: 'coinflip' })
    ).toBe('Polymarket - 5mBTC - Coinflip')
  })

  it('3. strategy swap, ticker constant: kalshi + BTC + 15m + patb', () => {
    expect(
      strategyTitle({ venue: 'kalshi', ticker: 'BTC', series: '15m', strategy: 'patb' })
    ).toBe('Kalshi - 15mBTC - PatB Probability')
  })

  it('4. combined swap: venue + series + strategy together', () => {
    expect(
      strategyTitle({ venue: 'polymarket', ticker: 'BTC', series: '5m', strategy: 'patb' })
    ).toBe('Polymarket - 5mBTC - PatB Probability')
    expect(
      strategyTitle({ venue: 'kalshi', ticker: 'ETH', series: '1h', strategy: 'coinflip' })
    ).toBe('Kalshi - 1hETH - Coinflip')
  })

  it('normalizes case-insensitive keys and display names', () => {
    expect(
      strategyTitle({ venue: 'Kalshi', ticker: 'btc', series: '15M', strategy: 'Coinflip' })
    ).toBe('Kalshi - 15mBTC - Coinflip')
    expect(venueLabel('KALSHI')).toBe('Kalshi')
    expect(venueLabel('polymarket')).toBe('Polymarket')
    expect(strategyLabel('COINFLIP')).toBe('Coinflip')
    expect(strategyLabel('PatB Probability')).toBe('PatB Probability')
    expect(strategyLabel(strategyLabel('patb'))).toBe('PatB Probability')
  })

  it('unknown venues/strategies title-case as pure formatting', () => {
    expect(venueLabel('some exchange')).toBe('Some Exchange')
    expect(strategyLabel('jev')).toBe('Jev')
    expect(venueLabel(null)).toBe('')
    expect(strategyLabel(undefined)).toBe('')
  })
})

describe('composedStrategyTitle — 5. honest degradation', () => {
  it('full parts compose the spec string', () => {
    expect(
      composedStrategyTitle({ venue: 'kalshi', ticker: 'BTC', series: '15m' }, 'coinflip')
    ).toBe('Kalshi - 15mBTC - Coinflip')
  })

  it('venue-only parts never invent ticker/series', () => {
    const t = composedStrategyTitle({ venue: 'kalshi', ticker: '', series: '' }, 'coinflip')
    expect(t).toBe('Kalshi - Coinflip')
    expect(t).not.toMatch(/\d+m/i)
  })

  it('series+ticker without a venue never invents a venue', () => {
    const t = composedStrategyTitle({ venue: '', ticker: 'BTC', series: '15m' }, 'coinflip')
    expect(t).toBe('15mBTC - Coinflip')
    expect(t).not.toMatch(/kalshi|polymarket/i)
  })

  it('ticker without series drops the series-ticker segment entirely', () => {
    expect(composedStrategyTitle({ venue: 'kalshi', ticker: 'BTC', series: '' }, 'patb')).toBe(
      'Kalshi - PatB Probability'
    )
  })

  it('no parts at all degrade to the strategy label only', () => {
    expect(composedStrategyTitle(null, 'coinflip')).toBe('Coinflip')
    expect(composedStrategyTitle(undefined, 'patb')).toBe('PatB Probability')
    expect(composedStrategyTitle(null, null)).toBe('')
  })

  it('missing strategy drops the strategy segment, no guessed name', () => {
    expect(composedStrategyTitle({ venue: 'kalshi', ticker: 'BTC', series: '15m' }, null)).toBe(
      'Kalshi - 15mBTC'
    )
  })
})

describe('6. live parsing — engine-served instrument ids (KX only)', () => {
  it('parses the Kalshi slug from a real decision instrument id', () => {
    expect(seriesSlugFromInstrument('KXBTC15M-26DEC122000')).toBe('KXBTC15M')
    expect(partsFromSeriesSlug('KXBTC15M')).toEqual({
      venue: 'kalshi',
      ticker: 'BTC',
      series: '15m',
    })
  })

  it('PM slugs parse to null — no such feed, honest degrade', () => {
    expect(partsFromSeriesSlug('PMBTC5M')).toBeNull()
    expect(partsFromSeriesSlug(seriesSlugFromInstrument('PMBTC5M-26DEC122000'))).toBeNull()
  })

  it('refuses to invent parts for unknown/empty shapes', () => {
    expect(partsFromSeriesSlug('BTC')).toBeNull()
    expect(partsFromSeriesSlug(null)).toBeNull()
    expect(seriesSlugFromInstrument('BTCUSDT')).toBeNull()
  })

  it('marketPartsFromLive derives parts from the newest decision instrument id', () => {
    expect(
      marketPartsFromLive({
        decisions: [{ event: 'KXBTC15M-26DEC122000' }, { event: 'KXBTC15M-26DEC121945' }],
      })
    ).toEqual({ venue: 'kalshi', ticker: 'BTC', series: '15m' })
  })

  it('marketPartsFromLive falls back to worker fills, then venue-only env line', () => {
    expect(
      marketPartsFromLive({
        decisions: [],
        workers: [{ fills: [{ instrument: 'KXBTC15M-26DEC121945-YES.1' }], positions: [] }],
      })
    ).toEqual({ venue: 'kalshi', ticker: 'BTC', series: '15m' })
    expect(
      marketPartsFromLive({ environment: { market_data: 'live Kalshi public prices' } })
    ).toEqual({ venue: 'kalshi', ticker: '', series: '' })
  })

  it('marketPartsFromLive returns null when the payload states nothing', () => {
    expect(marketPartsFromLive({ decisions: [], workers: [] })).toBeNull()
    expect(marketPartsFromLive(null)).toBeNull()
  })

  it('data-feed descriptions compose from engine slugs only', () => {
    expect(seriesFeedDescription('KXBTC15M')).toBe('Kalshi BTC 15m up/down')
    expect(seriesFeedDescription('VOO')).toBeNull()
  })
})

describe('7. marketPartsFromStatus — the real /api/status payload', () => {
  it('reads the engine-composed title and composes the spec string', () => {
    const parts = marketPartsFromStatus(LIVE_STATUS)
    expect(parts).toEqual({ venue: 'kalshi', ticker: 'BTC', series: '15m' })
    expect(composedStrategyTitle(parts, strategyLabel(LIVE_STATUS.title.name))).toBe(
      'Kalshi - 15mBTC - Coinflip'
    )
  })

  it('returns null when the engine served no title', () => {
    expect(marketPartsFromStatus({})).toBeNull()
    expect(marketPartsFromStatus({ title: null })).toBeNull()
    expect(marketPartsFromStatus({ title: { venue: '', series: '', ticker: '' } })).toBeNull()
    expect(marketPartsFromStatus(null)).toBeNull()
  })

  it('partial engine titles stay partial', () => {
    expect(marketPartsFromStatus({ title: { venue: 'Kalshi' } })).toEqual({
      venue: 'kalshi',
      ticker: '',
      series: '',
    })
  })
})
