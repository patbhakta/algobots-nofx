import type {
  SystemStatus,
  AccountInfo,
  Position,
  DecisionRecord,
  Statistics,
  TraderFullStats,
  CompetitionData,
  PositionHistoryResponse,
} from '../../types'
import { API_BASE, httpClient } from './helpers'
import type { ApiResponse } from '../httpClient'

export interface Kline {
  openTime: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  closeTime: number
}

// Vergex net-flow market ranking (GET /api/vergex/flow-markets). Numeric fields
// arrive as strings from the upstream API.
export interface FlowMarketItem {
  key: string
  marketType: string
  symbol: string
  netFlow: string
  buyNotional: string
  sellNotional: string
  trades: number
  latestPrice: string
}
export interface FlowMarketsResponse {
  data?: {
    by?: string
    window?: string
    inflow?: FlowMarketItem[]
    outflow?: FlowMarketItem[]
  }
}

// Normalized Vergex direction-change leaderboard item.
export interface SignalRankItem {
  rank: number
  symbol: string
  market_type: string
  bias: string // "bullish" | "bearish" | "neutral"
  score: number
  category?: string
}
export interface SignalRankingResponse {
  items?: SignalRankItem[]
}

export interface MarketSymbol {
  symbol: string
  display?: string
  name: string
  category: 'crypto' | 'stock' | 'forex' | 'commodity' | 'index' | string
  exchange?: string
  volume_24h?: number
  mark_price?: number
  change_24h_pct?: number
  prev_day_price?: number
  maxLeverage?: number
  sz_decimals?: number
}

export interface SymbolListResponse {
  exchange: string
  symbols: MarketSymbol[]
  count: number
}

export interface VergexSignalItem {
  rank?: number
  symbol: string
  market_type?: string
  bias?: string
  confidence?: number
  score?: number
  category?: string
}

export interface VergexSignalRankingResponse {
  items: VergexSignalItem[]
}

export interface VergexDirectionLeaderboardItem {
  market?: { marketType?: string; marketId?: string; symbol?: string }
  symbol: string
  bias: string
  directionScore: number
  bullishCount: number
  bearishCount: number
  neutralCount: number
  factorDirections?: Record<string, string>
  markPrice: number
  rank: number
  oiRank: number
  factorAsOf?: number
}

export interface VergexDirectionLeaderboardResponse {
  band: number
  universeSize: number
  rankBy: string
  asOf: number
  items: VergexDirectionLeaderboardItem[]
}

export interface VergexDirectionCurrentResponse {
  source?: string
  symbol: string
  direction: string
  new_bias?: string
  stable_since_at?: number
  effective_at?: number
  confirmed_at?: number
  mark_price?: number
  reason?: Record<string, string>
  factor_as_of?: number
  latest_reversal?: VergexDirectionHistoryItem | null
  readiness?: {
    generation?: number
    cutoff_at?: number
    watermark_at?: number
    symbol_count?: number
  }
}

export interface VergexDirectionHistoryItem {
  symbol: string
  prev_bias?: string
  new_bias?: string
  mark_price?: number
  occurred_at?: number
  effective_at?: number
  is_reversal?: boolean
  confirmed_at?: number
  reason?: Record<string, string>
  prev_reason?: Record<string, string> | null
  next_mark_price?: number | null
  next_occurred_at?: number | null
  next_effective_at?: number | null
}

export interface VergexDirectionHistoryResponse {
  items: VergexDirectionHistoryItem[]
  pagination?: {
    current_page: number
    page_size: number
    total_pages: number
    total_items: number
  }
}

export interface VergexDetailRequest {
  marketType: string
  symbol: string
  chain?: string
  liqBand?: string
}

export interface VergexHeatmapBin {
  px?: number
  bucketStartPrice?: number
  bucketEndPrice?: number
  longCost?: number
  shortCost?: number
  longLiq?: number
  shortLiq?: number
}

export interface VergexHeatmapData {
  market?: {
    chain?: string
    marketType?: string
    marketId?: string
    symbol?: string
    displayName?: string
    isActive?: boolean
  }
  markPrice?: number
  binStep?: number
  costAddrs?: number
  liqAddrs?: number
  bins?: VergexHeatmapBin[]
  cost?: {
    state?: string
    reason?: string
    totalPositions?: number
    includedPositions?: number
    excludedPositions?: number
    weightSource?: string
  }
  liquidation?: {
    state?: string
    reason?: string
  }
}

