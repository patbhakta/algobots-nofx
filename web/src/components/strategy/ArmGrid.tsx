import { useCallback, useEffect, useState } from "react"
import { Activity, RefreshCw, ShieldAlert, Wallet } from "lucide-react"

const API_BASE = import.meta.env.VITE_API_BASE || ""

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
        setErr(e instanceof Error ? e.message : "feed error")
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
        <Activity className="animate-pulse" size={16} /> Loading live feed…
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

  const feedLive = live?.feed?.state === "live"
  const breakerOpen = breaker?.state && breaker.state !== "closed"

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-[#1A1813]/70">
          <Activity size={15} />
          <span>
            Feed {live?.feed?.event ?? "—"} ·{" "}
            <span className={feedLive ? "text-emerald-700" : "text-amber-700"}>
              {live?.feed?.state ?? "unknown"} ({Math.round(live?.feed?.age_s ?? -1)}s old)
            </span>
          </span>
        </div>
        <div className="flex items-center gap-3 text-sm">
          {breaker && (
            <span
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 ${
                breakerOpen ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"
              }`}
            >
              <ShieldAlert size={13} /> breaker: {breaker.state}
            </span>
          )}
          <span className="flex items-center gap-1.5 text-[#1A1813]/70">
            <Wallet size={14} /> paper mode
          </span>
          <button
            className="flex items-center gap-1.5 text-xs text-[#1A1813]/60 hover:text-[#1A1813]"
            onClick={() => load(token)}
          >
            <RefreshCw size={13} /> refresh
          </button>
        </div>
      </div>
    </section>
  )
}
