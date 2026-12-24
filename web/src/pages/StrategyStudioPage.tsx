import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
// ALG-3472: useNavigate unused after removing Autopilot redirect
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { useLanguage } from '../contexts/LanguageContext'
import { DeepVoidBackground } from '../components/common/DeepVoidBackground'
import { api } from '../lib/api'
import { confirmToast, notify } from '../lib/notify'
import type {
  AIStrategyConfig,
  CoinSourceConfig,
  IndicatorConfig,
  PromptSectionsConfig,
  RiskControlConfig,
  Strategy,
  StrategyConfig,
} from '../types'
// ALG-3472: launchAutopilot disabled — calls upstream backends we don't run
import type {
  MarketSymbol,
  VergexHeatmapBin,
  VergexHeatmapResponse,
  VergexSignalItem,
  VergexDirectionCurrentResponse,
  VergexDirectionHistoryResponse,
  StudioBacktestResult,
  StudioCadence,
  StudioCompileResult,
  StudioCrossOp,
  StudioDraftV1,
  StudioIndicatorKind,
  StudioSnapshot,
  StudioStrategyRow,
} from '../lib/api/data'
// ALG-3472: buildDashboardPath, ROUTES unused after removing Autopilot redirect
import { CoinflipStrategyCard } from '../components/strategy/CoinflipStrategyCard'
import { PatBStrategyCard } from '../components/strategy/PatBStrategyCard'
import { ArmGrid } from '../components/strategy/ArmGrid'
import {
  buildPromptSectionsPayload,
  compactPromptSections,
  resolveAIConfig,
  type PromptSectionKey,
} from '../lib/strategyConfig'

const API_BASE = import.meta.env.VITE_API_BASE || ''

type Scope =
  | 'all'
  | 'crypto'
  | 'stock'
  | 'commodity'
  | 'index'
  | 'forex'
  | 'pre_ipo'
type ListMode = 'claw402' | 'pool'

const scopeOptions: Array<{ value: Scope; zh: string; en: string }> = [
  { value: 'all', zh: 'All Claw402', en: 'All Claw402' },
  { value: 'stock', zh: 'US Stocks', en: 'US Stocks' },
  { value: 'crypto', zh: 'Crypto', en: 'Crypto' },
  { value: 'commodity', zh: 'Commodities', en: 'Commodities' },
  { value: 'index', zh: 'Indices', en: 'Indices' },
  { value: 'forex', zh: 'FX', en: 'FX' },
  { value: 'pre_ipo', zh: 'Pre-IPO', en: 'Pre-IPO' },
]

const categoryPriority: Record<string, number> = {
  stock: 1,
  crypto: 2,
  commodity: 3,
  index: 4,
  forex: 5,
  pre_ipo: 6,
}

const timeframeOptions = ['5m', '15m', '30m', '1h', '4h', '1d']
const barCountOptions = [20, 30, 50]
const topNOptions = [5, 6, 7, 8, 9, 10]
const claw402BoardLimit = 30
const confidenceOptions = [65, 75, 82]

const text = (language: string, zh: string, en: string) =>
  language === 'zh' ? zh : en

// Editable system-prompt sections (docs/architecture/STRATEGY_MODULE.md §3.1).
// Stored at ai_config.prompt_sections; an empty value means "engine default".
const promptSectionFields: Array<{
  key: PromptSectionKey
  zh: string
  en: string
  placeholderZh: string
  placeholderEn: string
}> = [
  {
    key: 'role_definition',
    zh: 'Role definition',
    en: 'Role definition',
    placeholderZh: 'Example: You are a disciplined US-equity perp trader...',
    placeholderEn: 'Example: You are a disciplined US-equity perp trader...',
  },
  {
    key: 'trading_frequency',
    zh: 'Trading frequency',
    en: 'Trading frequency',
    placeholderZh: 'Example: Aim for at most 2-3 new positions per day...',
    placeholderEn: 'Example: Aim for at most 2-3 new positions per day...',
  },
  {
    key: 'entry_standards',
    zh: 'Entry standards',
    en: 'Entry standards',
    placeholderZh: 'Example: Only enter when trend and board signal agree...',
    placeholderEn: 'Example: Only enter when trend and board signal agree...',
  },
  {
    key: 'decision_process',
    zh: 'Decision process',
    en: 'Decision process',
    placeholderZh: 'Example: 1) Review open positions 2) Check candidates...',
    placeholderEn: 'Example: 1) Review open positions 2) Check candidates...',
  },
]

type Profile = 'careful' | 'balanced' | 'active'

const profileOptions: Array<{
  value: Profile
  zh: string
  en: string
  zhNote: string
  enNote: string
  maxPositions: number
  leverage: number
  confidence: number
  topN: number
  timeframe: string
  bars: number
  margin: number
  promptZh: string
  promptEn: string
}> = [
  {
    value: 'careful',
    zh: 'Careful',
    en: 'Careful',
    zhNote: 'Fewer trades, only aligned signals',
    enNote: 'Fewer trades, only aligned signals',
    maxPositions: 1,
    leverage: 10,
    confidence: 82,
    topN: 5,
    timeframe: '1h',
    bars: 30,
    margin: 1.0,
    promptZh:
      'Careful mode: follow the live Claw402 direction board; use direction history, the cost/liquidation heatmap, and raw candles as context only.',
    promptEn:
      'Careful mode: follow the live Claw402 direction board; use direction history, the cost/liquidation heatmap, and raw candles as context only.',
  },
  {
    value: 'balanced',
    zh: 'Balanced',
    en: 'Balanced',
    zhNote: 'Recommended balance of opportunity and risk',
    enNote: 'Recommended balance of opportunity and risk',
    maxPositions: 2,
    leverage: 10,
    confidence: 75,
    topN: 5,
    timeframe: '15m',
    bars: 30,
    margin: 1.0,
    promptZh:
      'Balanced mode: prioritize the top live direction-board symbols and hold while their direction remains unchanged.',
    promptEn:
      'Balanced mode: prioritize the top live direction-board symbols and hold while their direction remains unchanged.',
  },
  {
    value: 'active',
    zh: 'Active',
    en: 'Active',
    zhNote: 'Faster trend capture with more positions',
    enNote: 'Faster trend capture with more positions',
    maxPositions: 3,
    leverage: 10,
    confidence: 68,
    topN: 8,
    timeframe: '5m',
    bars: 50,
    margin: 1.0,
    promptZh:
      'Active mode: follow strong Claw402 direction changes quickly and keep positions until the board turns, becomes neutral, or drops the symbol.',
    promptEn:
      'Active mode: follow strong Claw402 direction changes quickly and keep positions until the board turns, becomes neutral, or drops the symbol.',
  },
]

function defaultCoinSource(
  source?: Partial<CoinSourceConfig>
): CoinSourceConfig {
  const staticCoins = source?.static_coins || []
  const minVergexLimit =
    staticCoins.length > 0 ? Math.min(staticCoins.length, 10) : 10
  const vergexLimit = Math.min(
    Math.max(source?.vergex_limit || minVergexLimit, minVergexLimit),
    10
  )
  return {
    source_type: 'vergex_signal',
    static_coins: staticCoins,
    excluded_coins: [],
    use_ai500: false,
    ai500_limit: 0,
    use_oi_top: false,
    oi_top_limit: 0,
    use_oi_low: false,
    oi_low_limit: 0,
    use_hyper_all: false,
    use_hyper_main: false,
    hyper_main_limit: 0,
    hyper_rank_category: source?.hyper_rank_category || 'all',
    hyper_rank_direction: 'gainers',
    hyper_rank_limit: 0,
    vergex_limit: vergexLimit,
    vergex_market_type: source?.vergex_market_type || 'all',
    vergex_chain: source?.vergex_chain || 'hyperliquid',
    vergex_liq_band: source?.vergex_liq_band || '',
  }
}

function defaultIndicators(
  indicators?: Partial<IndicatorConfig>
): IndicatorConfig {
  const klines = indicators?.klines || {
    primary_timeframe: '15m',
    primary_count: 30,
    enable_multi_timeframe: false,
  }

  return {
    klines: {
      primary_timeframe: klines.primary_timeframe || '15m',
      primary_count: klines.primary_count || 30,
      longer_timeframe: '',
      longer_count: 0,
      enable_multi_timeframe: false,
      selected_timeframes: [klines.primary_timeframe || '15m'],
    },
    enable_raw_klines: true,
    enable_ema: false,
    enable_macd: false,
    enable_rsi: false,
    enable_atr: false,
    enable_boll: false,
    enable_volume: false,
    enable_oi: false,
    enable_funding_rate: false,
    nofxos_api_key: '',
    enable_quant_data: false,
    enable_quant_oi: false,
    enable_quant_netflow: false,
    enable_oi_ranking: false,
    enable_netflow_ranking: false,
    enable_price_ranking: false,
  }
}

function defaultRisk(risk?: Partial<RiskControlConfig>): RiskControlConfig {
  const leverage =
    risk?.altcoin_max_leverage || risk?.btc_eth_max_leverage || 10
  return {
    max_positions: risk?.max_positions || 8,
    btc_eth_max_leverage: leverage,
    altcoin_max_leverage: leverage,
    btc_eth_max_position_value_ratio:
      risk?.btc_eth_max_position_value_ratio || 5,
    altcoin_max_position_value_ratio:
      risk?.altcoin_max_position_value_ratio || 5,
    max_margin_usage: risk?.max_margin_usage || 1.0,
    min_position_size: risk?.min_position_size || 12,
    min_risk_reward_ratio: risk?.min_risk_reward_ratio || 3,
    min_confidence: risk?.min_confidence || 78,
  }
}

