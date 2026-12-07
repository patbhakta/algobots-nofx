import { useEffect, useMemo, useRef, useState } from 'react'
import { VelaWorkspace } from '@luxalgo/vela/workspace'
import { registerAlgoBotsIndicators } from '../lib/velaIndicators'
import { PineWorkerEngine } from '@luxalgo/vela-pinets'
import type { DataProvider, OHLCV, SymbolDescriptor } from '@luxalgo/vela'

// AlgoBots Charts tab — Vela™ by LuxAlgo renders the chart (candles, drawings,
// 70+ indicators, symbol/timeframe UI). Bars come from OUR adapter
// (binance.vision lane + Nautilus warehouse) — the wrapper law: data flows
// through the AlgoBots stack, never exchange-direct from the browser.
// The Probability — Prediction Markets model (Pine "Prob PM" port) runs as
// React panels next to the chart, scored on the same bars.

interface Kline {
  openTime: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  closeTime: number
}

// ---- data provider: /api/klines through the AlgoBots adapter ------------
const INTERVAL: Record<string, string> = {
  '1': '1m', '1m': '1m', '5': '5m', '5m': '5m', '15': '15m', '15m': '15m',
  '60': '1h', '1h': '1h', '240': '4h', '4h': '4h', D: '1d', '1d': '1d',
  W: '1w', '1w': '1w',
}

const PRESETS = ['BTC', 'KXBTC15M', 'VOO', 'QQQ', 'ETH', 'SOL']

const algobotsProvider: DataProvider = {
  async getBars(ticker, timeframe, range) {
    const interval = INTERVAL[timeframe] ?? INTERVAL[String(timeframe)]
    if (!interval) return []
    const url =
      `/api/klines?symbol=${encodeURIComponent(String(ticker))}&interval=${interval}` +
      `&limit=${range?.limit ?? 5000}`
    const rows: Kline[] = await (await fetch(url)).json()
    if (!Array.isArray(rows)) return []
    const bars: OHLCV[] = rows.map((k) => ({
      time: k.openTime,
      open: k.open,
      high: k.high,
      low: k.low,
      close: k.close,
      volume: k.volume,
    }))
    bars.sort((a, b) => a.time - b.time)
    return bars.filter((b, i) => i === 0 || b.time !== bars[i - 1].time)
  },
  async listSymbols(): Promise<SymbolDescriptor[]> {
    return PRESETS.map((t) => ({
      ticker: t,
      description: t === 'KXBTC15M' ? 'Kalshi BTC 15m up/down' : `${t} · AlgoBots feed`,
      type: t === 'KXBTC15M' ? 'prediction' : 'crypto',
      prefix: 'ALGOBOTS',
    }))
  },
}

// ==== Probability — Prediction Markets (Pine v6 port) =====================
const NB = 25
const FEE_C = 1.0
const KELLY_FRAC = 0.25

function normCdf(x: number): number {
  const t = 1.0 / (1.0 + 0.2316419 * Math.abs(x))
  const d = 0.3989422804 * Math.exp((-x * x) / 2)
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return x >= 0 ? 1 - p : p
}

const bucketOf = (z: number) => Math.max(0, Math.min(NB - 1, Math.floor((z + 3.0) / 0.25)))

interface WinCfg {
  name: string
  on: boolean
  lenMin: number
}

interface RelRow {
  n: number
  avgP: number
  happened: number
}

interface WinResult {
  name: string
  lenMin: number
  active: boolean
  wOpen: number | null
  start: number | null
  end: number | null
  tau: number | null
  pUp: number | null
  pModel: number | null
  pNext: number | null
  sigMin: number | null
  bsModel: number
  bsCal: number
  bsN: number
  nWin: number
  nUp: number
  rel: RelRow[]
  series: { t: number; p: number; open: number; start: number; end: number }[]
}

const DAILY_ANCHOR_MS = 22 * 3600000 // 17:00 ET in UTC (EST)

function winStartMs(lenMin: number, tms: number) {
  if (lenMin === 1440) {
    const L = 86400000
    return Math.floor((tms - DAILY_ANCHOR_MS) / L) * L + DAILY_ANCHOR_MS
  }
  const L = lenMin * 60000
  return Math.floor(tms / L) * L
}