export interface VergexHeatmapResponse {
  data?: VergexHeatmapData
  meta?: unknown
}

// ── Vergex holder win-rate matrix (GET /api/vergex/holder-winrate-map) ──
// Numeric notional fields arrive as strings from the upstream API.
export interface VergexWinrateSide {
  count: number
  notional: string
}
export interface VergexWinrateCell {
  row: number
  column: number
  long: VergexWinrateSide
  short: VergexWinrateSide
}
export interface VergexWinrateBucket {
  count: number
  notional: string
}
export interface VergexWinrateMapData {
  snapshotId?: string
  asOf?: string
  positionsAsOf?: string
  priceAsOf?: string
  historyMode?: string
  staleHistoryCount?: number
  coverage?: string
  markPrice?: string
  priceSource?: string
  metricVersion?: string
  minRoundTrips?: number
  total?: VergexWinrateBucket
  included?: VergexWinrateBucket
  excluded?: Record<string, VergexWinrateBucket>
  viewport?: {
    winMin: number
    winMax: number
    costMin: number
    costMax: number
  }
  winBins?: number
  costBins?: number
  costRange?: [string, string]
  cells?: VergexWinrateCell[]
  water?: {
    long?: VergexWinrateWaterSide
    short?: VergexWinrateWaterSide
  }
}
export interface VergexWinrateWaterSide {
  aboveWater?: VergexWinrateBucket & { largestNotional?: string }
  belowWater?: VergexWinrateBucket
  atCost?: VergexWinrateBucket
}
export interface VergexWinrateMapResponse {
  data?: VergexWinrateMapData
  meta?: unknown
}

// ── Address drilldown (GET /api/v1/vergex/holder-winrate-map/holders) ──
export interface VergexWinrateHolder {
  address: string
  side: string
  size: string
  entryPrice: string
  notional: string
  costRatio: string
  winRate: string
  roundTrips: number
  historyAsOf?: string
  historyStale?: boolean
}
export interface VergexWinrateHoldersResponse {
  data?: {
    snapshotId?: string
    minRoundTrips?: number
    total?: number
    nextOffset?: number | null
    items?: VergexWinrateHolder[]
  }
  meta?: unknown
}

export interface VergexWinrateRequest {
  marketType: string
  symbol: string
  chain?: string
  winMin?: number
  winMax?: number
  costMin?: number
  costMax?: number
  minRoundTrips?: number
}

export interface VergexWinrateHoldersRequest extends VergexWinrateRequest {
  snapshotId: string
  row: number
  rowEnd: number
  column: number
  columnEnd: number
  side?: 'long' | 'short'
  offset?: number
  limit?: number
}

function vergexWinrateQuery(params: VergexWinrateRequest) {
  const query = new URLSearchParams()
  query.set('marketType', params.marketType)
  query.set('symbol', params.symbol)
  query.set('chain', params.chain || 'mainnet')
  if (params.winMin != null) query.set('winMin', String(params.winMin))
  if (params.winMax != null) query.set('winMax', String(params.winMax))
  if (params.costMin != null) query.set('costMin', String(params.costMin))
  if (params.costMax != null) query.set('costMax', String(params.costMax))
  if (params.minRoundTrips && params.minRoundTrips > 1)
    query.set('minRoundTrips', String(params.minRoundTrips))
  return query
}

function vergexDetailQuery(params: VergexDetailRequest) {
  const query = new URLSearchParams()
  query.set('marketType', params.marketType)
  query.set('symbol', params.symbol)
  query.set('chain', params.chain || 'mainnet')
  query.set('liqBand', params.liqBand || '15')
  return query.toString()
}

// Nautilus studio (same-origin /api/studio/*). Shapes follow the verified
// StudioDraftV1 schema and live responses; see StrategyStudioPage's lab.
export type StudioIndicatorKind = 'rsi' | 'sma'
export type StudioCadence = '1m' | '5m' | '15m' | '1d'
export type StudioCrossOp = 'crosses_below' | 'crosses_above'

export interface StudioRule {
  left: { indicator: StudioIndicatorKind; params: { period: number } }
  op: StudioCrossOp
  right: { value: number }
}