function simplifyConfig(
  config: StrategyConfig | null | undefined
): StrategyConfig {
  // resolveAIConfig treats `ai_config: {}` as absent and falls back to the
  // top-level legacy fields per key (same fix as the Create Autopilot crash).
  const ai = resolveAIConfig(config)
  return {
    strategy_type: 'ai_trading',
    language: config?.language || 'zh',
    ai_config: {
      coin_source: defaultCoinSource(ai?.coin_source),
      indicators: defaultIndicators(ai?.indicators),
      risk_control: defaultRisk(ai?.risk_control),
      custom_prompt: ai?.custom_prompt || '',
      prompt_sections: compactPromptSections(ai?.prompt_sections),
    },
    grid_config: null,
    publish_config: config?.publish_config,
  }
}

function normalizeSymbol(symbol: string) {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/^XYZ:/, '')
    .replace(/-USDC$/, '')
}

function signalMarketType(item: VergexSignalItem) {
  return (
    item.market_type || (item.category === 'crypto' ? 'core_perp' : 'hip3_perp')
  )
}

function strategySymbolForSignal(item: VergexSignalItem) {
  const symbol = normalizeSymbol(item.symbol)
  return signalMarketType(item) === 'core_perp' ? symbol : `xyz:${symbol}`
}

function categoryLabel(category: string | undefined, language: string) {
  const option = scopeOptions.find((item) => item.value === category)
  if (!option) return category || 'TradeFi'
  return text(language, option.zh, option.en)
}

function profileFromRisk(risk: RiskControlConfig | null | undefined): Profile {
  if (!risk) return 'balanced'
  if (risk.min_confidence >= 80 || risk.max_positions <= 1) return 'careful'
  if (risk.altcoin_max_leverage >= 5 || risk.max_positions >= 3) return 'active'
  return 'balanced'
}

function formatChange(value?: number) {
  if (typeof value !== 'number' || Number.isNaN(value)) return ''
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toFixed(2)}%`
}

function signalBiasInfo(bias: string | undefined) {
  const normalized = (bias || '').toLowerCase()
  const bullish = ['bullish', 'long', 'buy', 'open_long'].includes(normalized)
  const bearish = ['bearish', 'short', 'sell', 'open_short'].includes(
    normalized
  )
  if (bullish) {
    return {
      label: 'Long Bias',
      hint: 'Long bias',
      classes: 'border-nofx-success/35 bg-nofx-success/10 text-nofx-success',
      icon: ArrowUpRight,
    }
  }
  if (bearish) {
    return {
      label: 'Short Bias',
      hint: 'Short bias',
      classes: 'border-nofx-danger/35 bg-nofx-danger/10 text-nofx-danger',
      icon: ArrowDownRight,
    }
  }
  return {
    label: 'Neutral',
    hint: 'Neutral bias',
    classes:
      'border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper text-nofx-text-muted',
    icon: Target,
  }
}

function formatSignalStrength(item: VergexSignalItem) {
  const parts: string[] = []
  if (typeof item.score === 'number' && Number.isFinite(item.score)) {
    const sign = item.score > 0 ? '+' : ''
    parts.push(`z ${sign}${item.score.toFixed(2)}`)
  }
  if (typeof item.confidence === 'number' && Number.isFinite(item.confidence)) {
    const confidence =
      item.confidence <= 1 ? item.confidence * 100 : item.confidence
    if (confidence > 0) {
      parts.push(`${confidence.toFixed(0)}% conf`)
    }
  }
  return parts.join(' · ') || 'details ready'
}

function signalSortValue(item: VergexSignalItem) {
  return categoryPriority[item.category || ''] || 99
}

function compareSignalItems(a: VergexSignalItem, b: VergexSignalItem) {
  const categoryDelta = signalSortValue(a) - signalSortValue(b)
  if (categoryDelta !== 0) return categoryDelta
  return (
    (a.rank || Number.MAX_SAFE_INTEGER) - (b.rank || Number.MAX_SAFE_INTEGER)
  )
}

function sameSignalItem(a: VergexSignalItem | null, b: VergexSignalItem) {
  if (!a) return false
  return (
    normalizeSymbol(a.symbol) === normalizeSymbol(b.symbol) &&
    signalMarketType(a) === signalMarketType(b)
  )
}

function formatMoney(value: number | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  const sign = value < 0 ? '-' : ''
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000)
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(2)}K`
  return `${sign}$${abs.toFixed(2)}`
}

function formatNumber(value: number | undefined, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  return value.toFixed(digits)
}

function formatPrice(value: number | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '-'
  return `$${value.toFixed(value >= 100 ? 2 : 4)}`
}

function directionStyle(direction?: string) {
  const normalized = (direction || '').toLowerCase()
  if (normalized === 'bullish') {
    return {
      dot: 'bg-nofx-success',
      text: 'text-nofx-success',
      chip: 'border-nofx-success/25 bg-nofx-success/10 text-nofx-success',
      bar: 'bg-nofx-success/70',
    }
  }
  if (normalized === 'bearish') {
    return {
      dot: 'bg-nofx-danger',
      text: 'text-nofx-danger',
      chip: 'border-nofx-danger/25 bg-nofx-danger/10 text-nofx-danger',
      bar: 'bg-nofx-danger/70',
    }
  }
  return {
    dot: 'bg-slate-400',
    text: 'text-nofx-text-muted',
    chip: 'border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper text-nofx-text-muted',
    bar: 'bg-slate-500/70',
  }
}

function DetailMetricCard({
  label,
  value,
  note,
  tone = 'neutral',
}: {
  label: string
  value: string
  note?: string
  tone?: 'neutral' | 'green' | 'red' | 'cyan' | 'gold'
}) {
  const toneClass =
    tone === 'green'
      ? 'text-nofx-success'
      : tone === 'red'
        ? 'text-nofx-danger'
        : tone === 'cyan'
          ? 'text-nofx-gold'
          : tone === 'gold'
            ? 'text-nofx-gold'
            : 'text-nofx-text'

  return (
    <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper p-3">
      <div className="text-xs text-nofx-text-muted">{label}</div>
      <div className={`mt-2 font-mono text-lg ${toneClass}`}>{value}</div>
      {note ? (
        <div className="mt-2 text-xs leading-5 text-nofx-text-muted">
          {note}
        </div>
      ) : null}
    </div>
  )
}

