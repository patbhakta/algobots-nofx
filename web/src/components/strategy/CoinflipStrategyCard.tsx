import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Settings,
  TrendingUp,
  TrendingDown,
} from 'lucide-react'

const API_BASE = import.meta.env.VITE_API_BASE || ''

type WindowTiming = 'begin' | 'middle' | 'end'

interface CoinflipParams {
  windowTiming: WindowTiming
  stake: number
}

interface StrategyRow {
  id: string
  name: string
  description?: string
  config?: Record<string, any>
  studio?: { status?: string; error?: string; draft_id?: string } | null
}

interface Funds {
  equity: number | null
  venueBalance: number | null
}

// baseline.entry_delay_seconds <-> window timing (15-minute windows = 900s).
const TIMING_DELAY: Record<WindowTiming, number> = {
  begin: 0,
  middle: 450,
  end: 870,
}

function timingFromDelay(delay: unknown): WindowTiming {
  const n = Number(delay)
  if (!Number.isFinite(n)) return 'middle'
  if (n <= 150) return 'begin'
  if (n <= 600) return 'middle'
  return 'end'
}

function paramsFromRow(row: StrategyRow): CoinflipParams {
  const baseline = row.config?.baseline || {}
  const stake = Number(baseline.stake)
  return {
    windowTiming: timingFromDelay(baseline.entry_delay_seconds),
    stake: Number.isFinite(stake) && stake > 0 ? stake : 5,
  }
}

function toNumberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function apiError(data: any, fallback: string): string {
  const raw = data?.detail ?? data?.error ?? data?.message
  if (!raw) return fallback
  return typeof raw === 'string' ? raw : JSON.stringify(raw)
}

interface LiveStats {
  ordersTotal: number
  fillsTotal: number
  hitRate: number
  lastDecisionAt: string | null
  lastSide: 'YES' | 'NO' | null
  feedState: 'live' | 'stale' | 'unavailable'
  feedAge: number
  recentDecisions: Array<{
    event: string
    side: string
    status: string
    outcome: 'HIT' | 'MISS' | null
    decidedAt: string
  }>
}

interface Props {
  token: string | null
  onError?: (message: string) => void
}