export interface StudioDraftV1 {
  schema_version: 1
  name: string
  universe: {
    asset_class: 'equity' | 'prediction'
    symbols: string[]
    datafeed: string
  }
  signals: {
    cadence: StudioCadence
    bars: number
    indicators: Array<{ kind: StudioIndicatorKind; period: number }>
    entry: { all: StudioRule[] }
    exit: { all: StudioRule[] }
  }
  decision: {
    mode: 'deterministic'
    custom_prompt: null
    prompt_sections: null
    min_confidence: number
  }
  risk: {
    max_positions: number
    max_order_value: string
    max_daily_loss: string
    max_gross_exposure: string
  }
  baseline: null
}

export interface StudioStrategyRow {
  id: string
  name: string
  revision: number
  draft: StudioDraftV1
  artifacts: unknown[]
  backtests: unknown[]
  created_at: string
}

// Verified live (200): compile returns artifact fields at the TOP level.
export interface StudioCompileResult {
  // ALG-3554: the compile record also carries the deployable spec row id.
  strategy_id?: string
  deployable?: boolean
  draft_revision?: number
  artifact_hash: string
  compiler_version: string
  source_schema_version: number
  implementation: string
  nautilus: {
    instrument_ids: string[]
    params: Record<string, unknown>
    risk_envelope: Record<string, unknown>
  }
}

export interface StudioSnapshot {
  // No `id` in the live payload; catalog_path IS the snapshot id (verified).
  id?: string
  catalog_path: string
  dataset: string
  instrument_id: string
  event_start: string
  event_end: string
  engine_events: number
}

export interface StudioTrade {
  event?: string
  side?: string
  qty?: string
  price?: string
  fee?: string
  order_id?: string
  signal_ts?: number
}

// ALG-3554: deploy target (control-plane accounts) and deployment row.
export interface StudioAccount {
  id: string
  label: string
  mode: string
  status?: string
}

export interface StudioDeployment {
  id: string
  status: string
  symbol: string
  max_order_value: string
  max_daily_loss: string
}

export interface StudioDeployRequest {
  strategy_id: string
  account_id: string
  symbol: string
  max_order_value: string
  max_daily_loss: string
}

/** Error from a studio route; `status` lets the UI tell a stale revision (409) apart. */
export class StudioApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'StudioApiError'
    this.status = status
  }
}

export interface StudioBacktestResult {
  id: string
  artifact?: { artifact_hash?: string; strategy_id?: string; implementation?: string }
  trades?: StudioTrade[]
  // Verified live (201, binance-btc5m run): decimal values are STRINGS;
  // there is no pnl_pct / max_drawdown_pct / days — the UI computes them.
  metrics: {
    intervals: number
    filled: number
    blocked: number
    starting_equity: string
    ending_equity: string
    pnl: string
    fees: string
    max_drawdown: string
  }
  equity_curve: Array<{ ts: number; event: string; equity: string }>
  dataset: {
    id: string
    sha256: string
    rows: number
    instrument_id?: string
    start?: string
    end?: string
  }
  risk_envelope: Record<string, unknown>
  executor: string
  engine?: string
  params?: Record<string, unknown>
}

// httpClient only reads `error`/`message`; studio routes answer with FastAPI-style `detail`.
function studioError(result: ApiResponse<unknown>, fallback: string): StudioApiError {
  const status = result.statusCode ?? 0
  const detail = result.errorData?.detail
  if (typeof detail === 'string' && detail) return new StudioApiError(detail, status)
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const field = (detail as { field?: string }).field
    const message = (detail as { message?: string }).message
    if (message) return new StudioApiError(field ? `${field}: ${message}` : message, status)
  }
  if (Array.isArray(detail) && detail.length) {
    return new StudioApiError(
      detail
        .map((item) => {
          const loc = Array.isArray(item?.loc) ? item.loc.filter((x: unknown) => x !== 'body').join('.') : ''
          const msg = item?.msg ?? ''
          return loc && msg ? `${loc}: ${msg}` : msg
        })
        .filter(Boolean)
        .join('; '),
      status
    )
  }
  return new StudioApiError(result.message || fallback, status)
}

