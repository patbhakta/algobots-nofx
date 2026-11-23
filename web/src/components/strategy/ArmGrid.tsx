import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, Loader2, RefreshCw, ShieldAlert, Wallet } from 'lucide-react'

const API_BASE = import.meta.env.VITE_API_BASE || ''

export type ArmId = 'coin' | 'patb'

export interface ArmMeta {
  id: ArmId
  name: string
  blurb: string
}

export const ARMS: ArmMeta[] = [
  { id: 'coin', name: 'Coinflip — 5m Kalshi BTC', blurb: 'Random YES/NO each 5-min offering — the control group.' },
  { id: 'patb', name: 'PatB Probability V3', blurb: 'Your probability strategy (Pine source preserved) — conversion in progress.' },
]

export interface StudioLive {
  as_of: number
  feed: { state: string; age_s: number; event: string }
  workers: Array<{ account: string; state: string; heartbeat_age_s: number }>
  decisions: Array<Record<string, any>>
  counts: { logged: Record<string, number>; settled?: number | Record<string, any> }
}

export interface BreakerState {
  state: string
  updated_at?: string
}

interface Props {
  token: string | null
  onRefreshToken?: () => Promise<string | null>
}

function pct(n: number): string {
  return `${(n * 100).toFixed(0)}%`
}

