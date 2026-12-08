// ALG-3554: Studio action loop for the SPA — template -> compile -> backtest
// -> results -> deploy gate. Pure helpers only (no React), mirroring the
// server-rendered /studio page (engine repo studio_page.py, commit 4d926b0)
// so both front doors build the SAME strict StudioDraftV1 and talk to the
// SAME /api/studio contract. No new endpoints.

export type TemplateKey = 'rsi-reversal' | 'sma-trend' | 'rsi-momentum'
export type Cadence = '5m' | '15m'

export interface TemplateSpec {
  label: string
  blurb: string
  thresholds: { entry: number; exit: number } | null
}

export const TEMPLATES: Record<TemplateKey, TemplateSpec> = {
  'rsi-reversal': {
    label: 'RSI reversal',
    blurb:
      'Enter when RSI falls below the entry threshold; exit when it rises above the exit threshold.',
    thresholds: { entry: 30, exit: 70 },
  },
  'sma-trend': {
    label: 'SMA trend cross',
    blurb:
      'Enter when the fast SMA crosses above the slow SMA; exit when it crosses below.',
    thresholds: null,
  },
  'rsi-momentum': {
    label: 'RSI momentum',
    blurb:
      'Enter when RSI crosses above the entry threshold; exit when it crosses below the exit threshold.',
    thresholds: { entry: 50, exit: 50 },
  },
}

export const TEMPLATE_KEYS = Object.keys(TEMPLATES) as TemplateKey[]

/** Engine lane table (algobots.strategies.ohlc.BTC_LANES): cadence -> dataset.
 *  The engine refuses any other cadence/dataset pairing. */
export const LANE_DATASETS: Record<Cadence, string> = {
  '5m': 'binance-btc5m',
  '15m': 'massive-btc15m',
}

export interface BuilderFields {
  template: TemplateKey
  name: string
  cadence: Cadence
  bars: string
  period: string
  entry: string
  exit: string
  fast: string
  slow: string
  maxOrderValue: string
  maxDailyLoss: string
}

export const DEFAULT_FIELDS: BuilderFields = {
  template: 'rsi-reversal',
  name: '',
  cadence: '5m',
  bars: '100',
  period: '14',
  entry: '30',
  exit: '70',
  fast: '9',
  slow: '21',
  maxOrderValue: '20',
  maxDailyLoss: '1000',
}

/** A field-scoped error: `field` names the builder input that owns it. */
export class FieldError extends Error {
  field: string
  constructor(field: string, message: string) {
    super(message)
    this.field = field
  }
}

const MONEY = /^\d{1,12}(\.\d{1,2})?$/

function int(fields: BuilderFields, key: keyof BuilderFields, lo: number, hi: number, label: string): number {
  const raw = String(fields[key]).trim()
  const v = /^-?\d+$/.test(raw) ? Number(raw) : NaN
  if (!Number.isInteger(v) || v < lo || v > hi) {
    throw new FieldError(key, `${label} must be an integer between ${lo} and ${hi}`)
  }
  return v
}

function flt(fields: BuilderFields, key: keyof BuilderFields, label: string): number {
  const raw = String(fields[key]).trim()
  const v = raw === '' ? NaN : Number(raw)
  if (!Number.isFinite(v)) throw new FieldError(key, `${label} must be a number`)
  return v
}

function money(fields: BuilderFields, key: keyof BuilderFields, label: string): string {
  const raw = String(fields[key]).trim()
  if (!MONEY.test(raw)) throw new FieldError(key, `${label} must be a plain USD amount like 20 or 1000.00`)
  return raw
}

export type Condition = { all: Array<Record<string, unknown>> }

export interface StudioDraftV1 {
  schema_version: 1
  name: string
  universe: { asset_class: 'prediction'; symbols: string[]; datafeed: 'kalshi' }
  signals: {
    cadence: Cadence
    bars: number
    indicators: Array<{ kind: 'rsi' | 'sma'; period: number }>
    entry: Condition
    exit: Condition
  }
  risk: { max_positions: 1; max_order_value: string; max_daily_loss: string }
}