function runModel(bars: Kline[], chartSec: number, volHL: number, kPrior: number, cfgs: WinCfg[]): WinResult[] {
  const barMin = chartSec / 60.0
  const lam = Math.pow(0.5, 1.0 / volHL)
  const results: WinResult[] = cfgs.map((c) => ({
    name: c.name,
    lenMin: c.lenMin,
    active: c.on && c.lenMin * 60 >= chartSec,
    wOpen: null, start: null, end: null, tau: null, pUp: null, pModel: null, pNext: null, sigMin: null,
    bsModel: 0, bsCal: 0, bsN: 0, nWin: 0, nUp: 0,
    rel: Array.from({ length: 10 }, () => ({ n: 0, avgP: 0, happened: 0 })),
    series: [],
  }))
  if (bars.length < 2) return results

  const st = cfgs.map(() => ({
    start: null as number | null,
    wOpen: null as number | null,
    full: false,
    zN: new Array<number>(NB).fill(0),
    zRes: new Array<number>(NB).fill(0),
    pendB: [] as number[],
    pendM: [] as number[],
    pendP: [] as number[],
    lastCol: 0,
    uuN: 0, uuUp: 0, duN: 0, duUp: 0,
  }))

  let ev: number | null = null
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const prevClose = i > 0 ? bars[i - 1].close : null
    const r = prevClose ? Math.log(b.close / prevClose) : null
    if (r !== null) ev = ev === null ? r * r : lam * ev + (1 - lam) * r * r
    const sigMin = ev === null ? null : Math.sqrt(ev / barMin)

    cfgs.forEach((cfg, wi) => {
      const s = st[wi]
      const res = results[wi]
      if (!res.active) return
      const ws = winStartMs(cfg.lenMin, b.openTime)
      if (s.start === null || ws !== s.start) {
        if (s.full && s.wOpen !== null && prevClose !== null) {
          const up = prevClose >= s.wOpen
          const o = up ? 1.0 : 0.0
          for (let j = 0; j < s.pendB.length; j++) {
            const bk = s.pendB[j]
            const pm = s.pendM[j]
            const pc = s.pendP[j]
            s.zN[bk] += 1
            s.zRes[bk] += o - pm
            res.bsModel += (pm - o) * (pm - o)
            res.bsCal += (pc - o) * (pc - o)
            res.bsN += 1
            const bin = Math.min(9, Math.floor(pc * 10))
            res.rel[bin].n += 1
            res.rel[bin].avgP += pc
            if (up) res.rel[bin].happened += 1
          }
          if (s.lastCol === 1) { s.uuN++; if (up) s.uuUp++ }
          else if (s.lastCol === -1) { s.duN++; if (up) s.duUp++ }
          s.lastCol = up ? 1 : -1
          res.nWin++
          if (up) res.nUp++
        }
        s.full = s.start !== null
        s.start = ws
        s.wOpen = b.open
        s.pendB = []; s.pendM = []; s.pendP = []
      }
      const end = ws + cfg.lenMin * 60000
      const tau = (end - b.closeTime) / 60000.0
      const d = s.wOpen ? Math.log(b.close / s.wOpen) : 0
      const live = tau > 0 && sigMin !== null && sigMin > 0
      const z = live && sigMin ? d / (sigMin * Math.sqrt(tau)) : 0.0
      const pm = live ? normCdf(z) : d >= 0 ? 1.0 : 0.0
      const bk = bucketOf(z)
      const corr = live ? s.zRes[bk] / (s.zN[bk] + kPrior) : 0.0
      const pc = live ? Math.max(0.001, Math.min(0.999, pm + corr)) : pm
      if (s.full && tau > 0 && sigMin && sigMin > 0) {
        s.pendB.push(bk); s.pendM.push(pm); s.pendP.push(pc)
      }
      const pUU = (s.uuUp + 1.0) / (s.uuN + 2.0)
      const pDU = (s.duUp + 1.0) / (s.duN + 2.0)
      res.pNext = pc * pUU + (1 - pc) * pDU
      res.wOpen = s.wOpen
      res.start = ws
      res.end = end
      res.tau = tau
      res.pModel = pm
      res.pUp = pc
      res.sigMin = sigMin
      res.series.push({ t: b.openTime, p: pc, open: b.open, start: ws, end })
    })
  }
  return results
}

function strikeLadder(w: WinResult, close: number, kN = 2, fixedStep = 0) {
  if (!w.active || w.sigMin === null || w.tau === null || w.tau <= 0) return []
  const expMove = close * w.sigMin * Math.sqrt(Math.max(w.tau, 1))
  let step = fixedStep
  if (!step) {
    const m = Math.pow(10, Math.floor(Math.log10(Math.max(expMove, 1))))
    const n = expMove / m
    step = (n < 1.5 ? 1.0 : n < 2.25 ? 2.0 : n < 3.5 ? 2.5 : n < 7.5 ? 5.0 : 10.0) * m
  }
  const center = Math.round(close / step) * step
  const out: { K: number; p: number }[] = []
  for (let i = -kN; i <= kN; i++) {
    const K = center + i * step
    const z = Math.log(close / K) / (w.sigMin * Math.sqrt(Math.max(w.tau, 1)))
    out.push({ K, p: normCdf(z) })
  }
  return out
}

