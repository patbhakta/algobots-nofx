/**
 * Strategy title builder — the single shared formatter for strategy display
 * titles. Every surface composes '{Venue} - {series}{ticker} - {Strategy}'
 * identically from ENGINE-SERVED identity, never from component-local
 * defaults.
 *
 * This module only FORMATS. It never decides what the engine trades:
 *  - `/api/status` serves `title: {venue, series, ticker, name}` (composed by
 *    the engine itself) → `marketPartsFromStatus`.
 *  - `/api/nofx/studio/live` serves decisions whose `event`/`instrument_id`
 *    is a series-slug-prefixed id (e.g. `KXBTC15M-26DEC122000`) →
 *    `marketPartsFromLive`.
 * When the engine states nothing, the parsers return null and the composed
 * title degrades to a shorter honest string — a part is never guessed.
 */

export interface MarketParts {
  /** Canonical venue key, lowercased (e.g. 'kalshi'). */
  venue: string
  /** Underlying ticker, uppercased (e.g. 'BTC'). '' when the engine stated none. */
  ticker: string
  /** Window series, lowercased (e.g. '15m'). '' when the engine stated none. */
  series: string
}

export interface StrategyTitleParts extends MarketParts {
  /** Strategy key or display name (e.g. 'coinflip' | 'Coinflip' | 'patb'). */
  strategy: string
}

// --- Label formatting ---------------------------------------------------------

/** Display labels keyed by lowercased venue key. Pure formatting, not a tradeability claim. */
const VENUE_LABELS: Record<string, string> = {
  kalshi: 'Kalshi',
  polymarket: 'Polymarket',
}

/** Display labels keyed by lowercased strategy key OR lowercased display name (idempotent). */
const STRATEGY_LABELS: Record<string, string> = {
  coinflip: 'Coinflip',
  'coin-flip': 'Coinflip',
  patb: 'PatB Probability',
  'patb probability': 'PatB Probability',
}