/** Builder fields -> strict StudioDraftV1 (mirror of studio_page.build_draft).
 *  Throws FieldError naming the owning field on bad input. */
export function buildDraft(f: BuilderFields): StudioDraftV1 {
  if (!(f.template in TEMPLATES)) throw new FieldError('template', `unknown template ${f.template}`)
  const name = f.name.trim()
  if (name.length < 1 || name.length > 120) {
    throw new FieldError('name', 'a strategy name of 1-120 characters is required')
  }
  if (!(f.cadence in LANE_DATASETS)) {
    throw new FieldError('cadence', `cadence ${f.cadence} has no backtest lane`)
  }
  const bars = int(f, 'bars', 1, 100000, 'Bars')
  let indicators: StudioDraftV1['signals']['indicators']
  let entry: Condition
  let exit: Condition
  if (f.template === 'sma-trend') {
    const fast = int(f, 'fast', 2, 10000, 'Fast SMA period')
    const slow = int(f, 'slow', 2, 10000, 'Slow SMA period')
    if (fast === slow) throw new FieldError('slow', 'fast and slow SMA periods must differ')
    const left = () => ({ indicator: 'sma', params: { period: fast } })
    const right = () => ({ indicator: 'sma', params: { period: slow } })
    indicators = [
      { kind: 'sma', period: fast },
      { kind: 'sma', period: slow },
    ]
    entry = { all: [{ left: left(), op: 'crosses_above', right: right() }] }
    exit = { all: [{ left: left(), op: 'crosses_below', right: right() }] }
  } else {
    const period = int(f, 'period', 2, 10000, 'RSI period')
    const e = flt(f, 'entry', 'Entry threshold')
    const x = flt(f, 'exit', 'Exit threshold')
    const ops = f.template === 'rsi-reversal' ? ['lt', 'gt'] : ['crosses_above', 'crosses_below']
    const rsi = () => ({ indicator: 'rsi', params: { period } })
    indicators = [{ kind: 'rsi', period }]
    entry = { all: [{ left: rsi(), op: ops[0], right: { value: e } }] }
    exit = { all: [{ left: rsi(), op: ops[1], right: { value: x } }] }
  }
  return {
    schema_version: 1,
    name,
    universe: { asset_class: 'prediction', symbols: ['KXBTC15M.KALSHI'], datafeed: 'kalshi' },
    signals: { cadence: f.cadence, bars, indicators, entry, exit },
    risk: {
      max_positions: 1,
      max_order_value: money(f, 'maxOrderValue', 'Max order value'),
      max_daily_loss: money(f, 'maxDailyLoss', 'Max daily loss'),
    },
  }
}

interface Leaf {
  left?: { indicator?: string; params?: { period?: number } }
  op?: string
  right?: { value?: number; params?: { period?: number } }
}

function firstLeaf(cond: unknown): Leaf | null {
  if (!cond || typeof cond !== 'object') return null
  const c = cond as { all?: Leaf[]; any?: Leaf[] }
  const list = c.all || c.any || []
  return list[0] || null
}