function edgeCalc(p: number, priceC: number) {
  const cY = (priceC + FEE_C) / 100
  const cN = (100 - priceC + FEE_C) / 100
  const eY = p - cY
  const eN = 1 - p - cN
  const yes = eY >= eN
  const e = yes ? eY : eN
  const c = yes ? cY : cN
  const f = e > 0 && c < 1 ? (KELLY_FRAC * e) / (1 - c) : 0
  return { yes, e, f }
}

const fmtLeft = (m: number | null) =>
  m === null || !Number.isFinite(m) ? '—' : m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m - 60 * Math.floor(m / 60))}m` : `${m.toFixed(1)}m`
const pct = (p: number | null) => (p === null || !Number.isFinite(p) ? '—' : (p * 100).toFixed(1) + '%')

const CHART_SEC: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 }
const DEFAULT_WINDOWS: WinCfg[] = [
  { name: 'Poly 5m', on: true, lenMin: 5 },
  { name: 'Kalshi 15m', on: true, lenMin: 15 },
  { name: 'Hourly', on: true, lenMin: 60 },
  { name: 'Daily', on: true, lenMin: 1440 },
]
const LADDER_WIN = 'Kalshi 15m'
const MODEL_INTERVAL = '1m'

export function DataPage() {
  const velaRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<InstanceType<typeof VelaWorkspace> | null>(null)
  const [bars, setBars] = useState<Kline[]>([])
  const [probOn, setProbOn] = useState(true)
  const [mkt, setMkt] = useState<Record<string, string>>({})
  const [pineOpen, setPineOpen] = useState(false)
  const [pineSrc, setPineSrc] = useState(
    `//@version=6
