import { useCallback, useEffect, useRef, useState } from 'react'
import {
  FlaskConical,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Sigma,
  TrendingDown,
  TrendingUp,
} from 'lucide-react'

const API_BASE = import.meta.env.VITE_API_BASE || ''
// The nginx backtest lane allows 450s; abort client-side just under that.
const BACKTEST_TIMEOUT_MS = 7 * 60 * 1000

type ParamKey =
  | 'conf_threshold'
  | 'pct_step'
  | 'structure_prd'
  | 'structure_resp'
  | 'gate_long'
  | 'gate_short'
  | 'stake'

type PatBParams = Record<ParamKey, number>

// PatB Probability V3's own parameters (row.config.baseline).
const PARAM_FIELDS: Array<{
  key: ParamKey
  label: string
  min: number
  max?: number
  step: number
  int?: boolean
}> = [
  {
    key: 'conf_threshold',
    label: 'NC confidence threshold (%)',
    min: 0,
    max: 100,
    step: 0.5,
  },
  { key: 'pct_step', label: 'NC pct step (%)', min: 0, max: 100, step: 0.1 },
  {
    key: 'structure_prd',
    label: 'Structure pivot period',
    min: 1,
    max: 1000,
    step: 1,
    int: true,
  },
  {
    key: 'structure_resp',
    label: 'Structure response window',
    min: 1,
    max: 1000,
    step: 1,
    int: true,
  },
  {
    key: 'gate_long',
    label: 'Long gate (structure pos floor)',
    min: -100,
    max: 0,
    step: 1,
    int: true,
  },
  {
    key: 'gate_short',
    label: 'Short gate (structure pos ceiling)',
    min: 0,
    max: 100,
    step: 1,
    int: true,
  },
  { key: 'stake', label: 'Stake per trade ($)', min: 1, step: 0.5 },
]

const PARAM_DEFAULTS: PatBParams = {
  conf_threshold: 55,
  pct_step: 1,
  structure_prd: 20,
  structure_resp: 7,
  gate_long: -2,
  gate_short: 2,
  stake: 10,
}

interface StrategyRow {
  id: string
  name: string
  description?: string
  is_active?: boolean
  paused?: boolean
  config?: Record<string, any>
  studio?: { status?: string; error?: string; draft_id?: string } | null
}

interface Funds {
  equity: number | null
  venueBalance: number | null
}

interface LiveStats {
  ordersTotal: number
  fillsTotal: number
  hitRate: number
  lastReason: string | null
  recentDecisions: Array<{
    event: string
    side: string
    status: string
    outcome: 'HIT' | 'MISS' | null
    decidedAt: string
  }>
}

interface BacktestResult {
  metrics?: {
    intervals?: number
    filled?: number
    wins?: number
    abstain?: number
    blocked?: number
    pnl?: number | string
    fees?: number | string
    max_drawdown?: number | string
    starting_equity?: number | string
    ending_equity?: number | string
    abstain_reasons?: Record<string, number>
  }
  dataset?: { name?: string; rows?: number }
}

interface Props {
  token: string | null
  onError?: (message: string) => void
}

function toNumberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function paramsFromRow(row: StrategyRow): PatBParams {
  const baseline = row.config?.baseline || {}
  const out = { ...PARAM_DEFAULTS }
  for (const { key } of PARAM_FIELDS) {
    const n = toNumberOrNull(baseline[key])
    if (n !== null) out[key] = n
  }
  return out
}

function sameParams(a: PatBParams, b: PatBParams): boolean {
  return PARAM_FIELDS.every(({ key }) => a[key] === b[key])
}

function fieldError(
  field: (typeof PARAM_FIELDS)[number],
  value: number
): string | null {
  if (!Number.isFinite(value)) return 'Required'
  if (field.int && !Number.isInteger(value)) return 'Whole number'
  if (value < field.min) return `Min ${field.min}`
  if (field.max !== undefined && value > field.max) return `Max ${field.max}`
  return null
}

function apiError(data: any, fallback: string): string {
  const raw = data?.detail ?? data?.error ?? data?.message
  if (!raw) return fallback
  return typeof raw === 'string' ? raw : JSON.stringify(raw)
}

