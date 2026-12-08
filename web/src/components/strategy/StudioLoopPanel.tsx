import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ApiError,
  type ArtifactRec,
  type BacktestOut,
  type BuilderFields,
  type Cadence,
  DEFAULT_FIELDS,
  type DraftOut,
  type Fetcher,
  FieldError,
  LANE_DATASETS,
  type SnapshotRow,
  TEMPLATES,
  TEMPLATE_KEYS,
  type TemplateKey,
  buildDraft,
  currentArtifact,
  deployGate,
  fieldsFromDraft,
  fmtUsd,
  newId,
  ownerField,
  pickSnapshot,
  receipt,
  studioApi,
} from '../../lib/studioLoop'

// ALG-3554: the Studio action loop inside the SPA. Every call goes to the
// existing /api/studio contract (the same one the server /studio page uses);
// the backtest runs Nautilus BacktestEngine on the parquet warehouse snapshot
// that matches the draft's cadence. Nothing here is synthesized client-side.

interface Account {
  id: string
  label: string
  mode: string
  status?: string
}

interface Deployment {
  id: string
  status: string
  symbol: string
  max_order_value: string
  max_daily_loss: string
}

interface Props {
  token: string | null
  fetcher?: Fetcher
}

type Busy = '' | 'save' | 'compile' | 'backtest' | 'deploy' | 'load'
type Banner = { ok: boolean; text: string } | null

const DEFAULT_SYMBOL = 'KXBTC15M/USD.SIM'

const inputCls =
  'w-full rounded-md border border-[#1A1813]/20 bg-white px-2 py-1.5 text-sm text-[#1A1813]'
const btnCls =
  'rounded-md px-3 py-1.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40'

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string
  label: string
  error?: string
  children: React.ReactNode
}) {
  return (
    <label className="block text-xs text-[#1A1813]/70" htmlFor={`sl-${id}`}>
      <span className="mb-1 block">{label}</span>
      {children}
      {error ? (
        <span role="alert" data-testid={`err-${id}`} className="mt-1 block text-xs text-red-700">
          {error}
        </span>
      ) : null}
    </label>
  )
}