indicator("My study", overlay=true)
plot(ta.ema(close, 20), "EMA 20", color=color.orange)`
  )
  const [pineMsg, setPineMsg] = useState('')

  // Vela workspace owns the chart lifecycle
  useEffect(() => {
    if (!velaRef.current || wsRef.current) return
    registerAlgoBotsIndicators()
    const ws = new VelaWorkspace('#vela-chart', {
      layout: false,
      symbol: 'BTC',
      timeframe: '1',
      live: true,
      theme: 'light',
      persist: true,
      providers: { algobots: () => algobotsProvider },
      engines: { pine: () => new PineWorkerEngine() },
    })
    wsRef.current = ws
    ;(window as unknown as { __vela?: unknown }).__vela = ws
    // auto-mount the PatB probability study (persist:true usually restores it;
    // add only when no instance is showing to avoid duplicates)
    window.setTimeout(() => {
      try {
        const mounted = (document.body.innerText || '').includes('Prob PM (Prediction Markets)')
        if (!mounted) {
          ws.chart?.addNativeIndicator?.('algobots.probpm')
        }
      } catch {
        /* menu still lists it */
      }
    }, 2500)
    return () => {
      try {
        ws.destroy?.()
      } catch {
        /* best-effort */
      }
      wsRef.current = null
    }
  }, [])

  // model bars: same adapter lane, 1m, independent of the chart timeframe
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const r = await fetch(`/api/klines?symbol=BTC&interval=${MODEL_INTERVAL}&limit=60000`)
        const data: Kline[] = await r.json()
        if (alive && Array.isArray(data) && data.length > 0) setBars(data)
      } catch {
        /* panels show their empty state */
      }
    }
    load()
    const timer = window.setInterval(load, 60000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  const windows = useMemo(
    () => (bars.length > 2 ? runModel(bars, CHART_SEC[MODEL_INTERVAL], 60, 30, DEFAULT_WINDOWS) : []),
    [bars],
  )
  const last = bars[bars.length - 1]
  const ladderWin = windows.find((x) => x.name === LADDER_WIN)
  const ladder = useMemo(
    () => (ladderWin && last ? strikeLadder(ladderWin, last.close) : []),
    [ladderWin, last],
  )
  const calWin = windows.find((w) => w.name === 'Kalshi 15m')

  return (
    <div className="relative h-[calc(100vh-64px)] w-full bg-[#F1ECE2]">
      {/* Pine editor drawer — write/edit code that runs on this chart */}
      {pineOpen && (
        <div className="absolute top-14 left-2 z-30 w-[420px] bg-white/95 border border-[#D5CCBA] rounded-lg shadow p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold text-[#1A1813]">Pine editor — runs on this chart</span>
            <button onClick={() => setPineOpen(false)} className="text-xs text-[#6B655A] hover:text-[#1A1813]">
              ×
            </button>
          </div>
          <textarea
            value={pineSrc}
            onChange={(e) => setPineSrc(e.target.value)}
            spellCheck={false}
            rows={10}
            className="w-full px-2 py-1.5 rounded border border-[#D5CCBA] bg-white font-mono text-[11px] text-[#1A1813]"
          />
          <div className="flex items-center gap-2 mt-2">
            <button
              onClick={async () => {
                setPineMsg('running…')
                try {
                  const chart = wsRef.current?.chart
                  if (!chart) {
                    setPineMsg('chart not ready')
                    return
                  }
                  const result = await chart.runScript(pineSrc)
                  if (result && result.ok) {
                    chart.addIndicator(pineSrc)
                    setPineMsg('✓ added to chart')
                  } else {
                    setPineMsg(String(result?.error || 'script failed').slice(0, 200))
                  }
                } catch (e) {
                  setPineMsg(String(e).slice(0, 200))
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-[#1A1813] text-[#F1ECE2] text-xs font-semibold hover:bg-[#3A3428]"
            >
              Run on chart
            </button>
            <span className="text-[10px] text-[#6B655A] truncate">{pineMsg}</span>
          </div>
        </div>
      )}

      {/* Vela chart — full area */}
      <div id="vela-chart" ref={velaRef} className="absolute inset-0" />

      <button
        onClick={() => setPineOpen((v) => !v)}
        className={`absolute top-2 left-[110px] z-20 px-2.5 py-1.5 rounded-lg text-xs font-semibold shadow ${
          pineOpen ? 'bg-[#1A1813] text-[#F1ECE2]' : 'bg-white/90 text-[#6B655A] border border-[#D5CCBA]'
        }`}
        title="Write or paste Pine Script — it runs on this chart"
      >
        {'}< / > Pine'}
      </button>

      {/* Prob PM toggle */}
      <button
        onClick={() => setProbOn((v) => !v)}
        className={`absolute top-14 left-2 z-20 px-2.5 py-1.5 rounded-lg text-xs font-semibold shadow ${
          probOn ? 'bg-[#7E57C2] text-white' : 'bg-white/90 text-[#6B655A] border border-[#D5CCBA]'
        }`}
      >
        Prob PM
      </button>

      {/* probability panel (Pine showTbl) */}
      {probOn && windows.length > 0 && (
        <div className="absolute top-14 right-2 z-20 bg-white/95 border border-[#D5CCBA] rounded-lg shadow text-[10px] leading-tight">
          <table className="border-collapse">
            <thead>
              <tr className="text-[#6B655A]">
                <th className="px-1.5 py-0.5 text-left font-semibold">BTC 1m</th>
                <th className="px-1.5 py-0.5">Left</th>
                <th className="px-1.5 py-0.5">vs open</th>
                <th className="px-1.5 py-0.5">1σ</th>
                <th className="px-1.5 py-0.5">P(Up)</th>
                <th className="px-1.5 py-0.5">Model</th>
                <th className="px-1.5 py-0.5">Next</th>
                <th className="px-1.5 py-0.5">Brier</th>
                <th className="px-1.5 py-0.5">UP¢</th>
                <th className="px-1.5 py-0.5">Trade</th>
              </tr>
            </thead>
            <tbody>
              {windows.map((w) => {
                const dPx = w.wOpen !== null && last ? last.close - w.wOpen : null
                const sd = last && w.sigMin !== null && w.tau !== null ? last.close * w.sigMin * Math.sqrt(Math.max(w.tau, 0)) : null
                const bs = w.bsN > 0 ? w.bsCal / w.bsN : null
                const px = parseFloat(mkt[w.name] || '')
                let trade = '—'
                if (w.pUp !== null && px > 0) {
                  const { yes, e, f } = edgeCalc(w.pUp, px)
                  trade = e <= 0 ? 'no edge' : `BUY ${yes ? 'UP' : 'DN'} +${(e * 100).toFixed(1)}¢ · ${(f * 100).toFixed(1)}%`
                }
                return (
                  <tr key={w.name} className="border-t border-[#E7E0D2]">
                    <td className="px-1.5 py-0.5 font-semibold whitespace-nowrap">{w.name}</td>
                    <td className="px-1.5 py-0.5 text-center whitespace-nowrap">{w.active ? fmtLeft(w.tau) : 'TF hi'}</td>
                    <td className={`px-1.5 py-0.5 text-center font-mono ${(dPx ?? 0) >= 0 ? 'text-[#26a69a]' : 'text-[#ef5350]'}`}>
                      {dPx === null ? '—' : (dPx >= 0 ? '+' : '') + dPx.toFixed(2)}
                    </td>
                    <td className="px-1.5 py-0.5 text-center font-mono text-[#6B655A]">{sd === null ? '—' : '±' + sd.toFixed(0)}</td>
                    <td className={`px-1.5 py-0.5 text-center font-mono font-bold ${w.pUp >= 0.5 ? 'text-[#26a69a]' : 'text-[#ef5350]'}`}>
                      {w.active ? pct(w.pUp) : '—'}
                    </td>
                    <td className="px-1.5 py-0.5 text-center font-mono text-[#6B655A]">{w.active ? pct(w.pModel) : '—'}</td>
                    <td className={`px-1.5 py-0.5 text-center font-mono ${w.pNext >= 0.5 ? 'text-[#26a69a]' : 'text-[#ef5350]'}`}>
                      {w.active ? pct(w.pNext) : '—'}
                    </td>
                    <td className="px-1.5 py-0.5 text-center font-mono text-[#6B655A]" title={`windows scored: ${w.nWin}`}>
                      {bs === null ? '—' : bs.toFixed(3)}
                    </td>
                    <td className="px-1 py-0.5 text-center">
                      <input
                        type="number"
                        min={0}
                        max={99}
                        value={mkt[w.name] ?? ''}
                        onChange={(e) => setMkt((m) => ({ ...m, [w.name]: e.target.value }))}
                        className="w-11 px-1 border border-[#D5CCBA] rounded bg-white text-center"
                        placeholder="—"
                      />
                    </td>
                    <td className="px-1.5 py-0.5 text-center font-mono whitespace-nowrap">{trade}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {/* strike ladder as a compact readout (on-chart rungs: Vela plugin, later) */}
          {ladder.length > 0 && last && (
            <div className="border-t border-[#E7E0D2] px-1.5 py-1 font-mono">
              {ladder.map(({ K, p }) => (
                <div key={K} className={`whitespace-nowrap ${p >= 0.5 ? 'text-[#26a69a]' : 'text-[#ef5350]'}`}>
                  ≥ {K.toFixed(0)} {pct(p)}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* calibration panel (Pine showRel) */}
      {probOn && calWin && calWin.rel.some((r) => r.n > 0) && (
        <div className="absolute bottom-24 right-2 z-20 bg-white/95 border border-[#D5CCBA] rounded-lg shadow text-[10px] leading-tight">
          <table className="border-collapse">
            <thead>
              <tr className="text-[#6B655A]">
                <th className="px-1.5 py-0.5 text-left font-semibold" colSpan={4}>
                  Calibration: {calWin.name}
                </th>
              </tr>
              <tr className="text-[#6B655A]">
                <th className="px-1.5 py-0.5">Said</th>
                <th className="px-1.5 py-0.5">Avg P</th>
                <th className="px-1.5 py-0.5">Happened</th>
                <th className="px-1.5 py-0.5">n</th>
              </tr>
            </thead>
            <tbody>
              {calWin.rel.map((r, i) => (
                <tr key={i} className="border-t border-[#E7E0D2]">
                  <td className="px-1.5 py-0.5">{i * 10}-{i * 10 + 10}%</td>
                  <td className="px-1.5 py-0.5 font-mono">{r.n > 0 ? pct(r.avgP / r.n) : '—'}</td>
                  <td
                    className={`px-1.5 py-0.5 font-mono ${
                      r.n === 0
                        ? 'text-[#6B655A]'
                        : Math.abs(r.happened / r.n - r.avgP / r.n) <= 0.05
                          ? 'text-[#26a69a]'
                          : Math.abs(r.happened / r.n - r.avgP / r.n) <= 0.1
                            ? 'text-[#FF9800]'
                            : 'text-[#ef5350]'
                    }`}
                  >
                    {r.n > 0 ? pct(r.happened / r.n) : '—'}
                  </td>
                  <td className="px-1.5 py-0.5 text-[#6B655A]">{r.n}</td>
                </tr>
              ))}
              <tr className="border-t border-[#E7E0D2]">
                <td className="px-1.5 py-0.5" colSpan={4}>
                  Brier model {(calWin.bsModel / Math.max(calWin.bsN, 1)).toFixed(4)} · calibrated{' '}
                  {(calWin.bsCal / Math.max(calWin.bsN, 1)).toFixed(4)} · coin flip 0.2500
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