function money(v: unknown): string {
  const n = toNumberOrNull(v)
  return n === null ? '—' : `$${n.toFixed(2)}`
}

export function PatBStrategyCard({ token, onError }: Props) {
  const [row, setRow] = useState<StrategyRow | null>(null)
  const [params, setParams] = useState<PatBParams>(PARAM_DEFAULTS)
  const [savedParams, setSavedParams] = useState<PatBParams | null>(null)
  const savedRef = useRef<PatBParams | null>(null)
  const [stats, setStats] = useState<LiveStats | null>(null)
  const [funds, setFunds] = useState<Funds | null>(null)
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveResult, setSaveResult] = useState<{
    ok: boolean
    text: string
  } | null>(null)
  const [backtesting, setBacktesting] = useState(false)
  const [backtest, setBacktest] = useState<BacktestResult | null>(null)
  const [backtestError, setBacktestError] = useState('')

  const enabled = !!row?.is_active && !row?.paused

  const fetchLive = useCallback(async () => {
    if (!token) return
    try {
      const res = await fetch(`${API_BASE}/api/nofx/studio/live`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error('Failed to fetch live data')
      const data = await res.json()

      const decisions = (data.decisions || []).filter(
        (d: any) => d.strategy === 'patb'
      )
      const worker = (data.workers || []).find((w: any) => w.account === 'patb')
      setFunds(
        worker
          ? {
              equity: toNumberOrNull(worker.funds?.equity),
              venueBalance: toNumberOrNull(worker.funds?.venue_balance),
            }
          : null
      )
      const filled = decisions.filter(
        (d: any) => d.execution === 'FILLED'
      ).length
      const settled = decisions.filter(
        (d: any) => d.outcome !== null && d.outcome !== undefined
      )
      const hits = settled.filter(
        (d: any) =>
          d.outcome === 'HIT' ||
          (d.side === 'YES' && d.outcome === 1) ||
          (d.side === 'NO' && d.outcome === 0)
      ).length

      setStats({
        ordersTotal: decisions.length,
        fillsTotal: filled,
        hitRate: settled.length > 0 ? (hits / settled.length) * 100 : 0,
        lastReason: decisions[0]?.reason || null,
        recentDecisions: decisions.slice(0, 5).map((d: any) => ({
          event: d.event || '',
          side: d.side || '',
          status: d.execution || d.status || '',
          outcome:
            d.outcome === 'HIT' ? 'HIT' : d.outcome === 'MISS' ? 'MISS' : null,
          decidedAt: d.decided_at || '',
        })),
      })

      const listRes = await fetch(`${API_BASE}/api/nofx/strategies`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (listRes.ok) {
        const list = await listRes.json()
        const patb: StrategyRow | undefined = (list.strategies || []).find(
          (s2: any) => (s2.name || '').toLowerCase().includes('patb')
        )
        if (patb) {
          setRow(patb)
          const derived = paramsFromRow(patb)
          // Don't clobber in-progress edits on the 15s poll.
          const prev = savedRef.current
          setParams((cur) => (!prev || sameParams(cur, prev) ? derived : cur))
          savedRef.current = derived
          setSavedParams(derived)
        }
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [token, onError])

  useEffect(() => {
    fetchLive()
    const interval = setInterval(fetchLive, 15000)
    return () => clearInterval(interval)
  }, [fetchLive])

  const dirty = !!savedParams && !sameParams(params, savedParams)
  const errors = Object.fromEntries(
    PARAM_FIELDS.map((f) => [f.key, fieldError(f, params[f.key])])
  ) as Record<ParamKey, string | null>
  const paramsValid = PARAM_FIELDS.every((f) => !errors[f.key])

  const handleSave = async () => {
    if (!row || !token || !paramsValid) return
    setSaving(true)
    setSaveResult(null)
    try {
      const config = {
        ...(row.config || {}),
        baseline: {
          ...(row.config?.baseline || {}),
          ...params,
          stake: params.stake.toFixed(2),
        },
      }
      const res = await fetch(`${API_BASE}/api/nofx/strategies/${row.id}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: row.name,
          description: row.description || '',
          config,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok)
        throw new Error(apiError(data, `Save failed (${res.status})`))
      const saved: StrategyRow = data?.strategy || data
      const err = saved?.studio?.error || (saved as any)?.error
      setSaveResult(
        err
          ? {
              ok: false,
              text: typeof err === 'string' ? err : JSON.stringify(err),
            }
          : { ok: true, text: saved?.studio?.status || 'saved' }
      )
      savedRef.current = null
      await fetchLive()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Save failed'
      setSaveResult({ ok: false, text: msg })
      onError?.(msg)
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async () => {
    if (!row) {
      onError?.('PatB strategy not found — create it first')
      return
    }
    setToggling(true)
    try {
      // The patb arm is independent of coin: activate/deactivate only this row.
      const action = enabled ? 'deactivate' : 'activate'
      const res = await fetch(
        `${API_BASE}/api/nofx/strategies/${row.id}/${action}`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
      )
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(
          apiError(data, enabled ? 'Deactivation failed' : 'Activation failed')
        )
      }
      setRow({ ...row, is_active: !enabled, paused: enabled })
      await fetchLive()
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Toggle failed')
    } finally {
      setToggling(false)
    }
  }

  const draftId = row?.studio?.draft_id

  const handleBacktest = async () => {
    if (!draftId || !token || dirty || backtesting) return
    setBacktesting(true)
    setBacktestError('')
    setBacktest(null)
    const controller = new AbortController()
    const timer = window.setTimeout(
      () => controller.abort(),
      BACKTEST_TIMEOUT_MS
    )
    try {
      const res = await fetch(
        `${API_BASE}/api/studio/strategies/${draftId}/backtest`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: '{}',
          signal: controller.signal,
        }
      )
      const text = await res.text()
      let data: any = {}
      try {
        data = text ? JSON.parse(text) : {}
      } catch {
        data = { detail: text }
      }
      if (!res.ok)
        throw new Error(apiError(data, `Backtest failed (${res.status})`))
      setBacktest(data)
    } catch (err) {
      setBacktestError(
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Backtest timed out after 7 minutes'
          : err instanceof Error
            ? err.message
            : 'Backtest failed'
      )
    } finally {
      window.clearTimeout(timer)
      setBacktesting(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter">
        <Loader2 className="h-6 w-6 animate-spin text-nofx-gold" />
      </div>
    )
  }

  const m = backtest?.metrics
  const filled = toNumberOrNull(m?.filled)
  const wins = toNumberOrNull(m?.wins)
  const pnl = toNumberOrNull(m?.pnl)
  const abstainReasons = Object.entries(m?.abstain_reasons || {})

  return (
    <div className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter">
      <div className="flex items-center justify-between border-b border-[rgba(25,36,52,0.14)] p-4">
        <div className="flex items-center gap-3">
          <div
            className={`h-10 w-10 rounded-lg flex items-center justify-center ${
              enabled
                ? 'bg-nofx-success/20 text-nofx-success'
                : 'bg-nofx-bg-deeper text-nofx-text-muted'
            }`}
          >
            <Sigma className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-nofx-text">
              {row?.name || 'PatB Probability V3'}
            </h3>
            <p className="mt-0.5 text-xs text-nofx-text-muted">
              NC next-candle signal + structure gate · paper venue · real Kalshi
              prices
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSettings(!showSettings)}
            className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper p-2 text-nofx-text-muted hover:text-nofx-text"
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={fetchLive}
            disabled={loading}
            className="rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper p-2 text-nofx-text-muted hover:text-nofx-text disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleToggle}
            disabled={toggling || !row}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50 ${
              enabled
                ? 'bg-nofx-danger/20 text-nofx-danger hover:bg-nofx-danger/30'
                : 'bg-nofx-success text-nofx-bg hover:bg-nofx-success/90'
            }`}
          >
            {toggling ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : enabled ? (
              <Pause className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            {enabled ? 'Pause' : 'Start'}
          </button>
        </div>
      </div>

      {showSettings && (
        <div className="border-b border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper p-4">
          <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-4">
            {PARAM_FIELDS.map((field) => (
              <label key={field.key} className="space-y-2">
                <span className="text-xs font-medium text-nofx-text-muted">
                  {field.label}
                </span>
                <input
                  type="number"
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  value={
                    Number.isFinite(params[field.key]) ? params[field.key] : ''
                  }
                  onChange={(e) =>
                    setParams({
                      ...params,
                      [field.key]: field.int
                        ? parseInt(e.target.value, 10)
                        : parseFloat(e.target.value),
                    })
                  }
                  className={`w-full rounded-lg border bg-nofx-bg px-3 py-2 text-sm text-nofx-text ${
                    errors[field.key]
                      ? 'border-nofx-danger/60'
                      : 'border-[rgba(25,36,52,0.14)]'
                  }`}
                />
                {errors[field.key] ? (
                  <span className="block text-xs text-nofx-danger">
                    {errors[field.key]}
                  </span>
                ) : null}
              </label>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || !row || !paramsValid || !dirty}
              className="inline-flex items-center gap-2 rounded-lg bg-nofx-gold px-4 py-2 text-sm font-semibold text-nofx-bg disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Save
            </button>
            {saveResult ? (
              <span
                className={`text-xs ${
                  saveResult.ok ? 'text-nofx-success' : 'text-nofx-danger'
                }`}
              >
                {saveResult.ok ? `Status: ${saveResult.text}` : saveResult.text}
              </span>
            ) : null}
          </div>
          <p className="mt-3 text-xs text-nofx-text-muted">
            Structure gates: no longs when structure pos is below the long gate,
            no shorts when it is above the short gate.
          </p>
        </div>
      )}

      <div className="grid gap-px bg-[rgba(25,36,52,0.14)] sm:grid-cols-4">
        <StatTile
          label="Orders"
          value={stats?.ordersTotal?.toString() || '—'}
          sublabel="total decisions"
        />
        <StatTile
          label="Fills"
          value={stats?.fillsTotal?.toString() || '—'}
          sublabel="executed"
        />
        <StatTile
          label="Hit Rate"
          value={stats?.hitRate ? `${stats.hitRate.toFixed(1)}%` : '—'}
          sublabel="settled correct"
          tone={
            stats?.hitRate ? (stats.hitRate >= 50 ? 'green' : 'red') : 'neutral'
          }
        />
        <StatTile
          label="Funds"
          value={funds?.equity != null ? `$${funds.equity.toFixed(2)}` : '—'}
          sublabel={
            funds?.venueBalance != null
              ? `venue $${funds.venueBalance.toFixed(2)}`
              : 'no patb worker'
          }
          tone={
            funds?.equity != null && funds.equity < params.stake
              ? 'red'
              : 'neutral'
          }
        />
      </div>

      {stats?.lastReason ? (
        <div className="border-t border-[rgba(25,36,52,0.14)] px-4 py-3">
          <div className="text-xs text-nofx-text-muted">Last decision</div>
          <div className="mt-1 break-words font-mono text-xs text-nofx-text">
            {stats.lastReason}
          </div>
        </div>
      ) : null}

      <div className="border-t border-[rgba(25,36,52,0.14)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleBacktest}
            disabled={backtesting || dirty || !draftId}
            className="inline-flex items-center gap-2 rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-deeper px-4 py-2 text-sm font-semibold text-nofx-text hover:border-[rgba(25,36,52,0.24)] disabled:opacity-50"
          >
            {backtesting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FlaskConical className="h-4 w-4" />
            )}
            Backtest
          </button>
          {dirty ? (
            <span className="text-xs text-nofx-text-muted">
              Save your changes first
            </span>
          ) : !draftId ? (
            <span className="text-xs text-nofx-text-muted">
              No compiled draft for this strategy yet
            </span>
          ) : backtesting ? (
            <span className="text-xs text-nofx-text-muted">
              Backtesting over frozen history — this can take a minute
            </span>
          ) : null}
        </div>

        {backtestError ? (
          <div className="mt-3 rounded-lg border border-nofx-danger/30 bg-nofx-danger/10 px-3 py-2 text-sm text-nofx-danger">
            {backtestError}
          </div>
        ) : null}

        {backtest ? (
          <div className="mt-3 space-y-3">
            <div className="grid gap-px overflow-hidden rounded-lg bg-[rgba(25,36,52,0.14)] sm:grid-cols-4 xl:grid-cols-7">
              <StatTile label="Filled" value={filled?.toString() ?? '—'} />
              <StatTile label="Wins" value={wins?.toString() ?? '—'} />
              <StatTile
                label="Hit rate"
                value={
                  filled && wins !== null
                    ? `${((wins / filled) * 100).toFixed(1)}%`
                    : '—'
                }
              />
              <StatTile
                label="PnL"
                value={money(m?.pnl)}
                tone={pnl === null ? 'neutral' : pnl >= 0 ? 'green' : 'red'}
              />
              <StatTile label="Fees" value={money(m?.fees)} />
              <StatTile label="Max drawdown" value={money(m?.max_drawdown)} />
              <StatTile
                label="Abstains"
                value={toNumberOrNull(m?.abstain)?.toString() ?? '—'}
              />
            </div>
            {abstainReasons.length > 0 ? (
              <div className="flex flex-wrap gap-2 text-xs">
                {abstainReasons.map(([reason, count]) => (
                  <span
                    key={reason}
                    className="rounded bg-nofx-bg-deeper px-2 py-0.5 text-nofx-text-muted"
                  >
                    {reason}: {count}
                  </span>
                ))}
              </div>
            ) : null}
            <div className="text-xs text-nofx-text-muted">
              Dataset{' '}
              <span className="font-mono text-nofx-text">
                {backtest.dataset?.name || '—'}
              </span>
              {backtest.dataset?.rows != null
                ? ` · ${backtest.dataset.rows} rows`
                : ''}
            </div>
          </div>
        ) : null}
      </div>

      {stats?.recentDecisions && stats.recentDecisions.length > 0 && (
        <div className="border-t border-[rgba(25,36,52,0.14)] p-4">
          <h4 className="mb-3 text-sm font-semibold text-nofx-text">
            Recent Decisions
          </h4>
          <div className="space-y-2">
            {stats.recentDecisions.map((d, i) => (
              <div
                key={`${d.event}-${i}`}
                className="flex items-center justify-between rounded-md bg-nofx-bg-deeper px-3 py-2 text-sm"
              >
                <div className="flex items-center gap-3">
                  {d.side === 'YES' ? (
                    <TrendingUp className="h-4 w-4 text-nofx-success" />
                  ) : (
                    <TrendingDown className="h-4 w-4 text-nofx-danger" />
                  )}
                  <span className="font-mono text-nofx-text">{d.event}</span>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <span
                    className={`rounded px-2 py-0.5 ${
                      d.status === 'FILLED'
                        ? 'bg-nofx-success/20 text-nofx-success'
                        : d.status === 'BLOCKED'
                          ? 'bg-nofx-danger/20 text-nofx-danger'
                          : 'bg-nofx-bg-lighter text-nofx-text-muted'
                    }`}
                  >
                    {d.status}
                  </span>
                  {d.outcome && (
                    <span
                      className={`rounded px-2 py-0.5 font-semibold ${
                        d.outcome === 'HIT'
                          ? 'bg-nofx-success/20 text-nofx-success'
                          : 'bg-nofx-danger/20 text-nofx-danger'
                      }`}
                    >
                      {d.outcome}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function StatTile({
  label,
  value,
  sublabel,
  tone = 'neutral',
}: {
  label: string
  value: string
  sublabel?: string
  tone?: 'neutral' | 'green' | 'red' | 'yellow'
}) {
  const toneClass =
    tone === 'green'
      ? 'text-nofx-success'
      : tone === 'red'
        ? 'text-nofx-danger'
        : tone === 'yellow'
          ? 'text-nofx-gold'
          : 'text-nofx-text'

  return (
    <div className="bg-nofx-bg-lighter p-4 text-center">
      <div className="text-xs text-nofx-text-muted">{label}</div>
      <div className={`mt-1 text-xl font-semibold ${toneClass}`}>{value}</div>
      {sublabel && (
        <div className="mt-1 text-xs text-nofx-text-muted">{sublabel}</div>
      )}
    </div>
  )
}