function DirectionChangePanel({
  current,
  history,
}: {
  current: VergexDirectionCurrentResponse | null
  history: VergexDirectionHistoryResponse | null
}) {
  if (!current && !history) {
    return (
      <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper p-4 text-sm text-nofx-text-muted">
        Bull/Bear Radar has not loaded yet.
      </div>
    )
  }
  const direction = current?.direction || current?.new_bias || 'neutral'
  const factors = Object.entries(current?.reason || {})
  return (
    <section className="overflow-hidden rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter shadow-lg">
      <div className="border-b border-[rgba(25,36,52,0.14)] px-5 py-4">
        <div className="text-base font-semibold text-nofx-text">
          Bull/Bear Radar
        </div>
        <div
          className={`mt-3 text-3xl font-bold ${directionStyle(direction).text}`}
        >
          {signalBiasInfo(direction).label}
        </div>
        <div className="mt-2 font-mono text-sm text-nofx-text-muted">
          mark {formatPrice(current?.mark_price)} · stable since{' '}
          {current?.stable_since_at
            ? new Date(current.stable_since_at).toLocaleString()
            : '—'}
        </div>
      </div>
      {factors.length > 0 ? (
        <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-5">
          {factors.map(([name, value]) => (
            <DetailMetricCard
              key={name}
              label={name.toUpperCase()}
              value={value}
              tone="neutral"
            />
          ))}
        </div>
      ) : null}
      <div className="border-t border-[rgba(25,36,52,0.14)] p-5">
        <div className="mb-3 text-sm font-semibold text-nofx-text">
          Direction changes
        </div>
        <div className="space-y-2">
          {(history?.items || []).slice(0, 10).map((item, index) => (
            <div
              key={`${item.occurred_at || index}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-nofx-bg-deeper px-3 py-2 text-sm"
            >
              <span className="font-mono text-nofx-text">
                {item.prev_bias || '—'} → {item.new_bias || '—'}
              </span>
              <span className="font-mono text-nofx-text-muted">
                {formatPrice(item.mark_price)} ·{' '}
                {item.occurred_at
                  ? new Date(item.occurred_at).toLocaleString()
                  : '—'}
              </span>
            </div>
          ))}
          {!history?.items?.length ? (
            <div className="text-sm text-nofx-text-muted">
              No direction-change history returned.
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}

function binPrice(bin: VergexHeatmapBin) {
  if (typeof bin.px === 'number') return bin.px
  if (
    typeof bin.bucketStartPrice === 'number' &&
    typeof bin.bucketEndPrice === 'number'
  ) {
    return (bin.bucketStartPrice + bin.bucketEndPrice) / 2
  }
  return 0
}

function binValue(bin: VergexHeatmapBin) {
  return (
    Math.abs(bin.longCost || 0) +
    Math.abs(bin.shortCost || 0) +
    Math.abs(bin.longLiq || 0) +
    Math.abs(bin.shortLiq || 0)
  )
}

function sideBarWidth(value: number | undefined, maxValue: number) {
  if (!value || !Number.isFinite(value) || maxValue <= 0) return '0%'
  return `${Math.max(1.5, Math.min(46, (Math.abs(value) / maxValue) * 46))}%`
}

function ChartGridLines() {
  return (
    <div className="pointer-events-none absolute inset-y-0 left-[92px] right-0">
      {[12.5, 25, 37.5, 50, 62.5, 75, 87.5].map((left) => (
        <div
          key={left}
          className={`absolute top-0 h-full w-px ${
            left === 50 ? 'bg-[rgba(25,36,52,0.24)]' : 'bg-nofx-bg-deeper'
          }`}
          style={{ left: `${left}%` }}
        />
      ))}
    </div>
  )
}

function HeatmapChartRow({
  bin,
  maxLeft,
  maxRight,
  markPrice,
}: {
  bin: VergexHeatmapBin
  maxLeft: number
  maxRight: number
  markPrice?: number
}) {
  const price = binPrice(bin)
  const isCurrent =
    typeof markPrice === 'number' &&
    typeof bin.bucketStartPrice === 'number' &&
    typeof bin.bucketEndPrice === 'number' &&
    markPrice >= bin.bucketStartPrice &&
    markPrice <= bin.bucketEndPrice

  return (
    <div
      className="relative z-10 grid grid-cols-[78px_minmax(0,1fr)] items-center gap-3"
      title={[
        `Price ${formatPrice(price)}`,
        `Long cost ${formatMoney(bin.longCost)}`,
        `Short cost ${formatMoney(bin.shortCost)}`,
        `Long liquidation ${formatMoney(bin.longLiq)}`,
        `Short liquidation ${formatMoney(bin.shortLiq)}`,
      ].join(' · ')}
    >
      <div
        className={`text-right font-mono text-xs ${
          isCurrent ? 'text-nofx-gold' : 'text-nofx-text-muted'
        }`}
      >
        {formatPrice(price)}
      </div>
      <div
        className={`relative h-6 overflow-visible rounded-xs ${
          isCurrent ? 'bg-nofx-gold/10' : 'bg-nofx-bg-lighter'
        }`}
      >
        {isCurrent ? (
          <>
            <div className="absolute inset-x-0 top-1/2 h-px bg-nofx-gold" />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md bg-nofx-gold px-2 py-1 font-mono text-xs font-bold text-nofx-bg">
              Mark {formatPrice(markPrice)}
            </div>
          </>
        ) : null}
        <div
          className="absolute right-1/2 top-[5px] h-2 rounded-l bg-nofx-danger/80"
          style={{ width: sideBarWidth(bin.shortCost, maxLeft) }}
        />
        <div
          className="absolute left-1/2 top-[5px] h-2 rounded-r bg-nofx-success/80"
          style={{ width: sideBarWidth(bin.longCost, maxRight) }}
        />
        <div
          className="absolute right-1/2 bottom-[5px] h-2 rounded-l bg-orange-400"
          style={{ width: sideBarWidth(bin.longLiq, maxLeft) }}
        />
        <div
          className="absolute left-1/2 bottom-[5px] h-2 rounded-r bg-nofx-gold"
          style={{ width: sideBarWidth(bin.shortLiq, maxRight) }}
        />
      </div>
    </div>
  )
}

function CostLiquidationHeatmap({
  heatmap,
}: {
  heatmap: VergexHeatmapResponse | null
}) {
  const data = heatmap?.data
  const bins = (data?.bins || [])
    .filter((bin) => binValue(bin) > 0)
    .slice()
    .sort((a, b) => binPrice(b) - binPrice(a))

  if (!data || bins.length === 0) {
    return (
      <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper p-4 text-sm text-nofx-text-muted">
        Cost/liquidation heatmap has not loaded yet.
      </div>
    )
  }

  const maxLeft = Math.max(
    ...bins.map((bin) =>
      Math.max(Math.abs(bin.shortCost || 0), Math.abs(bin.longLiq || 0))
    ),
    1
  )
  const maxRight = Math.max(
    ...bins.map((bin) =>
      Math.max(Math.abs(bin.longCost || 0), Math.abs(bin.shortLiq || 0))
    ),
    1
  )
  const longLiqTotal = bins.reduce((sum, bin) => sum + (bin.longLiq || 0), 0)
  const shortLiqTotal = bins.reduce((sum, bin) => sum + (bin.shortLiq || 0), 0)
  const includedCost = data.cost?.includedPositions || data.costAddrs || 0
  const includedLiq = data.liqAddrs || 0

  return (
    <section className="overflow-hidden rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter shadow-lg">
      <div className="border-b border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-base font-semibold text-nofx-text">
              Cost / Liquidation Heatmap
              <span className="ml-3 text-sm font-normal text-nofx-text-muted">
                position cost distribution · liquidation clusters
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-3 text-sm text-nofx-text-muted">
              <span>{includedCost.toLocaleString()} cost positions</span>
              <span>{includedLiq.toLocaleString()} liquidation prices</span>
              <span>
                mark{' '}
                <span className="font-semibold text-nofx-text">
                  {formatPrice(data.markPrice)}
                </span>
              </span>
            </div>
            {data.liquidation?.reason ? (
              <div className="mt-2 text-sm text-nofx-gold">
                Liquidation prices use latest snapshot; incremental trades can
                lag.
              </div>
            ) : null}
          </div>
          <div className="rounded-full bg-nofx-success/10 px-3 py-1 text-xs font-semibold text-nofx-success">
            live
          </div>
        </div>
      </div>

      <div className="px-5 py-5">
        <div className="mb-4 flex flex-wrap justify-center gap-4 text-sm text-nofx-text-muted">
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-nofx-success/70" />
            Long cost
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm bg-nofx-danger/70" />
            Short cost
          </span>
          <span className="inline-flex items-center gap-1 text-orange-300">
            <span className="h-3 w-3 rounded-sm bg-orange-400" />
            Long liquidation
          </span>
          <span className="inline-flex items-center gap-1 text-nofx-gold">
            <span className="h-3 w-3 rounded-sm bg-nofx-gold" />
            Short liquidation
          </span>
        </div>

        <div className="relative rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper px-4 py-5">
          <ChartGridLines />
          <div className="relative z-10 max-h-[720px] space-y-1 overflow-y-auto pr-2">
            {bins.map((bin, index) => (
              <HeatmapChartRow
                key={`${binPrice(bin)}-${index}`}
                bin={bin}
                maxLeft={maxLeft}
                maxRight={maxRight}
                markPrice={data.markPrice}
              />
            ))}
          </div>
          <div className="relative z-10 mt-4 grid grid-cols-[78px_minmax(0,1fr)] items-center gap-3 text-xs text-nofx-text-muted">
            <div />
            <div className="grid grid-cols-5 font-mono">
              <span>{formatMoney(maxLeft)}</span>
              <span className="text-center">{formatMoney(maxLeft / 2)}</span>
              <span className="text-center">$0</span>
              <span className="text-center">{formatMoney(maxRight / 2)}</span>
              <span className="text-right">{formatMoney(maxRight)}</span>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <DetailMetricCard
            label="Flush fuel below"
            value={formatMoney(longLiqTotal)}
            note="Long liquidations can force sell into downside breaks."
            tone="red"
          />
          <DetailMetricCard
            label="Squeeze fuel above"
            value={formatMoney(shortLiqTotal)}
            note="Short liquidations can force buy into upside breaks."
            tone="cyan"
          />
          <DetailMetricCard
            label="Bin step"
            value={formatNumber(data.binStep, 4)}
            note={`${bins.length} active price bins returned.`}
            tone="neutral"
          />
        </div>
      </div>
    </section>
  )
}


// Truthful strategy list: only engine-managed rows are "running".
// Backtests are results, drafts are compiled-but-undeployed.
interface TruthRow {
  id: string
  name: string
  description?: string | null
  kind?: string | null
}

function StrategyTruthList({
  strategies,
  selectedId,
  onSelect,
}: {
  strategies: TruthRow[]
  selectedId: string | null
  onSelect: (s: TruthRow) => void
}) {
  const seen = new Set<string>()
  const rows = strategies.filter((r) => {
    const key = r.name.trim().toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const running = rows.filter((r) => (r.kind ?? '') === 'nofx-studio')
  const backtests = rows.filter((r) => (r.kind ?? '') === 'studio-backtest')
  const drafts = rows.filter(
    (r) => ['studio-draft', 'condition_dsl', 'ai-draft', 'studio-artifact'].includes(r.kind ?? '') && !running.includes(r) && !backtests.includes(r)
  )
  const card = (strategy: TruthRow, badge: string, badgeCls: string) => (
    <button
      key={strategy.id}
      type="button"
      onClick={() => onSelect(strategy)}
      className={`w-full rounded-lg border px-3 py-3 text-left transition ${
        selectedId === strategy.id
          ? 'border-nofx-gold bg-nofx-gold/10'
          : 'border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter hover:border-[rgba(25,36,52,0.24)]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="line-clamp-2 text-sm font-medium text-nofx-text">{strategy.name}</span>
        <span className={`shrink-0 rounded-sm px-1.5 py-0.5 text-[10px] ${badgeCls}`}>{badge}</span>
      </div>
      {strategy.description ? (
        <div className="mt-1 line-clamp-2 text-xs text-nofx-text-muted">{strategy.description}</div>
      ) : null}
    </button>
  )
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wide text-nofx-success">
          Running in Nautilus ({running.length})
        </div>
        <div className="space-y-2">
          {running.length === 0 ? (
            <div className="px-2 text-xs text-nofx-text-muted">Nothing deployed right now.</div>
          ) : (
            running.map((r) => card(r, 'Live', 'bg-nofx-success/15 text-nofx-success'))
          )}
        </div>
      </div>
      <div>
        <div className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wide text-nofx-text-muted">
          Compiled drafts ({drafts.length})
        </div>
        <div className="space-y-2">
          {drafts.length === 0 ? (
            <div className="px-2 text-xs text-nofx-text-muted">No drafts. Convert one on the AI tab.</div>
          ) : (
            drafts.map((r) => card(r, 'Draft', 'bg-nofx-text-muted/15 text-nofx-text-muted'))
          )}
        </div>
        <div className="mt-1 px-2 text-[10px] text-nofx-text-muted">
          Drafts compile on the engine but are not yet wired to the deployment pipeline.
        </div>
      </div>
      <div>
        <div className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wide text-nofx-text-muted">
          Backtest results ({backtests.length})
        </div>
        <div className="space-y-2">
          {backtests.map((r) => card(r, 'Backtest', 'bg-amber-500/15 text-amber-600'))}
        </div>
        <div className="mt-1 px-2 text-[10px] text-nofx-text-muted">
          Historical results only — not tradeable. Convert the idea on the AI tab to deploy it.
        </div>
      </div>
    </div>
  )
}


function StrategyStatusStrip({ strategies }: { strategies: { name: string; kind?: string | null }[] }) {
  const seen = new Set<string>()
  const rows = strategies.filter((r) => {
    const k = r.name.trim().toLowerCase()
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const running = rows.filter((r) => (r.kind ?? '') === 'nofx-studio')
  const backtests = rows.filter((r) => (r.kind ?? '') === 'studio-backtest')
  const drafts = rows.filter((r) => ['studio-draft', 'condition_dsl', 'ai-draft'].includes(r.kind ?? ''))
  return (
    <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter p-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="font-semibold text-nofx-text">Engine status</span>
        <span className="flex items-center gap-1.5 text-nofx-success">
          <span className="h-1.5 w-1.5 rounded-full bg-nofx-success" />
          Running in Nautilus: {running.length === 0 ? 'none' : running.map((r) => r.name).join(', ')}
        </span>
        <span className="text-nofx-text-muted">Drafts: {drafts.length}</span>
        <span className="text-nofx-text-muted">Backtest results: {backtests.length} (not tradeable)</span>
      </div>
      <div className="mt-1.5 text-xs text-nofx-text-muted">
        Backtests are historical results only. Convert a strategy on the AI tab, then compile it to deploy it to paper.
      </div>
    </div>
  )
}

type LabStep = 'edit' | 'run'

interface LabForm {
  name: string
  symbol: string
  cadence: StudioCadence
  bars: number
  indicator: StudioIndicatorKind
  period: number
  entryOp: StudioCrossOp
  entryValue: number
  exitOp: StudioCrossOp
  exitValue: number
  maxPositions: number
  maxOrderValue: string
  maxDailyLoss: string
  maxGrossExposure: string
}

// Verified live 2026-12-08: datafeed must be one of ibkr|kalshi|pmus|sim.
// OHLC backtest lanes: 5m->binance-btc5m, 15m->massive-btc15m (KXBTC15M.KALSHI),
// 1d->openbb-spy-daily (SPY.NYSE). VOO/QQQ 1m snapshots exist but the OHLC
// executor does not support them yet — the engine refuses with an explicit error.
const labSymbols = ['SPY.NYSE', 'VOO.NYSE', 'QQQ.NASDAQ', 'KXBTC15M.KALSHI']
const labCadences: StudioCadence[] = ['1m', '5m', '15m', '1d']
const LANE_DATASET: Partial<Record<StudioCadence, string>> = {
  '5m': 'binance-btc5m',
  '15m': 'massive-btc15m',
  '1d': 'openbb-spy-daily',
}
const labCrossOps: StudioCrossOp[] = ['crosses_below', 'crosses_above']
const labSteps: Array<{ id: LabStep; label: string }> = [
  { id: 'edit', label: '1 · Edit' },
  { id: 'run', label: '2 · Draft, compile, backtest' },
]
const labRiskDefaults = {
  maxPositions: 1,
  maxOrderValue: '500.00',
  maxDailyLoss: '100.00',
  maxGrossExposure: '500.00',
}
const labInputClass =
  'w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text'
const labPanelClass =
  'rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter p-4'

// Product law: no pre-baked templates — the lab starts from a blank form.
const labBlankForm: LabForm = {
  ...labRiskDefaults,
  name: '',
  symbol: 'KXBTC15M.KALSHI',
  cadence: '15m',
  bars: 10080,
  indicator: 'rsi',
  period: 14,
  entryOp: 'crosses_below',
  entryValue: 30,
  exitOp: 'crosses_above',
  exitValue: 60,
}

function buildStudioDraft(form: LabForm): StudioDraftV1 {
  // Entry and exit share one indicator; the draft schema has no second indicator on the right side.
  const left = { indicator: form.indicator, params: { period: form.period } }
  return {
    schema_version: 1,
    name: form.name.trim() || 'Nautilus lab draft',
    universe: {
      asset_class: form.symbol.endsWith('.KALSHI') ? 'prediction' : 'equity',
      symbols: [form.symbol],
      datafeed: form.symbol.endsWith('.KALSHI') ? 'kalshi' : 'ibkr',
    },
    signals: {
      cadence: form.cadence,
      bars: form.bars,
      indicators: [{ kind: form.indicator, period: form.period }],
      entry: { all: [{ left, op: form.entryOp, right: { value: form.entryValue } }] },
      exit: { all: [{ left, op: form.exitOp, right: { value: form.exitValue } }] },
    },
    decision: {
      mode: 'deterministic',
      custom_prompt: null,
      prompt_sections: null,
      min_confidence: 0,
    },
    risk: {
      max_positions: form.maxPositions,
      max_order_value: form.maxOrderValue,
      max_daily_loss: form.maxDailyLoss,
      max_gross_exposure: form.maxGrossExposure,
    },
    baseline: null,
  }
}

// Verified snapshot rows carry no id; catalog_path is assumed to be the snapshot_id until confirmed.
const snapshotId = (snapshot: StudioSnapshot) => snapshot.id ?? snapshot.catalog_path

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

const orDash = (value: unknown) =>
  value === null || value === undefined || value === '' ? '-' : String(value)

const formatPercent = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)}%` : '-'

const toneFor = (value: number | undefined) =>
  typeof value !== 'number' || !Number.isFinite(value)
    ? undefined
    : value >= 0
      ? 'up'
      : 'down'

function formatElapsed(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const rest = String(seconds % 60).padStart(2, '0')
  return minutes > 0 ? `${minutes}m ${rest}s` : `${seconds}s`
}

function LabField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="space-y-2">
      <span className="text-xs text-nofx-text-muted">{label}</span>
      {children}
    </label>
  )
}

function LabMetric({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone?: 'up' | 'down'
}) {
  const toneClass =
    tone === 'up' ? 'text-nofx-success' : tone === 'down' ? 'text-nofx-danger' : 'text-nofx-text'
  return (
    <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2">
      <div className="text-xs text-nofx-text-muted">{label}</div>
      <div className={`mt-1 font-mono text-base ${toneClass}`}>{value}</div>
    </div>
  )
}

function LabProvenanceRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <dt className="w-20 shrink-0 text-nofx-text-muted">{label}</dt>
      <dd className="min-w-0 break-all text-nofx-text">{value}</dd>
    </div>
  )
}

function EquityCurveChart({
  curve,
  startingEquity,
}: {
  curve: Array<[string, number]>
  startingEquity: number
}) {
  const points = curve.filter(([, value]) => Number.isFinite(value))
  if (points.length < 2) {
    return (
      <div className="py-8 text-center text-sm text-nofx-text-muted">
        Not enough points to draw an equity curve.
      </div>
    )
  }

  const width = 640
  const height = 200
  const pad = 8
  const values = points.map(([, value]) => value)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = high - low || 1
  const x = (index: number) => pad + (index / (points.length - 1)) * (width - pad * 2)
  const y = (value: number) => pad + (1 - (value - low) / span) * (height - pad * 2)
  const line = points
    .map(([, value], index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`)
    .join(' ')
  const up = values[values.length - 1] >= values[0]
  const baselineY =
    Number.isFinite(startingEquity) && startingEquity >= low && startingEquity <= high
      ? y(startingEquity)
      : null

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-52 w-full"
        role="img"
        aria-label="Equity curve"
      >
        {baselineY !== null ? (
          <line
            x1={pad}
            x2={width - pad}
            y1={baselineY}
            y2={baselineY}
            stroke="currentColor"
            strokeDasharray="4 4"
            className="text-nofx-text-muted/50"
          />
        ) : null}
        <polyline
          points={line}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinejoin="round"
          className={up ? 'text-nofx-success' : 'text-nofx-danger'}
        />
      </svg>
      <div className="mt-1 flex justify-between font-mono text-xs text-nofx-text-muted">
        <span>{points[0][0]}</span>
        <span>
          high {formatMoney(high)} · low {formatMoney(low)}
        </span>
        <span>{points[points.length - 1][0]}</span>
      </div>
    </div>
  )
}

function LabResult({ result }: { result: StudioBacktestResult }) {
  const { metrics, dataset } = result
  const startEquity = Number(metrics.starting_equity)
  const endEquity = Number(metrics.ending_equity)
  const pnl = Number(metrics.pnl)
  const pnlPct = startEquity ? (pnl / startEquity) * 100 : undefined
  const curve = (result.equity_curve || []).map(
    (p) =>
      [new Date(p.ts * 1000).toISOString().slice(0, 10), Number(p.equity)] as [string, number]
  )
  return (
    <div className="space-y-4">
      <EquityCurveChart curve={curve} startingEquity={startEquity} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <LabMetric label="Start equity" value={formatMoney(startEquity)} />
        <LabMetric label="End equity" value={formatMoney(endEquity)} />
        <LabMetric label="PnL" value={formatMoney(pnl)} tone={toneFor(pnl)} />
        <LabMetric label="PnL %" value={formatPercent(pnlPct)} tone={toneFor(pnlPct)} />
        <LabMetric label="Max drawdown" value={formatMoney(Number(metrics.max_drawdown))} />
        <LabMetric label="Fees" value={formatMoney(Number(metrics.fees))} />
        <LabMetric label="Fills" value={orDash(metrics.filled)} />
        <LabMetric label="Intervals" value={orDash(metrics.intervals)} />
      </div>
      <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg p-3">
        <div className="mb-2 font-mono text-[11px] tracking-wider text-nofx-text-muted">
          PROVENANCE
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 font-mono text-xs md:grid-cols-2">
          <LabProvenanceRow label="run" value={result.id} />
          <LabProvenanceRow label="dataset" value={orDash(dataset.id)} />
          <LabProvenanceRow label="sha256" value={orDash(dataset.sha256)} />
          <LabProvenanceRow label="rows" value={orDash(dataset.rows)} />
          <LabProvenanceRow
            label="range"
            value={curve.length ? `${curve[0][0]} → ${curve[curve.length - 1][0]}` : '—'}
          />
          <LabProvenanceRow label="instrument" value={orDash(dataset.instrument_id)} />
          <LabProvenanceRow label="lane" value={orDash(result.params?.lane)} />
          <LabProvenanceRow label="executor" value={orDash(result.executor)} />
        </dl>
      </div>
    </div>
  )
}

function NautilusBacktestLab() {
  const [step, setStep] = useState<LabStep>('edit')
  const [form, setForm] = useState<LabForm>(labBlankForm)
  const [draft, setDraft] = useState<StudioStrategyRow | null>(null)
  const [compiled, setCompiled] = useState<StudioCompileResult | null>(null)
  const [snapshots, setSnapshots] = useState<StudioSnapshot[]>([])
  const [snapshotKey, setSnapshotKey] = useState('')
  const [result, setResult] = useState<StudioBacktestResult | null>(null)
  const [busy, setBusy] = useState<'' | 'prepare' | 'backtest'>('')
  const [error, setError] = useState('')
  const [startedAt, setStartedAt] = useState(0)
  const [now, setNow] = useState(0)

  // Ticks only while a backtest is in flight; the request itself is not tied to this render.
  useEffect(() => {
    if (busy !== 'backtest') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [busy])

  const elapsedSeconds =
    busy === 'backtest' ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0

  const patch = (changes: Partial<LabForm>) =>
    setForm((prev) => ({ ...prev, ...changes }))

  const resetResults = () => {
    setDraft(null)
    setCompiled(null)
    setSnapshots([])
    setSnapshotKey('')
    setResult(null)
    setError('')
  }

  const formValid =
    form.bars > 0 &&
    form.period > 0 &&
    form.maxPositions > 0 &&
    Number.isFinite(form.entryValue) &&
    Number.isFinite(form.exitValue)

  const prepareDraft = async () => {
    if (busy) return
    resetResults()
    setBusy('prepare')
    setStep('run')
    try {
      const created = await api.createStudioStrategy(buildStudioDraft(form))
      setDraft(created)
      setCompiled(await api.compileStudioStrategy(created.id))
      const found = await api.getStudioSnapshots(created.id)
      setSnapshots(found)
      // Prefer the snapshot matching this cadence's replay lane; the engine
      // refuses mismatches, so a wrong auto-pick guarantees a 422.
      const laneDataset = LANE_DATASET[form.cadence]
      const matched = laneDataset
        ? found.find((s) => String(s.dataset) === laneDataset)
        : undefined
      const chosen = matched ?? found[0]
      setSnapshotKey(chosen ? snapshotId(chosen) : '')
    } catch (err) {
      setError(errorMessage(err))
      setStep('edit')
    } finally {
      setBusy('')
    }
  }

  const runBacktest = async () => {
    if (!draft || !snapshotKey || busy) return
    const began = Date.now()
    setStartedAt(began)
    setNow(began)
    setBusy('backtest')
    setError('')
    setResult(null)
    try {
      setResult(await api.runStudioBacktest(draft.id, snapshotKey))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy('')
    }
  }

  return (
    <section className={labPanelClass}>
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-nofx-text">Nautilus backtest lab</h2>
        <p className="mt-1 text-xs text-nofx-text-muted">
          Draft, compile, pick a snapshot, and backtest against the Studio API.
        </p>
      </div>

      <ol className="mb-4 flex flex-wrap gap-2">
        {labSteps.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              disabled={item.id === 'run' && !draft}
              onClick={() => setStep(item.id)}
              className={`rounded-lg border px-3 py-2 text-xs transition disabled:cursor-not-allowed disabled:opacity-45 ${
                step === item.id
                  ? 'border-nofx-gold bg-nofx-gold/10 text-nofx-text'
                  : 'border-[rgba(25,36,52,0.14)] text-nofx-text-muted hover:border-[rgba(25,36,52,0.24)]'
              }`}
            >
              {item.label}
            </button>
          </li>
        ))}
      </ol>

      {error ? (
        <div className="mb-4 rounded-lg border border-nofx-danger/30 bg-nofx-danger/10 px-3 py-2 text-sm text-nofx-danger">
          {error}
        </div>
      ) : null}

      {step === 'edit' ? (
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-4">
            <LabField label="Draft name">
              <input
                value={form.name}
                onChange={(event) => patch({ name: event.target.value })}
                className={labInputClass}
              />
            </LabField>
            <LabField label="Symbol">
              <select
                value={form.symbol}
                onChange={(event) => patch({ symbol: event.target.value })}
                className={labInputClass}
              >
                {labSymbols.map((symbol) => (
                  <option key={symbol} value={symbol}>
                    {symbol}
                  </option>
                ))}
              </select>
            </LabField>
            <LabField label="Cadence">
              <select
                value={form.cadence}
                onChange={(event) =>
                  patch({ cadence: event.target.value as StudioCadence })
                }
                className={labInputClass}
              >
                {labCadences.map((cadence) => (
                  <option key={cadence} value={cadence}>
                    {cadence}
                  </option>
                ))}
              </select>
            </LabField>
            <LabField label="Bars">
              <input
                type="number"
                min={1}
                value={form.bars}
                onChange={(event) => patch({ bars: Number(event.target.value) })}
                className={labInputClass}
              />
            </LabField>
            <LabField label="Indicator">
              <select
                value={form.indicator}
                onChange={(event) =>
                  patch({ indicator: event.target.value as StudioIndicatorKind })
                }
                className={labInputClass}
              >
                <option value="rsi">RSI</option>
                <option value="sma">SMA</option>
              </select>
            </LabField>
            <LabField label="Period">
              <input
                type="number"
                min={1}
                value={form.period}
                onChange={(event) => patch({ period: Number(event.target.value) })}
                className={labInputClass}
              />
            </LabField>
            <LabField label="Entry rule">
              <select
                value={form.entryOp}
                onChange={(event) => patch({ entryOp: event.target.value as StudioCrossOp })}
                className={labInputClass}
              >
                {labCrossOps.map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
            </LabField>
            <LabField label="Entry value">
              <input
                type="number"
                step="any"
                value={form.entryValue}
                onChange={(event) => patch({ entryValue: Number(event.target.value) })}
                className={labInputClass}
              />
            </LabField>
            <LabField label="Exit rule">
              <select
                value={form.exitOp}
                onChange={(event) => patch({ exitOp: event.target.value as StudioCrossOp })}
                className={labInputClass}
              >
                {labCrossOps.map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
            </LabField>
            <LabField label="Exit value">
              <input
                type="number"
                step="any"
                value={form.exitValue}
                onChange={(event) => patch({ exitValue: Number(event.target.value) })}
                className={labInputClass}
              />
            </LabField>
            <LabField label="Max positions">
              <input
                type="number"
                min={1}
                value={form.maxPositions}
                onChange={(event) => patch({ maxPositions: Number(event.target.value) })}
                className={labInputClass}
              />
            </LabField>
            <LabField label="Max order value">
              <input
                value={form.maxOrderValue}
                onChange={(event) => patch({ maxOrderValue: event.target.value })}
                className={labInputClass}
              />
            </LabField>
            <LabField label="Max daily loss">
              <input
                value={form.maxDailyLoss}
                onChange={(event) => patch({ maxDailyLoss: event.target.value })}
                className={labInputClass}
              />
            </LabField>
            <LabField label="Max gross exposure">
              <input
                value={form.maxGrossExposure}
                onChange={(event) => patch({ maxGrossExposure: event.target.value })}
                className={labInputClass}
              />
            </LabField>
          </div>
          {form.indicator === 'sma' ? (
            <p className="text-xs text-nofx-text-muted">
              SMA rules compare against a fixed value, not another indicator, so set the
              level near the current price.
            </p>
          ) : null}
          <button
            type="button"
            onClick={prepareDraft}
            disabled={!formValid || busy !== ''}
            className="inline-flex items-center gap-2 rounded-lg bg-nofx-gold px-3 py-2 text-sm font-semibold text-nofx-bg disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy === 'prepare' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            Create draft and compile
          </button>
        </div>
      ) : null}

      {step === 'run' ? (
        <div className="space-y-4">
          {busy === 'prepare' ? (
            <div className="flex items-center gap-2 text-sm text-nofx-text-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              Creating draft, compiling, loading snapshots…
            </div>
          ) : null}

          {draft && compiled ? (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg p-3 text-xs">
                <div className="text-nofx-text-muted">Draft</div>
                <div className="mt-1 font-mono text-nofx-text">
                  {draft.name} · id {draft.id} · rev {draft.revision}
                </div>
                <div className="mt-2 text-nofx-text-muted">Artifact</div>
                <div className="mt-1 break-all font-mono text-nofx-text">
                  {compiled.artifact_hash}
                </div>
                <div className="mt-2 text-nofx-text-muted">Instruments</div>
                <div className="mt-1 font-mono text-nofx-text">
                  {compiled.nautilus.instrument_ids.join(', ')}
                </div>
              </div>

              <div className="space-y-2">
                <LabField label="Snapshot">
                  <select
                    value={snapshotKey}
                    onChange={(event) => setSnapshotKey(event.target.value)}
                    disabled={snapshots.length === 0 || busy !== ''}
                    className={`${labInputClass} disabled:opacity-45`}
                  >
                    {snapshots.map((snapshot) => (
                      <option key={snapshotId(snapshot)} value={snapshotId(snapshot)}>
                        {snapshot.instrument_id} · {snapshot.event_start} →{' '}
                        {snapshot.event_end} · {snapshot.engine_events} events
                      </option>
                    ))}
                  </select>
                </LabField>
                {snapshots.length === 0 ? (
                  <p className="text-xs text-nofx-text-muted">
                    No snapshots for this strategy yet.
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {draft && compiled ? (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={runBacktest}
                disabled={!snapshotKey || busy !== ''}
                className="inline-flex items-center gap-2 rounded-lg bg-nofx-gold px-3 py-2 text-sm font-semibold text-nofx-bg disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy === 'backtest' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                Run backtest
              </button>
              {busy === 'backtest' ? (
                <span className="font-mono text-xs text-nofx-text-muted">
                  Running backtest · {formatElapsed(elapsedSeconds)} elapsed
                </span>
              ) : null}
            </div>
          ) : null}

          {result ? <LabResult result={result} /> : null}
        </div>
      ) : null}
    </section>
  )
}

export function StrategyStudioPage() {
  const { token: shellToken } = useAuth()
  // ALG-3480: control-plane token = algobots-api JWT when present
  const token = localStorage.getItem('api_token') || shellToken
  const { language } = useLanguage()
  // ALG-3472: navigate unused after removing Autopilot redirect
  const [strategies, setStrategies] = useState<Strategy[]>([])
  const [selectedStrategy, setSelectedStrategy] = useState<Strategy | null>(
    null
  )
  const [editingConfig, setEditingConfig] = useState<StrategyConfig | null>(
    null
  )
  const [symbols, setSymbols] = useState<MarketSymbol[]>([])
  const [signals, setSignals] = useState<VergexSignalItem[]>([])
  const [detailSignal, setDetailSignal] = useState<VergexSignalItem | null>(
    null
  )
  const [directionCurrent, setDirectionCurrent] =
    useState<VergexDirectionCurrentResponse | null>(null)
  const [directionHistory, setDirectionHistory] =
    useState<VergexDirectionHistoryResponse | null>(null)
  const [heatmap, setHeatmap] = useState<VergexHeatmapResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [symbolsLoading, setSymbolsLoading] = useState(false)
  const [symbolsError, setSymbolsError] = useState('')
  const [signalsLoading, setSignalsLoading] = useState(false)
  const [signalsError, setSignalsError] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [detailLiqBand, setDetailLiqBand] = useState('15')
  const [listMode, setListMode] = useState<ListMode>('claw402')
  const [hasChanges, setHasChanges] = useState(false)

  const aiConfig = editingConfig?.ai_config || null
  const coinSource = aiConfig?.coin_source
  const indicators = aiConfig?.indicators
  const risk = aiConfig?.risk_control
  const selectedSymbols = coinSource?.static_coins || []
  const scope = 'all' as Scope
  const activeProfile = profileFromRisk(risk)

  const signalMap = useMemo(() => {
    const map = new Map<string, VergexSignalItem>()
    for (const item of signals) {
      map.set(normalizeSymbol(item.symbol), item)
    }
    return map
  }, [signals])

  const visibleSymbols = useMemo(() => {
    const tradefi = symbols.filter((item) => item.category !== 'crypto')
    const scoped =
      scope === 'all'
        ? tradefi
        : tradefi.filter((item) => item.category === scope)
    return [...scoped].sort((a, b) => {
      const aSignal = signalMap.get(normalizeSymbol(a.symbol))
      const bSignal = signalMap.get(normalizeSymbol(b.symbol))
      const aRank = aSignal?.rank || Number.MAX_SAFE_INTEGER
      const bRank = bSignal?.rank || Number.MAX_SAFE_INTEGER
      if (aRank !== bRank) return aRank - bRank
      return (b.volume_24h || 0) - (a.volume_24h || 0)
    })
  }, [scope, signalMap, symbols])

  const visibleSignalItems = useMemo(() => {
    const scoped =
      scope === 'all'
        ? signals
        : signals.filter((item) => item.category === scope)
    return scoped.slice().sort(compareSignalItems)
  }, [scope, signals])

  const selectedSet = useMemo(
    () => new Set(selectedSymbols.map(normalizeSymbol)),
    [selectedSymbols]
  )

  const loadStrategies = useCallback(
    async (preferredStrategyId?: string) => {
      if (!token) return
      setLoading(true)
      try {
        const result = await api.getStrategies()
        setStrategies(result)
        const next =
          (preferredStrategyId
            ? result.find((item) => item.id === preferredStrategyId)
            : null) ||
          result.find((item) => item.is_active) ||
          result[0] ||
          null
        setSelectedStrategy(next)
        setEditingConfig(next ? simplifyConfig(next.config) : null)
        setHasChanges(false)
      } catch (err) {
        notify.error(
          err instanceof Error ? err.message : 'Failed to load strategies'
        )
      } finally {
        setLoading(false)
      }
    },
    [token]
  )

  const loadSymbols = useCallback(async () => {
    setSymbolsLoading(true)
    setSymbolsError('')
    try {
      const result = await api.getSymbols('hyperliquid-xyz')
      setSymbols(result.symbols || [])
    } catch (err) {
      setSymbolsError(
        err instanceof Error ? err.message : 'Symbol list unavailable'
      )
    } finally {
      setSymbolsLoading(false)
    }
  }, [])

  const loadSignals = useCallback(async () => {
    if (!token) return
    setSignalsLoading(true)
    setSignalsError('')
    try {
      const result =
        await api.getVergexDirectionChangeLeaderboard(claw402BoardLimit)
      setSignals(result.items || [])
      setListMode('claw402')
    } catch (err) {
      setSignalsError(
        err instanceof Error ? err.message : 'Claw402.ai board unavailable'
      )
    } finally {
      setSignalsLoading(false)
    }
  }, [token])

  const loadSignalDetail = useCallback(
    async (item: VergexSignalItem, bandOverride?: string) => {
      if (!token) return
      const nextBand =
        bandOverride || detailLiqBand || coinSource?.vergex_liq_band || '15'
      const params = {
        marketType: signalMarketType(item),
        symbol: strategySymbolForSignal(item),
        chain: 'mainnet',
        liqBand: nextBand,
      }

      setDetailLiqBand(nextBand)
      setDetailSignal(item)
      setDirectionCurrent(null)
      setDirectionHistory(null)
      setHeatmap(null)
      setDetailError('')
      setDetailLoading(true)

      window.requestAnimationFrame(() => {
        document
          .getElementById('claw402-detail-panel')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })

      const [currentResult, historyResult, heatmapResult] =
        await Promise.allSettled([
          api.getVergexDirectionChangeCurrent(item.symbol),
          api.getVergexDirectionChangeHistory(item.symbol, 'all', 1, 20),
          api.getVergexCostLiquidationHeatmap(params),
        ])

      const errors: string[] = []
      if (currentResult.status === 'fulfilled') {
        setDirectionCurrent(currentResult.value)
      } else {
        errors.push(
          `Current direction: ${
            currentResult.reason instanceof Error
              ? currentResult.reason.message
              : 'unavailable'
          }`
        )
      }

      if (historyResult.status === 'fulfilled') {
        setDirectionHistory(historyResult.value)
      } else {
        errors.push(
          `Direction history: ${historyResult.reason instanceof Error ? historyResult.reason.message : 'unavailable'}`
        )
      }

      if (heatmapResult.status === 'fulfilled') {
        setHeatmap(heatmapResult.value)
      } else {
        errors.push(
          `Heatmap: ${
            heatmapResult.reason instanceof Error
              ? heatmapResult.reason.message
              : 'unavailable'
          }`
        )
      }

      setDetailError(errors.join(' · '))
      setDetailLoading(false)
    },
    [coinSource?.vergex_liq_band, detailLiqBand, token]
  )

  useEffect(() => {
    void loadStrategies()
    void loadSymbols()
    void loadSignals()
  }, [loadStrategies, loadSymbols, loadSignals])

  const patchAI = (patch: Partial<AIStrategyConfig>) => {
    setEditingConfig((prev) => {
      const base = simplifyConfig(prev)
      return {
        ...base,
        language: language as 'zh' | 'en',
        ai_config: {
          ...base.ai_config!,
          ...patch,
        },
      }
    })
    setHasChanges(true)
  }

  const patchCoinSource = (patch: Partial<CoinSourceConfig>) => {
    patchAI({
      coin_source: defaultCoinSource({
        ...coinSource,
        ...patch,
      }),
    })
  }

  const patchIndicators = (patch: Partial<IndicatorConfig>) => {
    patchAI({
      indicators: defaultIndicators({
        ...indicators,
        ...patch,
      }),
    })
  }

  const patchRisk = (patch: Partial<RiskControlConfig>) => {
    patchAI({
      risk_control: defaultRisk({
        ...risk,
        ...patch,
      }),
    })
  }

  const patchPromptSection = (key: PromptSectionKey, value: string) => {
    const next: PromptSectionsConfig = {
      ...(aiConfig?.prompt_sections || {}),
      [key]: value,
    }
    patchAI({ prompt_sections: compactPromptSections(next) })
  }

  // ALG-3472: createStrategy disabled — calls upstream Autopilot backends we don't run

  const saveStrategy = async (
    activateAfter = false,
    overrideConfig?: StrategyConfig,
    successMessage?: string
  ) => {
    if (!token || !selectedStrategy || (!editingConfig && !overrideConfig))
      return
    setSaving(true)
    try {
      const config = simplifyConfig(overrideConfig || editingConfig)
      config.language = language as 'zh' | 'en'
      // Only filled sections are sent (never null); previously stored ones the
      // user blanked go out as "" because the backend merges over the old config.
      const promptSections = buildPromptSectionsPayload(
        config.ai_config?.prompt_sections,
        resolveAIConfig(selectedStrategy.config)?.prompt_sections
      )
      if (config.ai_config) {
        if (promptSections) config.ai_config.prompt_sections = promptSections
        else delete config.ai_config.prompt_sections
      }
      const response = await fetch(
        `${API_BASE}/api/strategies/${selectedStrategy.id}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            name: selectedStrategy.name,
            description: selectedStrategy.description,
            config,
            is_public: selectedStrategy.is_public,
            config_visible: selectedStrategy.config_visible,
          }),
        }
      )
      if (!response.ok) throw new Error('Failed to save strategy')
      if (activateAfter) {
        await api.activateStrategy(selectedStrategy.id)
      }
      setHasChanges(false)
      notify.success(
        successMessage ||
          (activateAfter
            ? text(
                language,
                'Strategy saved and activated',
                'Strategy saved and activated'
              )
            : text(language, 'Strategy saved', 'Strategy saved'))
      )
      await loadStrategies(selectedStrategy.id)
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : 'Failed to save strategy'
      )
    } finally {
      setSaving(false)
    }
  }

  // ALG-3472: buildUnifiedClaw402Config, startUnifiedClaw402Agent disabled — call upstream Autopilot backends we don't run

  const activateStrategy = async () => {
    if (!selectedStrategy) return
    try {
      await api.activateStrategy(selectedStrategy.id)
      notify.success(text(language, 'Strategy activated', 'Strategy activated'))
      await loadStrategies(selectedStrategy.id)
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : 'Failed to activate strategy'
      )
    }
  }

  const deleteStrategy = async () => {
    if (!selectedStrategy || selectedStrategy.is_active) return
    const ok = await confirmToast(
      text(language, 'Delete this strategy?', 'Delete this strategy?'),
      {
        title: text(language, 'Confirm delete', 'Confirm delete'),
        okText: text(language, 'Delete', 'Delete'),
        cancelText: text(language, 'Cancel', 'Cancel'),
      }
    )
    if (!ok) return
    try {
      await api.deleteStrategy(selectedStrategy.id)
      notify.success(text(language, 'Strategy deleted', 'Strategy deleted'))
      await loadStrategies()
    } catch (err) {
      notify.error(
        err instanceof Error ? err.message : 'Failed to delete strategy'
      )
    }
  }

  const toggleSymbol = (symbol: string) => {
    const normalized = normalizeSymbol(symbol)
    const next = selectedSet.has(normalized)
      ? selectedSymbols.filter((item) => normalizeSymbol(item) !== normalized)
      : [...selectedSymbols, symbol].slice(0, 10)
    const nextLimit =
      next.length > 0
        ? Math.min(next.length, 10)
        : Math.min(Math.max(coinSource?.vergex_limit || 5, 5), 10)
    patchCoinSource({
      static_coins: next,
      vergex_limit: nextLimit,
      vergex_market_type: 'all',
    })
  }

  const setScope = (nextScope: Scope) => {
    patchCoinSource({
      hyper_rank_category: nextScope,
      static_coins: [],
      vergex_market_type: 'all',
    })
  }

  const setTimeframe = (timeframe: string) => {
    patchIndicators({
      klines: {
        primary_timeframe: timeframe,
        primary_count: indicators?.klines.primary_count || 30,
        enable_multi_timeframe: false,
        selected_timeframes: [timeframe],
      },
    })
  }

  const setBarCount = (count: number) => {
    patchIndicators({
      klines: {
        primary_timeframe: indicators?.klines.primary_timeframe || '15m',
        primary_count: count,
        enable_multi_timeframe: false,
        selected_timeframes: [indicators?.klines.primary_timeframe || '15m'],
      },
    })
  }

  const setLeverage = (leverage: number) => {
    patchRisk({
      btc_eth_max_leverage: leverage,
      altcoin_max_leverage: leverage,
    })
  }

  const applyProfile = (profile: (typeof profileOptions)[number]) => {
    setEditingConfig((prev) => {
      const base = simplifyConfig(prev)
      const currentAI = base.ai_config!
      return {
        ...base,
        language: language as 'zh' | 'en',
        ai_config: {
          ...currentAI,
          coin_source: defaultCoinSource({
            ...currentAI.coin_source,
            vergex_limit: profile.topN,
          }),
          indicators: defaultIndicators({
            ...currentAI.indicators,
            klines: {
              primary_timeframe: profile.timeframe,
              primary_count: profile.bars,
              enable_multi_timeframe: false,
              selected_timeframes: [profile.timeframe],
            },
          }),
          risk_control: defaultRisk({
            ...currentAI.risk_control,
            max_positions: profile.maxPositions,
            btc_eth_max_leverage: profile.leverage,
            altcoin_max_leverage: profile.leverage,
            max_margin_usage: profile.margin,
            min_confidence: profile.confidence,
          }),
          custom_prompt: text(language, profile.promptZh, profile.promptEn),
          // Keep the user's prompt sections; a trading-style preset only
          // changes risk/kline knobs and the strategy note.
          prompt_sections: currentAI.prompt_sections,
        },
      }
    })
    setHasChanges(true)
  }

  if (loading) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-nofx-gold" />
      </div>
    )
  }

  return (
    <DeepVoidBackground className="nofx-strategy min-h-[calc(100vh-72px)] bg-nofx-bg">
      <div className="nofx-strategy-heading border-b border-[rgba(25,36,52,0.14)] bg-nofx-bg px-5 py-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-nofx-text">
              {text(language, 'Strategy', 'Strategy')}
            </h1>
            <p className="mt-1 text-sm text-nofx-text-muted">
              {text(
                language,
                'Configure and monitor live trading strategies.',
                'Configure and monitor live trading strategies.'
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="grid min-h-[calc(100vh-137px)] grid-cols-1">
        <aside className="hidden border-r border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper p-3">
          <div className="mb-2 px-2 text-xs font-medium uppercase tracking-wide text-nofx-text-muted">
            {text(language, 'My strategies', 'My strategies')}
          </div>
          <StrategyTruthList
            strategies={strategies}
            selectedId={selectedStrategy?.id ?? null}
            onSelect={(strategy) => {
              setSelectedStrategy(strategy)
              setEditingConfig(simplifyConfig(strategy.config))
              setHasChanges(false)
            }}
          />
          <div className="hidden space-y-2">
            {strategies.map((strategy) => (
              <button
                key={strategy.id}
                type="button"
                onClick={() => {
                  setSelectedStrategy(strategy)
                  setEditingConfig(simplifyConfig(strategy.config))
                  setHasChanges(false)
                }}
                className={`w-full rounded-lg border px-3 py-3 text-left transition ${
                  selectedStrategy?.id === strategy.id
                    ? 'border-nofx-gold bg-nofx-gold/10'
                    : 'border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter hover:border-[rgba(25,36,52,0.24)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="line-clamp-2 text-sm font-medium text-nofx-text">
                    {strategy.name}
                  </span>
                  {strategy.is_active ? (
                    <span className="rounded-sm bg-nofx-success/15 px-1.5 py-0.5 text-[10px] text-nofx-success">
                      {text(language, 'Active', 'Active')}
                    </span>
                  ) : null}
                </div>
                {strategy.description ? (
                  <div className="mt-1 line-clamp-2 text-xs text-nofx-text-muted">
                    {strategy.description}
                  </div>
                ) : null}
              </button>
            ))}
          </div>
        </aside>

        <main className="overflow-y-auto p-5">
          <div className="mx-auto max-w-7xl space-y-6">
            <StrategyStatusStrip strategies={strategies} />
            <ArmGrid token={token} />
            <CoinflipStrategyCard
              token={token}
              onError={(msg) => notify.error(msg)}
            />
            <PatBStrategyCard
              token={token}
              onError={(msg) => notify.error(msg)}
            />
            <NautilusBacktestLab />
          </div>
          {selectedStrategy && aiConfig && coinSource && indicators && risk ? (
            <div className="mx-auto max-w-7xl space-y-4 mt-6">
              <section className="hidden rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter p-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <input
                      value={selectedStrategy.name}
                      onChange={(event) => {
                        setSelectedStrategy({
                          ...selectedStrategy,
                          name: event.target.value,
                        })
                        setHasChanges(true)
                      }}
                      className="w-full bg-transparent text-lg font-semibold text-nofx-text outline-hidden"
                    />
                    <input
                      value={selectedStrategy.description || ''}
                      onChange={(event) => {
                        setSelectedStrategy({
                          ...selectedStrategy,
                          description: event.target.value,
                        })
                        setHasChanges(true)
                      }}
                      placeholder={text(
                        language,
                        'One-line strategy note',
                        'One-line strategy note'
                      )}
                      className="mt-1 w-full bg-transparent text-sm text-nofx-text-muted outline-hidden placeholder:text-nofx-text-muted/50"
                    />
                    {hasChanges ? (
                      <div className="mt-2 text-xs text-nofx-gold">
                        {text(language, 'Unsaved changes', 'Unsaved changes')}
                      </div>
                    ) : null}
                  </div>
                  <div className="hidden flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => saveStrategy(true)}
                      disabled={saving}
                      className="inline-flex items-center gap-2 rounded-lg bg-nofx-success px-3 py-2 text-sm font-semibold text-nofx-bg disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {saving ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )}
                      {text(language, 'Save and use', 'Save and use')}
                    </button>
                    <button
                      type="button"
                      onClick={() => saveStrategy()}
                      disabled={saving || !hasChanges}
                      className="inline-flex items-center gap-2 rounded-lg bg-nofx-gold px-3 py-2 text-sm font-semibold text-nofx-bg disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {saving ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4" />
                      )}
                      {text(language, 'Save', 'Save')}
                    </button>
                    {!selectedStrategy.is_active ? (
                      <button
                        type="button"
                        onClick={activateStrategy}
                        className="inline-flex items-center gap-2 rounded-lg border border-nofx-success/30 bg-nofx-success/10 px-3 py-2 text-sm text-nofx-success hover:bg-nofx-success/15"
                      >
                        <Check className="h-4 w-4" />
                        {text(language, 'Activate only', 'Activate only')}
                      </button>
                    ) : null}
                    {!selectedStrategy.is_active ? (
                      <button
                        type="button"
                        onClick={deleteStrategy}
                        className="inline-flex items-center gap-2 rounded-lg border border-nofx-danger/25 bg-nofx-danger/10 px-3 py-2 text-sm text-nofx-danger hover:bg-nofx-danger/15"
                      >
                        <Trash2 className="h-4 w-4" />
                        {text(language, 'Delete', 'Delete')}
                      </button>
                    ) : null}
                  </div>
                </div>
              </section>

              

              <details className="hidden rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper p-4">
                <summary className="cursor-pointer text-sm font-semibold text-nofx-text">
                  {text(language, 'Advanced settings', 'Advanced settings')}
                </summary>
                <div className="mt-4 rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter p-4">
                  <div className="mb-3 text-sm font-semibold text-nofx-text">
                    {text(language, 'Trading style', 'Trading style')}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {profileOptions.map((profile) => (
                      <button
                        key={profile.value}
                        type="button"
                        onClick={() => applyProfile(profile)}
                        className={`rounded-lg border px-3 py-2 text-sm transition ${
                          activeProfile === profile.value
                            ? 'border-nofx-gold bg-nofx-gold/10 text-nofx-gold'
                            : 'border-[rgba(25,36,52,0.14)] text-nofx-text-muted hover:text-nofx-text'
                        }`}
                      >
                        {text(language, profile.zh, profile.en)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter p-4">
                    <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-nofx-text">
                      <Sparkles className="h-4 w-4 text-nofx-gold" />
                      {text(language, 'Raw candles', 'Raw candles')}
                    </div>
                    <div className="space-y-4">
                      <div>
                        <div className="mb-2 text-xs text-nofx-text-muted">
                          {text(language, 'Timeframe', 'Timeframe')}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {timeframeOptions.map((timeframe) => (
                            <button
                              key={timeframe}
                              type="button"
                              onClick={() => setTimeframe(timeframe)}
                              className={`rounded-lg border px-3 py-2 text-sm ${
                                indicators.klines.primary_timeframe ===
                                timeframe
                                  ? 'border-nofx-gold bg-nofx-gold/10 text-nofx-gold'
                                  : 'border-[rgba(25,36,52,0.14)] text-nofx-text-muted hover:text-nofx-text'
                              }`}
                            >
                              {timeframe}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="mb-2 text-xs text-nofx-text-muted">
                          {text(language, 'Bars', 'Bars')}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {barCountOptions.map((count) => (
                            <button
                              key={count}
                              type="button"
                              onClick={() => setBarCount(count)}
                              className={`rounded-lg border px-3 py-2 text-sm ${
                                indicators.klines.primary_count === count
                                  ? 'border-nofx-gold bg-nofx-gold/10 text-nofx-gold'
                                  : 'border-[rgba(25,36,52,0.14)] text-nofx-text-muted hover:text-nofx-text'
                              }`}
                            >
                              {count}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter p-4">
                    <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-nofx-text">
                      <Shield className="h-4 w-4 text-nofx-success" />
                      {text(
                        language,
                        'Trading parameters',
                        'Trading parameters'
                      )}
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <label className="space-y-2">
                        <span className="text-xs text-nofx-text-muted">
                          {text(language, 'Max positions', 'Max positions')}
                        </span>
                        <select
                          value={risk.max_positions}
                          onChange={(event) =>
                            patchRisk({
                              max_positions: Number(event.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text"
                        >
                          {[1, 2, 3, 4, 5, 6, 7, 8].map((value) => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-2">
                        <span className="text-xs text-nofx-text-muted">
                          {text(language, 'Leverage', 'Leverage')}
                        </span>
                        <select
                          value={risk.altcoin_max_leverage}
                          onChange={(event) =>
                            setLeverage(Number(event.target.value))
                          }
                          className="w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text"
                        >
                          {[1, 2, 3, 5, 8, 10].map((value) => (
                            <option key={value} value={value}>
                              {value}x
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-2">
                        <span className="text-xs text-nofx-text-muted">
                          {text(
                            language,
                            'Entry confidence',
                            'Entry confidence'
                          )}
                        </span>
                        <select
                          value={risk.min_confidence}
                          onChange={(event) =>
                            patchRisk({
                              min_confidence: Number(event.target.value),
                            })
                          }
                          className="w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text"
                        >
                          {confidenceOptions.map((value) => (
                            <option key={value} value={value}>
                              {value}%
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                </div>

                <div className="mt-4 rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter p-4">
                  <div className="mb-2 text-sm font-semibold text-nofx-text">
                    {text(language, 'Strategy note', 'Strategy note')}
                  </div>
                  <textarea
                    value={aiConfig.custom_prompt || ''}
                    onChange={(event) =>
                      patchAI({ custom_prompt: event.target.value })
                    }
                    placeholder={text(
                      language,
                      'Example: only trade clean trends; skip entries when board signals conflict with candles.',
                      'Example: only trade clean trends; skip entries when board signals conflict with candles.'
                    )}
                    className="h-28 w-full resize-none rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text outline-hidden placeholder:text-nofx-text-muted/50"
                  />
                </div>
              </details>

              <section
                aria-labelledby="prompt-sections-heading"
                className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter p-4"
              >
                <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2
                      id="prompt-sections-heading"
                      className="text-sm font-semibold text-nofx-text"
                    >
                      {text(language, 'Prompt sections', 'Prompt sections')}
                    </h2>
                    <p className="mt-1 text-xs text-nofx-text-muted">
                      {text(
                        language,
                        'Optional overrides for the editable system-prompt sections of the selected strategy. Leave a box empty to use the built-in default.',
                        'Optional overrides for the editable system-prompt sections of the selected strategy. Leave a box empty to use the built-in default.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => saveStrategy()}
                    disabled={saving || !hasChanges}
                    className="inline-flex items-center gap-2 rounded-lg bg-nofx-gold px-3 py-2 text-sm font-semibold text-nofx-bg disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    {text(
                      language,
                      'Save prompt sections',
                      'Save prompt sections'
                    )}
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {promptSectionFields.map((field) => (
                    <label key={field.key} className="space-y-1">
                      <span className="text-xs text-nofx-text-muted">
                        {text(language, field.zh, field.en)}
                      </span>
                      <textarea
                        value={aiConfig.prompt_sections?.[field.key] || ''}
                        onChange={(event) =>
                          patchPromptSection(field.key, event.target.value)
                        }
                        placeholder={text(
                          language,
                          field.placeholderZh,
                          field.placeholderEn
                        )}
                        className="h-28 w-full resize-y rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text outline-hidden placeholder:text-nofx-text-muted/50"
                      />
                    </label>
                  ))}
                </div>
              </section>
            </div>
          ) : null}
        </main>
      </div>
    </DeepVoidBackground>
  )
}

export default StrategyStudioPage