export function CoinflipStrategyCard({ token, onError }: Props) {
  const [enabled, setEnabled] = useState(false)
  const [strategyId, setStrategyId] = useState<string | null>(null)
  const [row, setRow] = useState<StrategyRow | null>(null)
  const [params, setParams] = useState<CoinflipParams>({
    windowTiming: 'middle',
    stake: 5,
  })
  const [savedParams, setSavedParams] = useState<CoinflipParams | null>(null)
  const savedRef = useRef<CoinflipParams | null>(null)
  const [funds, setFunds] = useState<Funds | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveResult, setSaveResult] = useState<{
    ok: boolean
    text: string
  } | null>(null)
  const [stats, setStats] = useState<LiveStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  const fetchLive = useCallback(async () => {
    if (!token) return
    try {
      const res = await fetch(`${API_BASE}/api/nofx/studio/live`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error('Failed to fetch live data')
      const data = await res.json()

      // The live feed carries every arm; this card only reads the coin arm.
      const decisions = (data.decisions || []).filter(
        (d: any) => !d.strategy || d.strategy === 'coin'
      )
      const worker = (data.workers || []).find((w: any) => w.account === 'coin')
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
      const settled = decisions.filter((d: any) => d.outcome !== null)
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
        lastDecisionAt: decisions[0]?.decided_at || null,
        lastSide: decisions[0]?.side || null,
        feedState: data.feed?.state || 'unavailable',
        feedAge: Math.round(data.feed?.age_s || 0),
        recentDecisions: decisions.slice(0, 5).map((d: any) => ({
          event: d.event || '',
          side: d.side || '',
          status: d.execution || d.status || '',
          outcome:
            d.outcome === 'HIT' ? 'HIT' : d.outcome === 'MISS' ? 'MISS' : null,
          decidedAt: d.decided_at || '',
        })),
      })

      // ALG-3481: real control surface = nofx strategies (activate = start).
      // /api/deployments is a separate gated pipeline (backtest evidence) — not this worker.
      const activeRes = await fetch(`${API_BASE}/api/nofx/strategies/active`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (activeRes.ok) {
        const active = await activeRes.json()
        const isActiveCoinflip = (active?.name || '')
          .toLowerCase()
          .includes('coinflip')
        setEnabled(isActiveCoinflip)
        if (isActiveCoinflip) setStrategyId(active.id)
      }
      const listRes = await fetch(`${API_BASE}/api/nofx/strategies`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (listRes.ok) {
        const list = await listRes.json()
        const coinflip = (list.strategies || []).find((s2: any) =>
          (s2.name || '').toLowerCase().includes('coinflip')
        )
        if (coinflip) {
          setStrategyId(coinflip.id)
          setRow(coinflip)
          const derived = paramsFromRow(coinflip)
          // Don't clobber in-progress edits on the 15s poll.
          const prev = savedRef.current
          setParams((cur) =>
            !prev ||
            (cur.windowTiming === prev.windowTiming && cur.stake === prev.stake)
              ? derived
              : cur
          )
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

  const dirty =
    !!savedParams &&
    (params.windowTiming !== savedParams.windowTiming ||
      params.stake !== savedParams.stake)
  const stakeValid = Number.isFinite(params.stake) && params.stake >= 1

  const handleSave = async () => {
    if (!row || !token || !stakeValid) return
    setSaving(true)
    setSaveResult(null)
    try {
      const config = {
        ...(row.config || {}),
        baseline: {
          ...(row.config?.baseline || {}),
          entry_delay_seconds: TIMING_DELAY[params.windowTiming],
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
    if (!strategyId) {
      onError?.('Coinflip strategy not found — create it first')
      return
    }
    setToggling(true)
    try {
      // ON = activate coinflip. OFF = deactivate (ALG-3481): stops the coin
      // paper worker and records a durable pause intent.
      const action = enabled ? 'deactivate' : 'activate'
      const res = await fetch(
        `${API_BASE}/api/nofx/strategies/${strategyId}/${action}`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
      )
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(
          data.detail ||
            data.error ||
            data.message ||
            (enabled ? 'Deactivation failed' : 'Activation failed')
        )
      }
      setEnabled(!enabled)
      await fetchLive()
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Toggle failed')
    } finally {
      setToggling(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg-lighter">
        <Loader2 className="h-6 w-6 animate-spin text-nofx-gold" />
      </div>
    )
  }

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
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-nofx-text">
              {row?.name || 'Kalshi BTC Coinflip'}
            </h3>
            <p className="mt-0.5 text-xs text-nofx-text-muted">
              Random yes/no each window · paper venue · real Kalshi prices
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
            disabled={toggling || !strategyId}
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
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="space-y-2">
              <span className="text-xs font-medium text-nofx-text-muted">
                Stake per trade ($)
              </span>
              <input
                type="number"
                min={1}
                step={0.5}
                value={Number.isFinite(params.stake) ? params.stake : ''}
                onChange={(e) =>
                  setParams({ ...params, stake: parseFloat(e.target.value) })
                }
                className="w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text"
              />
            </label>
            <label className="space-y-2">
              <span className="text-xs font-medium text-nofx-text-muted">
                Window timing
              </span>
              <select
                value={params.windowTiming}
                onChange={(e) =>
                  setParams({
                    ...params,
                    windowTiming: e.target.value as WindowTiming,
                  })
                }
                className="w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text"
              >
                <option value="begin">Beginning of window</option>
                <option value="middle">Middle of window</option>
                <option value="end">End of window</option>
              </select>
            </label>
            <div className="space-y-2">
              <span className="block text-xs font-medium text-nofx-text-muted">
                Series
              </span>
              {/* Kalshi has no 5-minute BTC series; KXBTC15M is the only one. */}
              <span className="inline-flex rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text">
                15-minute · KXBTC15M
              </span>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || !row || !stakeValid || !dirty}
              className="inline-flex items-center gap-2 rounded-lg bg-nofx-gold px-4 py-2 text-sm font-semibold text-nofx-bg disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Save
            </button>
            {!stakeValid ? (
              <span className="text-xs text-nofx-danger">
                Stake must be at least $1
              </span>
            ) : null}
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
            Window timing affects results — beginning has different market
            conditions than end of window.
          </p>
        </div>
      )}

      <div className="grid gap-px bg-[rgba(25,36,52,0.14)] sm:grid-cols-5">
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
              : 'no coin worker'
          }
          tone={
            funds?.equity != null
              ? funds.equity < 5
                ? 'red'
                : 'neutral'
              : 'neutral'
          }
        />
        <StatTile
          label="Feed"
          value={stats?.feedState || 'unavailable'}
          sublabel={stats?.feedAge ? `${stats.feedAge}s ago` : ''}
          tone={
            stats?.feedState === 'live'
              ? 'green'
              : stats?.feedState === 'stale'
                ? 'yellow'
                : 'red'
          }
        />
      </div>

      {stats?.recentDecisions && stats.recentDecisions.length > 0 && (
        <div className="p-4">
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