/** Stored draft -> builder fields (for edit / PATCH revision). */
export function fieldsFromDraft(name: string, draft: Partial<StudioDraftV1> | null | undefined): BuilderFields {
  const sig = (draft?.signals || {}) as Partial<StudioDraftV1['signals']>
  const entry = firstLeaf(sig.entry)
  const exit = firstLeaf(sig.exit)
  let template: TemplateKey = 'rsi-reversal'
  if (entry?.left?.indicator === 'sma') template = 'sma-trend'
  else if (entry?.op === 'crosses_above') template = 'rsi-momentum'
  const out: BuilderFields = {
    ...DEFAULT_FIELDS,
    template,
    name: name || draft?.name || '',
    cadence: sig.cadence === '15m' ? '15m' : '5m',
    bars: String(sig.bars ?? DEFAULT_FIELDS.bars),
  }
  if (template === 'sma-trend' && entry) {
    out.fast = String(entry.left?.params?.period ?? out.fast)
    out.slow = String(entry.right?.params?.period ?? out.slow)
  } else if (entry) {
    out.period = String(entry.left?.params?.period ?? out.period)
    out.entry = String(entry.right?.value ?? out.entry)
    if (exit) out.exit = String(exit.right?.value ?? out.exit)
  }
  const risk = (draft?.risk || {}) as Partial<StudioDraftV1['risk']>
  if (risk.max_order_value) out.maxOrderValue = String(risk.max_order_value)
  if (risk.max_daily_loss) out.maxDailyLoss = String(risk.max_daily_loss)
  return out
}

// --- API error handling (92410e234 patterns: r.ok + FastAPI detail arrays) ---

/** Map a server field path (StudioError.field or a pydantic loc) to the
 *  builder input that owns it. Unknown paths land on the form banner. */
export function ownerField(path: string, template: TemplateKey): string {
  const p = path.replace(/^body\./, '')
  if (p === 'name') return 'name'
  if (p === 'signals.cadence' || p === 'cadence') return 'cadence'
  if (p === 'signals.bars' || p === 'bars') return 'bars'
  if (p.startsWith('risk.max_order_value')) return 'maxOrderValue'
  if (p.startsWith('risk.max_daily_loss')) return 'maxDailyLoss'
  if (p.startsWith('signals.entry')) return template === 'sma-trend' ? 'fast' : 'entry'
  if (p.startsWith('signals.exit')) return template === 'sma-trend' ? 'slow' : 'exit'
  if (p.startsWith('signals.indicators')) return template === 'sma-trend' ? 'fast' : 'period'
  if (p === 'snapshot_id') return 'backtest'
  return 'form'
}

export class ApiError extends Error {
  status: number
  fields: Array<{ path: string; message: string }>
  constructor(status: number, message: string, fields: Array<{ path: string; message: string }> = []) {
    super(message)
    this.status = status
    this.fields = fields
  }
}

/** Normalise every FastAPI `detail` shape into message + field list:
 *  string | {field, message} (StudioError) | [{loc, msg}] (pydantic). */
export function parseDetail(status: number, body: unknown): ApiError {
  const detail = body && typeof body === 'object' ? (body as { detail?: unknown }).detail : undefined
  if (typeof detail === 'string' && detail) return new ApiError(status, detail)
  if (Array.isArray(detail)) {
    const fields = detail.map((d) => {
      const item = (d || {}) as { loc?: unknown[]; msg?: unknown }
      const loc = Array.isArray(item.loc) ? item.loc.map(String) : []
      return { path: loc.join('.'), message: String(item.msg ?? 'invalid value') }
    })
    const message = fields.map((f) => (f.path ? `${f.path}: ${f.message}` : f.message)).join('; ')
    return new ApiError(status, message || `HTTP ${status}`, fields)
  }
  if (detail && typeof detail === 'object') {
    const d = detail as { field?: unknown; message?: unknown }
    const path = typeof d.field === 'string' ? d.field : ''
    const message = typeof d.message === 'string' ? d.message : JSON.stringify(detail)
    return new ApiError(status, path ? `${path}: ${message}` : message, path ? [{ path, message }] : [])
  }
  return new ApiError(status, `HTTP ${status}`)
}

export type Fetcher = typeof fetch

