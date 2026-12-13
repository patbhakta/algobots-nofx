import { useState } from 'react'

interface Draft {
  schema_version: number
  name: string
  universe: Record<string, unknown>
  signals: Record<string, unknown>
  decision?: Record<string, unknown>
  risk?: Record<string, unknown>
  baseline?: unknown
}

interface ConvertResponse {
  draft: Draft
  warnings: string[]
}

interface CompileResult {
  artifact_hash: string
  compiler_version: string
  implementation: string
  warnings: string[]
}

// Draft universe.symbols is loosely typed (Record<string, unknown>): render it
// only when the engine actually sent an array; anything else stays undefined,
// matching the original `symbols?.join?.(…)` optional-call behavior.
const draftUniverseSymbols = (
  universe: Record<string, unknown> | undefined
): string | undefined =>
  Array.isArray(universe?.symbols) ? (universe.symbols as unknown[]).join(', ') : undefined

// AlgoBots: AI strategy conversion — paste Pine Script or English, the AI lane
// converts it to a Nautilus studio draft, then create + compile against the
// real engine pipeline. The same lane a human operator uses, productized.
export function StrategyConvert() {
  const [source, setSource] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState<'' | 'convert' | 'compile' | 'backtest'>('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<ConvertResponse | null>(null)
  const [compiled, setCompiled] = useState<CompileResult | null>(null)
  const [published, setPublished] = useState('')
  // strategy id MUST survive re-renders (busy toggles) — useState, not a let.
  const [draftId, setDraftId] = useState<string | null>(null)

  const [backtest, setBacktest] = useState<null | {
    metrics: Record<string, string | number>
    equity_curve: Array<{ ts: number; equity: string }>
    dataset: { id?: string; sha256?: string; rows?: number }
    executor?: string
  }>(null)

  // Verified replay lanes (2026-12-08): cadence -> warehouse dataset. A mismatch
  // is refused by the engine, so the snapshot must match the draft's cadence.
  const LANE_DATASET: Record<string, string> = {
    '5m': 'binance-btc5m',
    '15m': 'massive-btc15m',
    '1d': 'openbb-spy-daily',
  }

  const runBacktest = async () => {
    if (!result || busy) return
    setBusy('backtest')
    setError('')
    setBacktest(null)
    try {
      // find the lane-matched snapshot for this draft
      const snaps = await fetch(`/api/studio/strategies/${draftId}/snapshots`).then((r) => r.json())
      const lane =
        LANE_DATASET[String(result.draft.signals?.cadence ?? '')] ?? ''
      const list: Array<Record<string, unknown>> = Array.isArray(snaps?.snapshots) ? snaps.snapshots : []
      const chosen = list.find((x) => String(x.dataset) === lane) ?? list[0]
      const snapshotId = chosen ? String(chosen.catalog_path) : ''
      if (!snapshotId) throw new Error('no warehouse snapshot for this strategy')
      const run = await fetch(`/api/studio/strategies/${draftId}/backtest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot_id: snapshotId }),
      })
      const d = await run.json()
      if (!run.ok) {
        const detail = d?.detail
        const msg =
          typeof detail === 'string'
            ? detail
            : detail?.message
              ? `${detail.field ?? 'backtest'}: ${detail.message}`
              : `backtest failed (${run.status})`
        throw new Error(msg)
      }
      setBacktest({
        metrics: d.metrics ?? {},
        equity_curve: d.equity_curve ?? [],
        dataset: d.dataset ?? {},
        executor: d.executor,
      })
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy('')
    }
  }

  const convert = async () => {
    if (!source.trim()) return
    setBusy('convert')
    setError('')
    setResult(null)
    setCompiled(null)
    try {
      const r = await fetch('/api/ai/convert-strategy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: source.trim(), name: name.trim() }),
      })
      const d = await r.json()
      if (!r.ok) {
        setError(d.detail || `conversion failed (${r.status})`)
        if (d.draft) setResult({ draft: d.draft, warnings: d.warnings || [] })
      } else {
        setResult(d)
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy('')
    }
  }

  const createAndCompile = async () => {
    if (!result) return
    setBusy('compile')
    setError('')
    setCompiled(null)
    try {
      const token = (localStorage.getItem('api_token') || localStorage.getItem('auth_token')) || ''
      const create = await fetch('/api/studio/strategies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(result.draft),
      })
      const cd = await create.json()
      if (!create.ok) {
        setError(cd.detail || `draft rejected (${create.status})`)
        return
      }
      const comp = await fetch(`/api/studio/strategies/${cd.id}/compile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: '{}',
      })
      const compd = await comp.json()
      if (!comp.ok) {
        setError(compd.detail || `compile failed (${comp.status})`)
        return
      }
      setCompiled(compd)
      setDraftId(cd.id)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4 space-y-3 text-neutral-800 shadow-sm">
      <div>
        <h2 className="text-lg font-semibold">Convert a strategy</h2>
        <p className="text-xs text-neutral-500">
          Paste Pine Script or plain English. The AI lane converts it to a Nautilus studio
          draft, then creates and compiles it on the engine.
        </p>
      </div>
      <div className="flex gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Strategy name (optional)"
          className="w-48 px-2 py-1.5 rounded-md border border-neutral-300 bg-white text-sm text-neutral-800"
        />
        <button
          onClick={convert}
          disabled={busy !== '' || !source.trim()}
          className="px-4 py-1.5 rounded-md bg-[#7E57C2] hover:bg-[#9575CD] disabled:opacity-40 text-white text-sm font-semibold"
        >
          {busy === 'convert' ? 'Converting…' : 'Convert with AI'}
        </button>
        {result && (
          <button
            onClick={createAndCompile}
            disabled={busy !== ''}
            className="px-4 py-1.5 rounded-md bg-[#26a69a] hover:bg-[#2bb673] disabled:opacity-40 text-white text-sm font-semibold"
          >
            {busy === 'compile' ? 'Compiling…' : 'Create & compile'}
          </button>
        )}
      </div>
      <textarea
        value={source}
        onChange={(e) => setSource(e.target.value)}
        placeholder={'// Pine Script or English…\ne.g. Buy KXBTC 15m when RSI 14 drops below 30. Exit when RSI rises above 55.'}
        spellCheck={false}
        rows={6}
        className="w-full px-3 py-2 rounded-md border border-neutral-300 bg-white font-mono text-xs text-neutral-800 placeholder:text-neutral-400"
      />
      {error && (
        <div className="rounded-md border border-red-800 bg-red-950/40 px-3 py-2 text-xs text-red-300">{error}</div>
      )}
      {result && (
        <div className="space-y-2">
          {result.warnings.length > 0 && (
            <div className="rounded-md border border-amber-800 bg-amber-950/40 px-3 py-2 text-xs text-amber-300 space-y-1">
              {result.warnings.map((w, i) => (
                <div key={i}>⚠ {w}</div>
              ))}
            </div>
          )}
          <details>
            <summary className="text-xs cursor-pointer opacity-70">
              Draft JSON — {result.draft.name} (
              {draftUniverseSymbols(result.draft.universe)})
            </summary>
            <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-neutral-950 p-2 text-[10px] leading-tight">
              {JSON.stringify(result.draft, null, 2)}
            </pre>
          </details>
        </div>
      )}
      {published && (
        <div className="rounded-md border border-blue-800 bg-blue-950/40 px-3 py-2 text-xs text-blue-300">
          {published}
        </div>
      )}
      {compiled && (
        <button
          onClick={async () => {
            try {
              const r = await fetch('/api/ai/publish-strategy', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  name: result?.draft.name,
                  draft_id: draftId,
                  artifact_hash: compiled.artifact_hash,
                  draft: result?.draft,
                }),
              })
              const d = await r.json()
              setPublished(d.published ? `Published to the Strategy tab (id ${String(d.id).slice(0, 8)}) — turn it on/off there.` : `Publish failed: ${JSON.stringify(d).slice(0, 120)}`)
            } catch (e) {
              setPublished(`Publish error: ${e}`)
            }
          }}
          className="px-4 py-1.5 rounded-md bg-[#2962FF] hover:bg-[#448AFF] text-white text-sm font-semibold"
        >
          Publish to Strategy tab
        </button>
      )}
      {compiled && (
        <div className="rounded-md border border-emerald-800 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-300 space-y-1">
          <div>✓ Compiled on the engine — implementation {compiled.implementation}</div>
          <div className="font-mono opacity-70">artifact {compiled.artifact_hash.slice(0, 24)}…</div>
          {compiled.warnings?.map((w, i) => (
            <div key={i} className="opacity-80">
              {w}
            </div>
          ))}
        </div>
      )}
      {compiled && !backtest && (
        <button
          onClick={runBacktest}
          disabled={busy !== ''}
          className="px-4 py-1.5 rounded-md bg-[#26a69a] hover:bg-[#2bb673] disabled:opacity-40 text-white text-sm font-semibold"
        >
          {busy === 'backtest' ? 'Running on Nautilus… (can take a minute)' : 'Run Nautilus backtest'}
        </button>
      )}
      {backtest && (
        <div className="rounded-md border border-emerald-800 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200 space-y-2">
          <div className="font-semibold">Engine results — NautilusTrader BacktestEngine</div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 font-mono">
            <span>start ${String(backtest.metrics.starting_equity ?? '—')}</span>
            <span>end ${String(backtest.metrics.ending_equity ?? '—')}</span>
            <span className={Number(backtest.metrics.pnl) >= 0 ? 'text-emerald-400' : 'text-red-400'}>
              PnL ${String(backtest.metrics.pnl ?? '—')}
            </span>
            <span>fills {String(backtest.metrics.filled ?? '—')}</span>
            <span>intervals {String(backtest.metrics.intervals ?? '—')}</span>
            <span>max dd ${String(backtest.metrics.max_drawdown ?? '—')}</span>
          </div>
          <div className="font-mono opacity-70">
            dataset {backtest.dataset.id ?? '—'} · sha {String(backtest.dataset.sha256 ?? '—').slice(0, 16)}… ·
            rows {String(backtest.dataset.rows ?? '—')} · executor {backtest.executor ?? '—'}
          </div>
          <div className="opacity-80">
            Full results also appear on the Strategy tab and the leaderboard.
          </div>
        </div>
      )}
    </div>
  )
}