export const dataApi = {
  async getSymbols(exchange = 'hyperliquid-xyz'): Promise<SymbolListResponse> {
    const result = await httpClient.get<SymbolListResponse>(
      `${API_BASE}/symbols?exchange=${encodeURIComponent(exchange)}`
    )
    if (!result.success) throw new Error('Failed to fetch symbol list')
    return result.data || { exchange, symbols: [], count: 0 }
  },

  async getVergexDirectionChangeLeaderboard(
    limit = 30
  ): Promise<VergexSignalRankingResponse> {
    const result = await httpClient.get<VergexDirectionLeaderboardResponse>(
      `${API_BASE}/vergex/direction-change/leaderboard`
    )
    if (!result.success)
      throw new Error('Failed to fetch Claw402/Vergex direction leaderboard')
    const items = (result.data?.items || []).slice(0, limit).map((item) => ({
      rank: item.rank,
      symbol: item.symbol,
      market_type: item.market?.marketType,
      bias: item.bias,
      score: item.directionScore,
      category: item.market?.marketType === 'core_perp' ? 'crypto' : undefined,
    }))
    return { items }
  },

  async getVergexDirectionChangeCurrent(
    symbol: string
  ): Promise<VergexDirectionCurrentResponse> {
    const query = new URLSearchParams({ symbol })
    const result = await httpClient.request<VergexDirectionCurrentResponse>(
      `${API_BASE}/vergex/direction-change/current?${query}`,
      { timeout: 90000 }
    )
    if (!result.success)
      throw new Error(result.message || 'Failed to fetch current direction')
    return result.data!
  },

  async getVergexDirectionChangeHistory(
    symbol: string,
    type: 'all' | 'reversal' | 'non_reversal' = 'all',
    page = 1,
    pageSize = 20
  ): Promise<VergexDirectionHistoryResponse> {
    const query = new URLSearchParams({
      symbol,
      type,
      page: String(page),
      page_size: String(pageSize),
    })
    const result = await httpClient.request<VergexDirectionHistoryResponse>(
      `${API_BASE}/vergex/direction-change/history?${query}`,
      { timeout: 90000 }
    )
    if (!result.success)
      throw new Error(result.message || 'Failed to fetch direction history')
    return result.data || { items: [] }
  },

  async getVergexCostLiquidationHeatmap(
    params: VergexDetailRequest
  ): Promise<VergexHeatmapResponse> {
    const result = await httpClient.request<VergexHeatmapResponse>(
      `${API_BASE}/vergex/cost-liquidation-heatmap?${vergexDetailQuery(params)}`,
      { timeout: 90000 }
    )
    if (!result.success)
      throw new Error(
        result.message || 'Failed to fetch cost/liquidation heatmap'
      )
    return result.data || {}
  },

  async getVergexHolderWinrateMap(
    params: VergexWinrateRequest
  ): Promise<VergexWinrateMapResponse> {
    const result = await httpClient.request<VergexWinrateMapResponse>(
      `${API_BASE}/vergex/holder-winrate-map?${vergexWinrateQuery(params)}`,
      { timeout: 90000 }
    )
    if (!result.success)
      throw new Error(
        result.message || 'Failed to fetch holder win-rate matrix'
      )
    return result.data || {}
  },

  async getVergexHolderWinrateHolders(
    params: VergexWinrateHoldersRequest,
    silent?: boolean
  ): Promise<VergexWinrateHoldersResponse> {
    const query = vergexWinrateQuery(params)
    query.set('snapshotId', params.snapshotId)
    query.set('row', String(params.row))
    query.set('rowEnd', String(params.rowEnd))
    query.set('column', String(params.column))
    query.set('columnEnd', String(params.columnEnd))
    query.set('side', params.side || 'long')
    query.set('offset', String(params.offset ?? 0))
    query.set('limit', String(params.limit ?? 50))
    const result = await httpClient.request<VergexWinrateHoldersResponse>(
      `${API_BASE}/vergex/holder-winrate-map/holders?${query}`,
      { silent, timeout: 90000 }
    )
    if (!result.success)
      throw new Error(result.message || 'Failed to fetch win-rate holders')
    return result.data || {}
  },

  async getStatus(traderId?: string, silent?: boolean): Promise<SystemStatus> {
    const url = traderId
      ? `${API_BASE}/status?trader_id=${traderId}`
      : `${API_BASE}/status`
    const result = await httpClient.request<SystemStatus>(url, { silent })
    if (!result.success) throw new Error('Failed to fetch system status')
    return result.data!
  },

  async getAccount(traderId?: string, silent?: boolean): Promise<AccountInfo> {
    const url = traderId
      ? `${API_BASE}/account?trader_id=${traderId}`
      : `${API_BASE}/account`
    const result = await httpClient.request<AccountInfo>(url, { silent })
    if (!result.success) throw new Error('Failed to fetch account info')
    return result.data!
  },

  async getPositions(
    traderId?: string,
    silent?: boolean,
    exchangeId?: string
  ): Promise<Position[]> {
    const url = exchangeId
      ? `${API_BASE}/positions?exchange_id=${encodeURIComponent(exchangeId)}`
      : traderId
        ? `${API_BASE}/positions?trader_id=${encodeURIComponent(traderId)}`
        : `${API_BASE}/positions`
    const result = await httpClient.request<Position[]>(url, { silent })
    if (!result.success) throw new Error('Failed to fetch positions')
    return result.data!
  },

  async getDecisions(traderId?: string): Promise<DecisionRecord[]> {
    const url = traderId
      ? `${API_BASE}/decisions?trader_id=${traderId}`
      : `${API_BASE}/decisions`
    const result = await httpClient.get<DecisionRecord[]>(url)
    if (!result.success) throw new Error('Failed to fetch decision logs')
    return result.data!
  },

  async getLatestDecisions(
    traderId?: string,
    limit: number = 5,
    silent?: boolean
  ): Promise<DecisionRecord[]> {
    const params = new URLSearchParams()
    if (traderId) {
      params.append('trader_id', traderId)
    }
    params.append('limit', limit.toString())

    const result = await httpClient.request<DecisionRecord[]>(
      `${API_BASE}/decisions/latest?${params}`,
      { silent }
    )
    if (!result.success) throw new Error('Failed to fetch latest decisions')
    return result.data!
  },

  async getStatistics(
    traderId?: string,
    silent?: boolean
  ): Promise<Statistics> {
    const url = traderId
      ? `${API_BASE}/statistics?trader_id=${traderId}`
      : `${API_BASE}/statistics`
    const result = await httpClient.request<Statistics>(url, { silent })
    if (!result.success) throw new Error('Failed to fetch statistics')
    return result.data!
  },

  async getFullStats(
    traderId?: string,
    silent?: boolean
  ): Promise<TraderFullStats> {
    const url = traderId
      ? `${API_BASE}/statistics/full?trader_id=${traderId}`
      : `${API_BASE}/statistics/full`
    const result = await httpClient.request<TraderFullStats>(url, { silent })
    if (!result.success) throw new Error('Failed to fetch full statistics')
    return result.data!
  },

  async getKlines(
    symbol: string,
    interval = '5m',
    exchange = 'hyperliquid',
    limit = 60,
    silent?: boolean
  ): Promise<Kline[]> {
    const params = new URLSearchParams({
      symbol,
      interval,
      exchange,
      limit: String(limit),
    })
    const result = await httpClient.request<Kline[]>(
      `${API_BASE}/klines?${params}`,
      { silent }
    )
    if (!result.success) throw new Error('Failed to fetch klines')
    return result.data!
  },

  async getFlowMarkets(
    aiModelId?: string,
    chain = 'mainnet',
    window = '1h',
    limit = 25,
    silent?: boolean
  ): Promise<FlowMarketsResponse> {
    const params = new URLSearchParams({ chain, window, limit: String(limit) })
    if (aiModelId) params.set('ai_model_id', aiModelId)
    const result = await httpClient.request<FlowMarketsResponse>(
      `${API_BASE}/vergex/flow-markets?${params}`,
      { silent }
    )
    if (!result.success) throw new Error('Failed to fetch flow markets')
    return result.data!
  },

  async getDirectionChangeLeaderboard(
    limit = 25,
    silent?: boolean
  ): Promise<SignalRankingResponse> {
    const result = await httpClient.request<VergexDirectionLeaderboardResponse>(
      `${API_BASE}/vergex/direction-change/leaderboard`,
      { silent }
    )
    if (!result.success)
      throw new Error('Failed to fetch direction leaderboard')
    return {
      items: (result.data?.items || []).slice(0, limit).map((item) => ({
        rank: item.rank,
        symbol: item.symbol,
        market_type: item.market?.marketType || '',
        bias: item.bias,
        score: item.directionScore,
        category:
          item.market?.marketType === 'core_perp' ? 'crypto' : undefined,
      })),
    }
  },

  async getEquityHistory(traderId?: string, silent?: boolean): Promise<any[]> {
    const url = traderId
      ? `${API_BASE}/equity-history?trader_id=${traderId}`
      : `${API_BASE}/equity-history`
    const result = await httpClient.request<any[]>(url, { silent })
    if (!result.success) throw new Error('Failed to fetch equity history')
    return result.data!
  },

  async getEquityHistoryBatch(
    traderIds: string[],
    hours?: number
  ): Promise<any> {
    const result = await httpClient.post<any>(
      `${API_BASE}/equity-history-batch`,
      { trader_ids: traderIds, hours: hours || 0 }
    )
    if (!result.success) throw new Error('Failed to fetch batch equity history')
    return result.data!
  },

  async getTopTraders(): Promise<any[]> {
    const result = await httpClient.get<any[]>(`${API_BASE}/top-traders`)
    if (!result.success) throw new Error('Failed to fetch top traders')
    return result.data!
  },

  async getPublicTraderConfig(traderId: string): Promise<any> {
    const result = await httpClient.get<any>(
      `${API_BASE}/traders/${traderId}/public-config`
    )
    if (!result.success) throw new Error('Failed to fetch public trader config')
    return result.data!
  },

  async getCompetition(): Promise<CompetitionData> {
    const result = await httpClient.get<CompetitionData>(
      `${API_BASE}/competition`
    )
    if (!result.success) throw new Error('Failed to fetch competition data')
    return result.data!
  },

  async getPositionHistory(
    traderId: string,
    limit: number = 100,
    silent?: boolean
  ): Promise<PositionHistoryResponse> {
    const result = await httpClient.request<PositionHistoryResponse>(
      `${API_BASE}/positions/history?trader_id=${traderId}&limit=${limit}`,
      { silent }
    )
    if (!result.success) throw new Error('Failed to fetch position history')
    return result.data!
  },

  async createStudioStrategy(draft: StudioDraftV1): Promise<StudioStrategyRow> {
    const result = await httpClient.post<StudioStrategyRow>(
      `${API_BASE}/studio/strategies`,
      draft
    )
    if (!result.success) throw studioError(result, 'Failed to create studio draft')
    return result.data!
  },

  async compileStudioStrategy(strategyId: string): Promise<StudioCompileResult> {
    const result = await httpClient.post<StudioCompileResult>(
      `${API_BASE}/studio/strategies/${strategyId}/compile`,
      {}
    )
    if (!result.success) throw studioError(result, 'Failed to compile studio draft')
    return result.data!
  },

  async getStudioSnapshots(strategyId: string): Promise<StudioSnapshot[]> {
    const result = await httpClient.get<{ snapshots: StudioSnapshot[] }>(
      `${API_BASE}/studio/strategies/${strategyId}/snapshots`
    )
    if (!result.success) throw studioError(result, 'Failed to fetch studio snapshots')
    const snapshots = result.data?.snapshots
    return Array.isArray(snapshots) ? snapshots : []
  },

  // ALG-3554: save a new revision; the API answers 409 when `revision` is stale.
  async reviseStudioStrategy(
    strategyId: string,
    revision: number,
    draft: StudioDraftV1
  ): Promise<StudioStrategyRow> {
    const result = await httpClient.request<StudioStrategyRow>(
      `${API_BASE}/studio/strategies/${strategyId}`,
      { method: 'PATCH', data: { revision, draft } }
    )
    if (!result.success) throw studioError(result, 'Failed to save studio revision')
    return result.data!
  },

  async getStudioAccounts(): Promise<StudioAccount[]> {
    const result = await httpClient.get<StudioAccount[]>(`${API_BASE}/accounts`)
    if (!result.success) throw studioError(result, 'Failed to fetch accounts')
    return Array.isArray(result.data) ? result.data : []
  },

  async createStudioDeployment(body: StudioDeployRequest): Promise<StudioDeployment> {
    const result = await httpClient.post<StudioDeployment>(`${API_BASE}/deployments`, body)
    if (!result.success) throw studioError(result, 'Deploy failed')
    return result.data!
  },

  async runStudioBacktest(
    strategyId: string,
    snapshotId: string
  ): Promise<StudioBacktestResult> {
    // Backtests can run for minutes; timeout 0 disables axios's 30s cap for this call only.
    const result = await httpClient.request<StudioBacktestResult>(
      `${API_BASE}/studio/strategies/${strategyId}/backtest`,
      { method: 'POST', data: { snapshot_id: snapshotId }, timeout: 0 }
    )
    if (!result.success) throw studioError(result, 'Studio backtest failed')
    return result.data!
  },
}