/** fetch wrapper: JSON in/out, Bearer token, r.ok check, detail parsing. */
export async function studioApi<T>(
  fetcher: Fetcher,
  token: string | null,
  path: string,
  method = 'GET',
  body?: unknown
): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`
  const r = await fetcher(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  let json: unknown = null
  try {
    json = await r.json()
  } catch {
    json = null
  }
  if (!r.ok) throw parseDetail(r.status, json)
  return json as T
}

// --- API shapes (studio.py draft_out / compile rec / backtest_out) ---

export interface ArtifactRec {
  artifact_hash: string
  implementation: string
  compiler_version?: string
  strategy_id?: string
  deployable?: boolean
  draft_revision?: number
  compiled_at?: string
}

export interface DraftOut {
  id: string
  name: string
  revision: number
  draft: StudioDraftV1
  artifacts: ArtifactRec[]
  evidence: Array<Record<string, unknown>>
}

export interface SnapshotRow {
  snapshot_id: string
  dataset: string
  row_count?: number
  sha256?: string
  event_start?: number
  event_end?: number
}

export interface BacktestOut {
  id: string
  draft_id?: string
  draft_revision?: number
  artifact?: { artifact_hash?: string; strategy_id?: string; implementation?: string }
  dataset?: {
    id?: string
    snapshot_id?: string | null
    name?: string
    sha256?: string
    rows?: number
    start?: string
    end?: string
    instrument_id?: string
  }
  executor?: string
  metrics?: {
    starting_equity?: string
    ending_equity?: string
    pnl?: string
    filled?: number
    max_drawdown?: string
    intervals?: number
  }
  equity_curve?: Array<{ ts: number; equity: string | number }>
  trades?: Array<{ event?: string; side?: string; qty?: string; price?: string; fee?: string; signal_ts?: number }>
  evidence?: { notebook_url?: string; dataset_sha256?: string; snapshot_id?: string; result_sha256?: string } | null
}

/** The compiled artifact matching the draft's CURRENT revision, if any. */
export function currentArtifact(d: DraftOut | null): ArtifactRec | null {
  if (!d) return null
  const recs = d.artifacts || []
  return [...recs].reverse().find((a) => a.draft_revision === d.revision) || null
}

/** Newest published snapshot whose dataset is the cadence's lane. */
export function pickSnapshot(snaps: SnapshotRow[], cadence: Cadence): SnapshotRow | null {
  const lane = LANE_DATASETS[cadence]
  const match = (snaps || []).filter((s) => s && s.dataset === lane)
  if (!match.length) return null
  return [...match].sort((a, b) => (a.event_end ?? 0) - (b.event_end ?? 0))[match.length - 1]
}

/** Dataset-hash receipt: snapshot id (which embeds the dataset hash) + sha256. */
export function receipt(bt: BacktestOut | null): { snapshotId: string; sha256: string } | null {
  const ds = bt?.dataset
  const snapshotId = ds?.snapshot_id || ds?.id || ''
  const sha256 = ds?.sha256 || bt?.evidence?.dataset_sha256 || ''
  if (!snapshotId || !sha256) return null
  return { snapshotId, sha256 }
}

/** Deploy gate: a compiled, deployable artifact for the current revision AND
 *  backtest evidence produced by that same artifact. */
export function deployGate(art: ArtifactRec | null, bt: BacktestOut | null): { ok: boolean; reason: string } {
  if (!art) return { ok: false, reason: 'Compile the current revision first.' }
  if (!art.strategy_id || !art.deployable) return { ok: false, reason: 'This artifact is not deployable.' }
  if (!bt) return { ok: false, reason: 'Run a backtest to produce evidence first.' }
  if (bt.artifact?.artifact_hash !== art.artifact_hash) {
    return { ok: false, reason: 'Backtest evidence is for an older revision — re-run the backtest.' }
  }
  if (!receipt(bt)) return { ok: false, reason: 'Backtest has no dataset-hash receipt.' }
  return { ok: true, reason: 'Compiled + backtest evidence present.' }
}

/** crypto.randomUUID only exists in secure contexts; :8213 is plain http. */
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

export function fmtUsd(v: unknown): string {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n.toFixed(2) : '—'
}