function ArmCard({
  arm,
  decisions,
  worker,
  logged,
}: {
  arm: ArmMeta
  decisions: Array<Record<string, any>>
  worker: { account: string; state: string; heartbeat_age_s: number } | undefined
  logged: number
}) {
  const mine = useMemo(() => decisions.filter((d) => d.strategy === arm.id), [decisions, arm.id])
  const recent = mine.slice(0, 12)
  const fills = mine.filter((d) => d.execution === 'FILLED')
  const settled = mine.filter((d) => d.outcome === 'HIT' || d.outcome === 'MISS')
  const hits = settled.filter((d) => d.outcome === 'HIT').length
  const hitRate = settled.length ? hits / settled.length : null
  const blocked = mine.filter((d) => d.risk_blocked).slice(0, 3)
  const lastP = recent[0]?.p_up != null ? Number(recent[0].p_up) : null
  const abstaining = recent.length > 0 && recent.every((d) => d.execution !== 'FILLED' && d.side == null)
  const live = (worker?.state === 'ready' && (worker?.heartbeat_age_s ?? 999) < 90) || recent.length > 0

  return (
    <div className="rounded-xl border border-[#1A1813] bg-[#F8F5EC] p-5 shadow-sm">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-2.5 w-2.5 rounded-full ${live ? 'bg-emerald-500' : 'bg-zinc-300'}`}
              aria-label={live ? 'live' : 'idle'}
            />
            <h3 className="text-base font-semibold text-[#1A1813]">{arm.name}</h3>
          </div>
          <p className="mt-1 text-xs text-[#1A1813]/60">{arm.blurb}</p>
        </div>
        <span className="rounded-full border border-[#1A1813]/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[#1A1813]/60">
          {worker?.state ?? 'no worker'}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-2 text-center">
        <Stat label="Decisions" value={String(logged)} />
        <Stat label="Fills" value={String(fills.length)} />
        <Stat label="Hit rate" value={hitRate == null ? '—' : pct(hitRate)} />
        <Stat
          label="P(up) last"
          value={lastP == null ? '—' : lastP.toFixed(3)}
        />
      </div>

      {abstaining && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-700">
          <ShieldAlert size={14} /> Abstaining — no edge this window (by design).
        </p>
      )}

      {blocked.length > 0 && (
        <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <div className="flex items-center gap-1.5 font-medium">
            <ShieldAlert size={13} /> Risk-blocked ({blocked.length} shown)
          </div>
          <ul className="mt-1 space-y-0.5">
            {blocked.map((d, i) => (
              <li key={i} className="truncate">
                {String(d.reason ?? 'blocked by risk gate')}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 space-y-1 border-t border-[#1A1813]/10 pt-3">
        {recent.slice(0, 4).map((d, i) => (
          <div key={i} className="flex items-center justify-between text-xs text-[#1A1813]/75">
            <span className="font-mono">{String(d.event ?? '')}</span>
            <span className="flex items-center gap-2">
              <span>{d.execution ?? '—'}</span>
              {d.outcome && (
                <span
                  className={
                    d.outcome === 'HIT'
                      ? 'rounded bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-800'
                      : 'rounded bg-rose-100 px-1.5 py-0.5 font-medium text-rose-800'
                  }
                >
                  {d.outcome}
                </span>
              )}
            </span>
          </div>
        ))}
        {recent.length === 0 && <p className="text-xs text-[#1A1813]/50">No decisions yet.</p>}
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white/70 px-2 py-2">
      <div className="text-sm font-semibold text-[#1A1813]">{value}</div>
      <div className="text-[10px] uppercase tracking-wide text-[#1A1813]/50">{label}</div>
    </div>
  )
}

function StagedCard({ arm }: { arm: ArmMeta }) {
  return (
    <div className="rounded-xl border border-dashed border-[#1A1813]/30 bg-[#F8F5EC] p-5">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-semibold text-[#1A1813]">{arm.name}</h3>
        <span className="rounded-full border border-[#1A1813]/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[#1A1813]/50">
          staged
        </span>
      </div>
      <p className="mt-1 text-xs text-[#1A1813]/60">{arm.blurb}</p>
      <div className="mt-4 rounded-lg bg-white/70 px-3 py-3 text-xs text-[#1A1813]/70">
        <div className="font-medium text-[#1A1813]">Coming online</div>
        <div className="mt-1">
          Pine → Nautilus conversion queued behind the coinflip plumbing proof. Card goes live
          with real decisions, fills and hit rate the moment the strategy compiles down to the
          engine — no placeholder numbers.
        </div>
      </div>
    </div>
  )
}

export function ArmGrid({ token, onRefreshToken }: Props) {
  const [live, setLive] = useState<StudioLive | null>(null)
  const [breaker, setBreaker] = useState<BreakerState | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(
    async (tok: string | null) => {
      if (!tok) return
      try {
        const res = await fetch(`${API_BASE}/api/nofx/studio/live`, {
          headers: { Authorization: `Bearer ${tok}` },
        })
        if (res.status === 401 && onRefreshToken) {
          const fresh = await onRefreshToken()
          if (fresh) return load(fresh)
        }
        if (!res.ok) throw new Error(`studio/live ${res.status}`)
        setLive(await res.json())
        setErr(null)
      } catch (e) {
        setErr(e instanceof Error ? e.message : 'feed error')
      } finally {
        setLoading(false)
      }
    },
    [onRefreshToken]
  )

  useEffect(() => {
    load(token)
    const t = setInterval(() => load(token), 30_000)
    return () => clearInterval(t)
  }, [token, load])

  useEffect(() => {
    if (!token) return
    fetch(`${API_BASE}/api/deployments/fleet/breaker`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setBreaker(d))
      .catch(() => {})
  }, [token])

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-[#1A1813]/10 bg-[#F8F5EC] p-5 text-sm text-[#1A1813]/60">
        <Loader2 className="animate-spin" size={16} /> Loading live arms…
      </div>
    )
  }

  if (err) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
        Live feed unavailable: {err}
        <button className="ml-3 underline" onClick={() => load(token)}>
          retry
        </button>
      </div>
    )
  }

  const workers = live?.workers ?? []
  const decisions = live?.decisions ?? []
  const feedLive = live?.feed?.state === 'live'
  const breakerOpen = breaker?.state && breaker.state !== 'closed'

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-[#1A1813]/70">
          <Activity size={15} />
          <span>
            Feed {live?.feed?.event ?? '—'} ·{' '}
            <span className={feedLive ? 'text-emerald-700' : 'text-amber-700'}>
              {live?.feed?.state ?? 'unknown'} ({Math.round(live?.feed?.age_s ?? -1)}s old)
            </span>
          </span>
        </div>
        <div className="flex items-center gap-3 text-sm">
          {breaker && (
            <span
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 ${
                breakerOpen ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              <ShieldAlert size={13} /> breaker: {breaker.state}
            </span>
          )}
          <span className="flex items-center gap-1.5 text-[#1A1813]/70">
            <Wallet size={14} /> paper mode
          </span>
          <button
            className="flex items-center gap-1 text-xs text-[#1A1813]/60 hover:text-[#1A1813]"
            onClick={() => load(token)}
          >
            <RefreshCw size={13} /> refresh
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {ARMS.map((arm) =>
          arm.id === 'coin' ? (
            <ArmCard
              key={arm.id}
              arm={arm}
              decisions={decisions}
              worker={workers.find((w) => w.account === arm.id)}
              logged={live?.counts?.logged?.[arm.id] ?? 0}
            />
          ) : (
            <StagedCard key={arm.id} arm={arm} />
          )
        )}
      </div>
    </section>
  )
}