function EquityChart({ curve }: { curve: Array<{ ts: number; equity: string | number }> }) {
  const pts = curve
    .map((p) => ({ ts: Number(p.ts), eq: Number(p.equity) }))
    .filter((p) => Number.isFinite(p.ts) && Number.isFinite(p.eq))
  if (pts.length < 2) return <p className="text-xs text-[#1A1813]/60">Equity curve has fewer than 2 points.</p>
  const W = 640
  const H = 160
  const t0 = pts[0].ts
  const t1 = pts[pts.length - 1].ts
  let lo = Math.min(...pts.map((p) => p.eq))
  let hi = Math.max(...pts.map((p) => p.eq))
  if (hi === lo) {
    hi += 1
    lo -= 1
  }
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * W
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.ts).toFixed(1)},${y(p.eq).toFixed(1)}`).join(' ')
  const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ')
  return (
    <figure data-testid="equity-chart" className="mt-2">
      <div className="flex justify-between text-[10px] text-[#1A1813]/60">
        <span>high {hi.toFixed(2)}</span>
        <span>{pts.length} points</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label="Equity curve">
        <path d={d} fill="none" stroke="#2563eb" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="flex justify-between text-[10px] text-[#1A1813]/60">
        <span>
          {day(t0)} UTC · low {lo.toFixed(2)}
        </span>
        <span>{day(t1)} UTC</span>
      </figcaption>
    </figure>
  )
}

export function StudioLoopPanel({ token, fetcher }: Props) {
  const f: Fetcher = fetcher || ((...a) => fetch(...a))
  const call = useCallback(
    <T,>(path: string, method = 'GET', body?: unknown) => studioApi<T>(f, token, path, method, body),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, fetcher]
  )

  const [fields, setFields] = useState<BuilderFields>({ ...DEFAULT_FIELDS })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [banner, setBanner] = useState<Banner>(null)
  const [busy, setBusy] = useState<Busy>('')
  const [elapsed, setElapsed] = useState(0)
  const [drafts, setDrafts] = useState<DraftOut[]>([])
  const [draft, setDraft] = useState<DraftOut | null>(null)
  const [compiled, setCompiled] = useState<ArtifactRec | null>(null)
  const [backtest, setBacktest] = useState<BacktestOut | null>(null)
  const [snapshot, setSnapshot] = useState<SnapshotRow | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [accountId, setAccountId] = useState('')
  const [symbol, setSymbol] = useState(DEFAULT_SYMBOL)
  const [deployment, setDeployment] = useState<Deployment | null>(null)
  const runId = useRef(newId())

  const dirty = useMemo(() => {
    if (!draft) return true
    try {
      return JSON.stringify(buildDraft(fields)) !== JSON.stringify(buildDraft(fieldsFromDraft(draft.name, draft.draft)))
    } catch {
      return true
    }
  }, [draft, fields])

  const artifact = compiled && draft && compiled.draft_revision === draft.revision ? compiled : currentArtifact(draft)
  const gate = deployGate(dirty ? null : artifact, backtest)
  const rcpt = receipt(backtest)

  const reportError = useCallback(
    (prefix: string, e: unknown) => {
      if (e instanceof FieldError) {
        setErrors({ [e.field]: e.message })
        setBanner({ ok: false, text: `${prefix}: ${e.message}` })
        return
      }
      if (e instanceof ApiError) {
        const next: Record<string, string> = {}
        for (const fe of e.fields) {
          const owner = ownerField(fe.path, fields.template)
          next[owner] = next[owner] ? `${next[owner]}; ${fe.message}` : fe.message
        }
        setErrors(next)
        setBanner({ ok: false, text: `${prefix}: ${e.message}` })
        return
      }
      setBanner({ ok: false, text: `${prefix}: ${e instanceof Error ? e.message : String(e)}` })
    },
    [fields.template]
  )

  const loadDrafts = useCallback(async () => {
    try {
      const j = await call<{ strategies?: DraftOut[] }>('/api/studio/strategies')
      setDrafts(Array.isArray(j?.strategies) ? j.strategies : [])
    } catch (e) {
      reportError('Could not list drafts', e)
    }
  }, [call, reportError])

  useEffect(() => {
    loadDrafts()
    call<Account[]>('/api/accounts')
      .then((rows) => {
        const list = Array.isArray(rows) ? rows : []
        setAccounts(list)
        const paper = list.find((a) => a.mode === 'paper') || list[0]
        if (paper) setAccountId(paper.id)
      })
      .catch(() => setAccounts([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  useEffect(() => {
    if (busy !== 'backtest') return
    const t0 = Date.now()
    setElapsed(0)
    const iv = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000)
    return () => clearInterval(iv)
  }, [busy])

  const set = (k: keyof BuilderFields, v: string) => {
    setFields((prev) => {
      const next = { ...prev, [k]: v } as BuilderFields
      if (k === 'template') {
        const th = TEMPLATES[v as TemplateKey].thresholds
        if (th) {
          next.entry = String(th.entry)
          next.exit = String(th.exit)
        }
      }
      return next
    })
    setErrors((prev) => {
      if (!prev[k] && !prev.form) return prev
      const n = { ...prev }
      delete n[k]
      delete n.form
      return n
    })
  }

  const openDraft = async (id: string) => {
    if (!id) {
      setDraft(null)
      setCompiled(null)
      setBacktest(null)
      setSnapshot(null)
      setDeployment(null)
      setFields({ ...DEFAULT_FIELDS })
      setErrors({})
      return
    }
    setBusy('load')
    try {
      const d = await call<DraftOut>(`/api/studio/strategies/${encodeURIComponent(id)}`)
      setDraft(d)
      setFields(fieldsFromDraft(d.name, d.draft))
      setCompiled(null)
      setDeployment(null)
      setErrors({})
      const art = currentArtifact(d)
      const bts = await call<{ backtests?: BacktestOut[] }>(`/api/studio/strategies/${encodeURIComponent(id)}/backtests`)
      const list = Array.isArray(bts?.backtests) ? bts.backtests : []
      const latest = (art && list.find((b) => b.artifact?.artifact_hash === art.artifact_hash)) || list[0] || null
      setBacktest(latest)
      setSnapshot(null)
      setBanner({ ok: true, text: `Opened “${d.name}” at revision ${d.revision}.` })
    } catch (e) {
      reportError('Open failed', e)
    } finally {
      setBusy('')
    }
  }

  const save = async () => {
    let body
    try {
      body = buildDraft(fields)
    } catch (e) {
      reportError('Cannot build the draft', e)
      return
    }
    setBusy('save')
    setErrors({})
    try {
      const d = draft
        ? await call<DraftOut>(`/api/studio/strategies/${encodeURIComponent(draft.id)}`, 'PATCH', {
            revision: draft.revision,
            draft: body,
          })
        : await call<DraftOut>('/api/studio/strategies', 'POST', body)
      setDraft(d)
      setFields(fieldsFromDraft(d.name, d.draft))
      setCompiled(null)
      setBacktest(null)
      setSnapshot(null)
      setDeployment(null)
      setBanner({
        ok: true,
        text: draft
          ? `Saved “${d.name}” at revision ${d.revision} — compile it next.`
          : `Created “${d.name}” (revision ${d.revision}) — compile it next.`,
      })
      loadDrafts()
    } catch (e) {
      reportError(draft ? 'Save failed' : 'Create failed', e)
    } finally {
      setBusy('')
    }
  }

  const compile = async () => {
    if (!draft) return
    setBusy('compile')
    setErrors({})
    try {
      const rec = await call<ArtifactRec>(`/api/studio/strategies/${encodeURIComponent(draft.id)}/compile`, 'POST', {})
      setCompiled({ ...rec, draft_revision: draft.revision })
      setBanner({
        ok: true,
        text: `Compiled — artifact ${String(rec.artifact_hash).slice(0, 12)} · ${rec.implementation}${
          rec.strategy_id ? ` · strategy ${String(rec.strategy_id).slice(0, 8)}` : ''
        }`,
      })
    } catch (e) {
      reportError('Compile failed', e)
    } finally {
      setBusy('')
    }
  }

  const runBacktest = async () => {
    if (!draft) return
    const cadence = draft.draft?.signals?.cadence as Cadence
    const lane = LANE_DATASETS[cadence]
    setBusy('backtest')
    setErrors({})
    setBanner({ ok: true, text: `Finding the published ${lane ?? '?'} snapshot for cadence ${cadence}…` })
    try {
      if (!lane) throw new FieldError('cadence', `cadence ${cadence} has no backtest lane`)
      const j = await call<{ snapshots?: SnapshotRow[] }>(`/api/studio/strategies/${encodeURIComponent(draft.id)}/snapshots`)
      const snap = pickSnapshot(Array.isArray(j?.snapshots) ? j.snapshots : [], cadence)
      if (!snap) throw new FieldError('backtest', `no ${lane} snapshot published for cadence ${cadence}`)
      setSnapshot(snap)
      setBanner({
        ok: true,
        text: `Replaying ${snap.row_count ?? '?'} ${cadence} bars from ${snap.snapshot_id} in Nautilus BacktestEngine…`,
      })
      const bt = await call<BacktestOut>(`/api/studio/strategies/${encodeURIComponent(draft.id)}/backtest`, 'POST', {
        snapshot_id: snap.snapshot_id,
      })
      setBacktest(bt)
      const m = bt.metrics || {}
      setBanner({
        ok: true,
        text: `Backtest done — ${bt.dataset?.rows ?? '?'} bars · ${m.filled ?? '?'} fills · ${fmtUsd(
          m.starting_equity
        )} → ${fmtUsd(m.ending_equity)}`,
      })
    } catch (e) {
      reportError('Backtest failed', e)
    } finally {
      setBusy('')
    }
  }

  const deploy = async () => {
    if (!gate.ok || !artifact?.strategy_id || !draft) return
    if (!accountId) {
      setErrors({ account: 'Pick an account to deploy to.' })
      return
    }
    setBusy('deploy')
    try {
      const risk = draft.draft.risk
      const dep = await call<Deployment>('/api/deployments', 'POST', {
        strategy_id: artifact.strategy_id,
        account_id: accountId,
        symbol: symbol.trim(),
        max_order_value: risk.max_order_value,
        max_daily_loss: risk.max_daily_loss,
      })
      setDeployment(dep)
      setBanner({ ok: true, text: `Deployed — ${dep.status} · ${dep.symbol} · caps ${dep.max_order_value}/${dep.max_daily_loss}` })
    } catch (e) {
      reportError('Deploy failed', e)
    } finally {
      setBusy('')
    }
  }

  const tpl = fields.template
  const isSma = tpl === 'sma-trend'
  const m = backtest?.metrics || {}
  const trades = Array.isArray(backtest?.trades) ? backtest.trades : []
  const curve = Array.isArray(backtest?.equity_curve) ? backtest.equity_curve : []

  return (
    <section
      data-testid="studio-loop"
      data-run={runId.current}
      className="rounded-xl border border-[#1A1813] bg-[#F8F5EC] p-5 text-[#1A1813] shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">Strategy Studio loop</h3>
          <p className="mt-1 text-xs text-[#1A1813]/60">
            Template → compile → Nautilus backtest on the warehouse snapshot → results with dataset-hash receipt →
            deploy (paper).
          </p>
        </div>
        <label className="text-xs text-[#1A1813]/70">
          <span className="mr-2">Open draft</span>
          <select
            aria-label="Open draft"
            className="rounded-md border border-[#1A1813]/20 bg-white px-2 py-1 text-sm"
            value={draft?.id || ''}
            disabled={busy !== ''}
            onChange={(e) => openDraft(e.target.value)}
          >
            <option value="">— new draft —</option>
            {drafts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.draft?.signals?.cadence} · rev {d.revision}
              </option>
            ))}
          </select>
        </label>
      </div>

      {banner ? (
        <div
          role="status"
          data-testid="studio-banner"
          className={`mt-3 rounded-md px-3 py-2 text-xs ${banner.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'}`}
        >
          {banner.text}
          {busy === 'backtest' ? <span data-testid="bt-elapsed"> · {elapsed}s elapsed</span> : null}
        </div>
      ) : null}

      {/* Step 1: template + builder */}
      <div className="mt-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-[#1A1813]/60">1 · Template</h4>
        <div role="radiogroup" aria-label="Template" className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {TEMPLATE_KEYS.map((k) => (
            <label
              key={k}
              className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${
                tpl === k ? 'border-[#2563eb] bg-blue-50' : 'border-[#1A1813]/15 bg-white'
              }`}
            >
              <input
                type="radio"
                name="studio-template"
                value={k}
                checked={tpl === k}
                onChange={() => set('template', k)}
                className="mr-2"
              />
              {TEMPLATES[k].label}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-[#1A1813]/60">{TEMPLATES[tpl].blurb}</p>
        {errors.template ? <p className="text-xs text-red-700">{errors.template}</p> : null}

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="col-span-2">
            <Field id="name" label="Name" error={errors.name}>
              <input id="sl-name" className={inputCls} value={fields.name} onChange={(e) => set('name', e.target.value)} />
            </Field>
          </div>
          <Field id="cadence" label="Cadence (snapshot lane)" error={errors.cadence}>
            <select id="sl-cadence" className={inputCls} value={fields.cadence} onChange={(e) => set('cadence', e.target.value)}>
              {(Object.keys(LANE_DATASETS) as Cadence[]).map((c) => (
                <option key={c} value={c}>
                  {c} · {LANE_DATASETS[c]}
                </option>
              ))}
            </select>
          </Field>
          <Field id="bars" label="Warm-up bars" error={errors.bars}>
            <input id="sl-bars" className={inputCls} inputMode="numeric" value={fields.bars} onChange={(e) => set('bars', e.target.value)} />
          </Field>
          {isSma ? (
            <>
              <Field id="fast" label="Fast SMA period" error={errors.fast}>
                <input id="sl-fast" className={inputCls} inputMode="numeric" value={fields.fast} onChange={(e) => set('fast', e.target.value)} />
              </Field>
              <Field id="slow" label="Slow SMA period" error={errors.slow}>
                <input id="sl-slow" className={inputCls} inputMode="numeric" value={fields.slow} onChange={(e) => set('slow', e.target.value)} />
              </Field>
            </>
          ) : (
            <>
              <Field id="period" label="RSI period" error={errors.period}>
                <input id="sl-period" className={inputCls} inputMode="numeric" value={fields.period} onChange={(e) => set('period', e.target.value)} />
              </Field>
              <Field id="entry" label="Entry threshold" error={errors.entry}>
                <input id="sl-entry" className={inputCls} inputMode="decimal" value={fields.entry} onChange={(e) => set('entry', e.target.value)} />
              </Field>
              <Field id="exit" label="Exit threshold" error={errors.exit}>
                <input id="sl-exit" className={inputCls} inputMode="decimal" value={fields.exit} onChange={(e) => set('exit', e.target.value)} />
              </Field>
            </>
          )}
          <Field id="maxOrderValue" label="Max order value (USD)" error={errors.maxOrderValue}>
            <input id="sl-maxOrderValue" className={inputCls} value={fields.maxOrderValue} onChange={(e) => set('maxOrderValue', e.target.value)} />
          </Field>
          <Field id="maxDailyLoss" label="Max daily loss (USD)" error={errors.maxDailyLoss}>
            <input id="sl-maxDailyLoss" className={inputCls} value={fields.maxDailyLoss} onChange={(e) => set('maxDailyLoss', e.target.value)} />
          </Field>
        </div>
        {errors.form ? <p className="mt-2 text-xs text-red-700">{errors.form}</p> : null}
        <button
          type="button"
          className={`${btnCls} mt-3 bg-[#2563eb]`}
          disabled={busy !== '' || (!!draft && !dirty)}
          onClick={save}
        >
          {busy === 'save' ? 'Saving…' : draft ? `Save revision ${draft.revision + 1}` : 'Create draft'}
        </button>
        {draft ? (
          <span className="ml-3 text-xs text-[#1A1813]/60">
            Draft <code>{draft.id.slice(0, 8)}</code> · revision {draft.revision}
            {dirty ? ' · unsaved edits' : ''}
          </span>
        ) : null}
      </div>

      {/* Step 2: compile */}
      <div className="mt-5 border-t border-[#1A1813]/10 pt-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-[#1A1813]/60">2 · Compile</h4>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" className={`${btnCls} bg-[#26a69a]`} disabled={!draft || dirty || busy !== ''} onClick={compile}>
            {busy === 'compile' ? 'Compiling…' : 'Compile'}
          </button>
          <span data-testid="compile-status" className="text-xs">
            {!draft
              ? 'Create the draft first.'
              : dirty
                ? 'Save your edits before compiling.'
                : artifact
                  ? `Compiled · ${artifact.implementation} · artifact ${artifact.artifact_hash.slice(0, 12)}${
                      artifact.deployable ? ' · deployable' : ' · not deployable'
                    }`
                  : `Revision ${draft.revision} not compiled yet.`}
          </span>
        </div>
      </div>

      {/* Step 3: backtest */}
      <div className="mt-5 border-t border-[#1A1813]/10 pt-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-[#1A1813]/60">3 · Backtest</h4>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={`${btnCls} bg-[#7E57C2]`}
            disabled={!draft || dirty || !artifact || busy !== ''}
            onClick={runBacktest}
          >
            {busy === 'backtest' ? `Backtesting… ${elapsed}s` : 'Run backtest'}
          </button>
          <span className="text-xs text-[#1A1813]/60">
            {draft
              ? `Cadence ${draft.draft?.signals?.cadence} → snapshot lane ${
                  LANE_DATASETS[draft.draft?.signals?.cadence as Cadence] ?? '?'
                }${draft.draft?.signals?.cadence === '5m' ? ' (10,080 bars — a few minutes)' : ''}`
              : ''}
          </span>
        </div>
        {errors.backtest ? <p data-testid="err-backtest" className="mt-1 text-xs text-red-700">{errors.backtest}</p> : null}
        {snapshot && busy === 'backtest' ? (
          <p className="mt-1 text-xs text-[#1A1813]/60">
            Snapshot <code>{snapshot.snapshot_id}</code> · {snapshot.row_count ?? '?'} rows
          </p>
        ) : null}
      </div>

      {/* Step 4: results */}
      {backtest ? (
        <div data-testid="bt-results" className="mt-5 border-t border-[#1A1813]/10 pt-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-[#1A1813]/60">4 · Results</h4>
          {rcpt ? (
            <div data-testid="dataset-receipt" className="mt-2 rounded-md border border-emerald-700/30 bg-emerald-50 px-3 py-2 text-xs">
              <div>
                Dataset receipt · snapshot <code data-testid="receipt-snapshot">{rcpt.snapshotId}</code>
              </div>
              <div className="break-all">
                sha256 <code data-testid="receipt-sha">{rcpt.sha256}</code>
              </div>
              <div className="text-[#1A1813]/60">
                {backtest.dataset?.rows ?? '?'} bars · {backtest.dataset?.instrument_id} · {backtest.dataset?.start} →{' '}
                {backtest.dataset?.end} · {backtest.executor}
                {backtest.evidence?.notebook_url ? (
                  <>
                    {' · '}
                    <a className="underline" href={backtest.evidence.notebook_url} target="_blank" rel="noreferrer">
                      evidence notebook
                    </a>
                  </>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-red-700">This backtest has no dataset-hash receipt.</p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-5">
            {[
              ['Starting equity', fmtUsd(m.starting_equity)],
              ['Ending equity', fmtUsd(m.ending_equity)],
              ['PnL', fmtUsd(m.pnl)],
              ['Fills', String(m.filled ?? trades.length)],
              ['Max drawdown', fmtUsd(m.max_drawdown)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md bg-white px-2 py-1.5">
                <div className="text-[10px] uppercase text-[#1A1813]/50">{k}</div>
                <div data-testid={`metric-${k.toLowerCase().replace(/ /g, '-')}`} className="font-mono text-sm">
                  {v}
                </div>
              </div>
            ))}
          </div>
          <EquityChart curve={curve} />
          <details className="mt-2" open={trades.length <= 20}>
            <summary className="cursor-pointer text-xs text-[#1A1813]/70">Fills ({trades.length})</summary>
            <div className="max-h-64 overflow-auto">
              <table className="mt-1 w-full text-xs">
                <thead>
                  <tr className="text-left text-[#1A1813]/50">
                    <th>Time (UTC)</th>
                    <th>Side</th>
                    <th>Qty</th>
                    <th>Price</th>
                    <th>Fee</th>
                  </tr>
                </thead>
                <tbody data-testid="fills-body">
                  {trades.map((t, i) => {
                    const ns = Number(t.event)
                    const when = Number.isFinite(ns) && ns > 0 ? new Date(ns / 1e6).toISOString().slice(0, 16).replace('T', ' ') : '—'
                    return (
                      <tr key={`${t.event}-${i}`} className="border-t border-[#1A1813]/10 font-mono">
                        <td>{when}</td>
                        <td className={t.side === 'BUY' ? 'text-emerald-700' : 'text-red-700'}>{t.side}</td>
                        <td>{t.qty}</td>
                        <td>{t.price}</td>
                        <td>{t.fee}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      ) : null}

      {/* Step 5: deploy gate */}
      <div className="mt-5 border-t border-[#1A1813]/10 pt-4">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-[#1A1813]/60">5 · Deploy (paper)</h4>
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field id="account" label="Account" error={errors.account}>
            <select id="sl-account" className={inputCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.length ? null : <option value="">— no accounts —</option>}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({a.mode})
                </option>
              ))}
            </select>
          </Field>
          <Field id="symbol" label="Symbol">
            <input id="sl-symbol" className={inputCls} value={symbol} onChange={(e) => setSymbol(e.target.value)} />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="deploy-btn"
            className={`${btnCls} bg-[#1A1813]`}
            disabled={!gate.ok || busy !== '' || !!deployment}
            onClick={deploy}
          >
            {busy === 'deploy' ? 'Deploying…' : 'Deploy'}
          </button>
          <span data-testid="deploy-gate" className={`text-xs ${gate.ok ? 'text-emerald-700' : 'text-[#1A1813]/60'}`}>
            {deployment ? `Deployed ${deployment.id.slice(0, 8)} · ${deployment.status}` : gate.reason}
          </span>
        </div>
      </div>
    </section>
  )
}

export default StudioLoopPanel
