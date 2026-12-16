import { useCallback, useEffect, useState } from 'react'
import { heartbeatAgeSeconds } from '../../lib/engineStatus'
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

import {
  composedStrategyTitle,
  marketPartsFromStatus,
  strategyLabel,
  venueLabel,
} from '../../lib/strategyTitle'

const API_BASE = import.meta.env.VITE_API_BASE || ''

interface CoinflipParams {
  qty: number
  windowTiming: 'begin' | 'middle' | 'end'
}

interface LiveStats {
  ordersTotal: number
  fillsTotal: number
  wins: number
  losses: number
  hitRate: number
  lastDecisionAt: string | null
  lastSide: 'YES' | 'NO' | null
  workerState: string
  heartbeatAgeS: number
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
  const [params, setParams] = useState<CoinflipParams>({
    qty: 1,
    windowTiming: 'middle',
  })
  const [stats, setStats] = useState<LiveStats | null>(null)
  // Engine-served strategy identity: /api/status `title` {venue, series,
  // ticker, name}. The card only formats it (shared builder) — never derives.
  const [status, setStatus] = useState<{ title?: Record<string, unknown> | null } | null>(null)
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  const fetchLive = useCallback(async () => {
    if (!token) return
    try {
      // ONE data fetch: /api/status (the adapter is the engine mouth —
      // strategy_state, stats and title all come from /demo/api/engine/status)
      const res = await fetch(`${API_BASE}/api/status`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) throw new Error('Failed to fetch live data')
      const data = await res.json()

      const engStats = data.stats || {}
      const worker = data.worker || {}
      // engine serves last_heartbeat as epoch seconds — shared helper converts
      const heartbeatAgeS = heartbeatAgeSeconds(worker) ?? 0
      setStats({
        ordersTotal: data.call_count ?? engStats.fills ?? 0,
        fillsTotal: engStats.fills ?? 0,
        wins: engStats.wins ?? 0,
        losses: engStats.losses ?? 0,
        hitRate:
          engStats.hit_rate != null ? Number(engStats.hit_rate) * 100 : 0,
        lastDecisionAt: data.last_decision?.decided_at || null,
        lastSide: data.last_decision?.side || null,
        workerState: data.engine_worker_state || worker.state || 'unknown',
        heartbeatAgeS,
        recentDecisions: [],
      })
      setStatus({ title: data.title ?? null })

      // ALG-3481: resolve the strategy_id from /api/nofx/strategies (control
      // plane config). The row ALSO carries the engine's `paused` boolean —
      // and unlike /api/status (adapter mouth, 12s cache: ttl=12.0) it is
      // served FRESH, so it is the honest fast path for the Run/Paused render.
      let coinflipRow: { id: string; paused?: unknown } | null = null
      const listRes = await fetch(`${API_BASE}/api/nofx/strategies`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (listRes.ok) {
        const list = await listRes.json()
        const rows: any[] = Array.isArray(list) ? list : list.strategies || []
        coinflipRow =
          rows.find(
            (s2: any) => (s2.name || '').toLowerCase().includes('coinflip'),
          ) ?? null
        if (coinflipRow) setStrategyId(coinflipRow.id)
      }

      // t_9243cd53 (pause split B): the Run/Paused render derives from the
      // ENGINE-reported `paused` boolean (delivered by pause split A), NEVER
      // process liveness: the worker process stays alive (worker.state
      // 'ready', fresh heartbeat) while the strategy is paused. Precedence is
      // freshness: control-plane row (no cache) → /api/status boolean →
      // /api/status strategy_state string. Every rung is the engine's word.
      const rowPaused =
        typeof coinflipRow?.paused === 'boolean' ? coinflipRow.paused : null
      const statusPaused =
        typeof data.paused === 'boolean' ? data.paused : null
      const enginePaused =
        rowPaused ?? statusPaused ?? data.strategy_state !== 'running'
      setEnabled(!enginePaused)

      // recent decisions from the adapter (engine decisions, newest first)
      const decRes = await fetch(`${API_BASE}/api/decisions/latest?limit=5`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (decRes.ok) {
        const records = await decRes.json()
        const recent: LiveStats['recentDecisions'] = []
        for (const rec of Array.isArray(records) ? records : []) {
          const d = rec?.decisions?.[0]
          if (!d) continue
          recent.push({
            event: d.symbol || '',
            side: d.action === 'open_long' ? 'YES' : 'NO',
            status: d.success ? 'FILLED' : 'SKIPPED',
            outcome: d.outcome === 'HIT' ? 'HIT' : d.outcome === 'MISS' ? 'MISS' : null,
            decidedAt: rec.timestamp || '',
          })
        }
        setStats((prev) => (prev ? { ...prev, recentDecisions: recent } : prev))
      }
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [token, onError])

  useEffect(() => {
    fetchLive()
    // t_9243cd53 (pause split B): poll at 5s so an engine-reported pause or
    // resume — however it was triggered — is on screen within the 5s bound.
    // The toggle's own immediate refetch stays the fast path.
    const interval = setInterval(fetchLive, 5000)
    return () => clearInterval(interval)
  }, [fetchLive])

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
      // split A serves the FRESH engine word in the toggle response body —
      // the /api/status adapter mouth can lag ~12s behind via its cache, so
      // the response's `paused` is the honest immediate render (optimistic
      // flip only if the build predates that field).
      const body = await res.json().catch(() => ({} as Record<string, unknown>))
      setEnabled(typeof body.paused === 'boolean' ? !body.paused : !enabled)
      await fetchLive()
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Toggle failed')
    } finally {
      setToggling(false)
    }
  }

  const market = marketPartsFromStatus(status)
  const engineName = typeof status?.title?.name === 'string' ? status.title.name : null
  const engineSeries = market?.series || null
  // Before the engine names the strategy, the card's own identity key is the
  // only honest label (it is the card for that strategy row).
  const cardTitle = composedStrategyTitle(market, strategyLabel(engineName ?? 'coinflip'))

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
              {cardTitle}
            </h3>
            <p className="mt-0.5 text-xs text-nofx-text-muted">
              Random yes/no each window · paper venue · real{' '}
              {market?.venue ? `${venueLabel(market.venue)} prices` : 'market prices'}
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
                Contracts per trade
              </span>
              <select
                value={params.qty}
                onChange={(e) =>
                  setParams({ ...params, qty: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text"
              >
                {[1, 2, 5, 10].map((q) => (
                  <option key={q} value={q}>
                    {q} contract{q > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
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
                    windowTiming: e.target.value as 'begin' | 'middle' | 'end',
                  })
                }
                className="w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text"
              >
                <option value="begin">Beginning of window</option>
                <option value="middle">Middle of window</option>
                <option value="end">End of window</option>
              </select>
            </label>
            {engineSeries && (
              <div className="space-y-2">
                <span className="block text-xs font-medium text-nofx-text-muted">
                  Series
                </span>
                <div
                  className="w-full rounded-lg border border-[rgba(25,36,52,0.14)] bg-nofx-bg px-3 py-2 text-sm text-nofx-text"
                  title="Reported by the engine"
                >
                  {engineSeries}
                </div>
              </div>
            )}
          </div>
          <p className="mt-3 text-xs text-nofx-text-muted">
            Window timing affects results — beginning has different market
            conditions than end of window.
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
          label="Worker"
          value={stats?.workerState || 'unknown'}
          sublabel={stats?.heartbeatAgeS ? `${stats.heartbeatAgeS}s heartbeat` : ''}
          tone={
            stats?.workerState === 'ready'
              ? 'green'
              : stats?.workerState === 'starting' || stats?.workerState === 'reconciling'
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