function titleCase(s: string): string {
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/** Canonical lowercased venue key ('Kalshi' -> 'kalshi'); '' for empty input. */
export function venueKey(venue: string | null | undefined): string {
  return (venue ?? '').trim().toLowerCase()
}

/**
 * Display name for a venue key or name ('kalshi' | 'Kalshi' -> 'Kalshi').
 * Unknown venues title-case as a pure-formatting fallback. '' for empty input.
 */
export function venueLabel(venue: string | null | undefined): string {
  const key = venueKey(venue)
  if (!key) return ''
  return VENUE_LABELS[key] ?? titleCase(key)
}

/**
 * Display name for a strategy key or name ('coinflip' | 'Coinflip' ->
 * 'Coinflip', 'patb' -> 'PatB Probability'). Unknown strategies display with
 * a capitalized first letter. '' for empty input. Idempotent.
 */
export function strategyLabel(strategy: string | null | undefined): string {
  const k = (strategy ?? '').trim()
  if (!k) return ''
  return STRATEGY_LABELS[k.toLowerCase()] ?? k.charAt(0).toUpperCase() + k.slice(1)
}

/** '{series}{ticker}' segment, e.g. ('15m', 'BTC') -> '15mBTC'. */
export function seriesTicker(series: string, ticker: string): string {
  return `${series.trim().toLowerCase()}${ticker.trim().toUpperCase()}`
}

/** The full composed title: ('kalshi','BTC','15m','coinflip') -> 'Kalshi - 15mBTC - Coinflip'. */
export function strategyTitle(parts: StrategyTitleParts): string {
  return [
    venueLabel(parts.venue),
    seriesTicker(parts.series, parts.ticker),
    strategyLabel(parts.strategy),
  ].join(' - ')
}

/**
 * Partial-safe composition for surfaces whose engine payload may state only
 * some of the parts. Each segment renders only when the engine stated it:
 *   full parts            -> 'Kalshi - 15mBTC - Coinflip'
 *   venue only            -> 'Kalshi - Coinflip'
 *   series+ticker only    -> '15mBTC - Coinflip'
 *   nothing stated        -> 'Coinflip' (or '' with no strategy either)
 * Never substitutes a default venue/series/ticker.
 */
export function composedStrategyTitle(
  market: MarketParts | null | undefined,
  strategy: string | null | undefined
): string {
  const segments: string[] = []
  const venue = venueLabel(market?.venue)
  if (venue) segments.push(venue)
  if (market?.series?.trim() && market?.ticker?.trim()) {
    segments.push(seriesTicker(market.series, market.ticker))
  }
  const name = strategyLabel(strategy)
  if (name) segments.push(name)
  return segments.join(' - ')
}

// --- Engine-payload parsing ---------------------------------------------------

/**
 * Parse a KX series slug served by the engine, e.g.
 * 'KXBTC15M' -> { venue: 'kalshi', ticker: 'BTC', series: '15m' }.
 * Only the KX (Kalshi) series-slug shape is recognised; anything else
 * returns null — callers degrade honestly instead of guessing.
 */
export function partsFromSeriesSlug(slug: string | null | undefined): MarketParts | null {
  const m = /^KX([A-Z]{2,6})(\d+M)$/.exec((slug ?? '').trim().toUpperCase())
  if (!m) return null
  return { venue: 'kalshi', ticker: m[1], series: m[2].toLowerCase() }
}

/** Extract the series slug from an engine instrument id ('KXBTC15M-26DEC122000' -> 'KXBTC15M'). */
export function seriesSlugFromInstrument(instrumentId: string | null | undefined): string | null {
  const m = /^([A-Z]{2,8}\d+M)-/.exec((instrumentId ?? '').trim().toUpperCase())
  return m ? m[1] : null
}

interface StatusTitleLike {
  venue?: unknown
  series?: unknown
  ticker?: unknown
  name?: unknown
}

interface StatusPayloadLike {
  title?: StatusTitleLike | null
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/**
 * Market parts from the live `/api/status` payload's engine-composed
 * `title: {venue, series, ticker, name}`, normalized (venue/series lowercased,
 * ticker uppercased). Null when the engine served no title (or an empty one).
 */
export function marketPartsFromStatus(
  data: StatusPayloadLike | null | undefined
): MarketParts | null {
  const t = data?.title
  if (!t || typeof t !== 'object') return null
  const parts: MarketParts = {
    venue: venueKey(str(t.venue)),
    ticker: str(t.ticker).toUpperCase(),
    series: str(t.series).toLowerCase(),
  }
  if (!parts.venue && !parts.ticker && !parts.series) return null
  return parts
}

interface LiveDecisionLike {
  event?: string
  instrument_id?: string
}

interface LivePayloadLike {
  decisions?: LiveDecisionLike[]
  workers?: Array<Record<string, any>>
  environment?: Record<string, any>
}

/**
 * Market parts from the engine-served studio payload (`/api/nofx/studio/live`):
 * decision instrument ids (newest first), then worker fills/positions, then
 * the environment market-data line (venue only). Null when the payload states
 * none of these — callers must not substitute a default.
 */
export function marketPartsFromLive(
  live: LivePayloadLike | null | undefined
): MarketParts | null {
  if (!live) return null
  const instruments: string[] = []
  for (const d of live.decisions ?? []) {
    const id = d.event || d.instrument_id
    if (id) instruments.push(id)
  }
  for (const w of live.workers ?? []) {
    for (const f of [...(w.fills ?? []), ...(w.positions ?? [])]) {
      const id = f?.instrument || f?.event
      if (typeof id === 'string') instruments.push(id)
    }
  }
  for (const id of instruments) {
    const parts = partsFromSeriesSlug(seriesSlugFromInstrument(id))
    if (parts) return parts
  }
  // environment.market_data states the venue only — a series we cannot
  // prove is never guessed.
  const md = String(live.environment?.market_data ?? '').toLowerCase()
  for (const key of Object.keys(VENUE_LABELS)) {
    if (md.includes(key)) return { venue: key, ticker: '', series: '' }
  }
  return null
}

/** Data-feed preset description for an engine slug, e.g. 'KXBTC15M' -> 'Kalshi BTC 15m up/down'. */
export function seriesFeedDescription(slug: string): string | null {
  const parts = partsFromSeriesSlug(slug)
  if (!parts) return null
  return `${venueLabel(parts.venue)} ${parts.ticker} ${parts.series} up/down`
}
