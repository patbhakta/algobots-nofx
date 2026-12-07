import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  CandlestickData,
  LineData,
  Time,
} from 'lightweight-charts'

interface Kline {
  openTime: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  closeTime: number
}

// ==== Probability — Prediction Markets (Pine v6 port) =====================
// P(Up) for binary contracts that settle on one price at a fixed time
// (Kalshi 15m up/down, Polymarket 5m up/down, hourly, daily).
//   * Volatility: EWMA of 1-bar log returns, scaled to per-minute sigma.
//   * Base: z = ln(price/ref) / (sigma*sqrt(minutes left)), P = Phi(z).
//   * Calibration: per z-bucket outcome minus model, fed back shrunk.
//   * Scoring: Brier for model and calibrated output.

const NB = 25 // z-buckets of 0.25 from -3 to +3

function normCdf(x: number): number {
  const t = 1.0 / (1.0 + 0.2316419 * Math.abs(x))
  const d = 0.3989422804 * Math.exp((-x * x) / 2)
  const p =
    d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return x >= 0 ? 1 - p : p
}

const bucketOf = (z: number) => Math.max(0, Math.min(NB - 1, Math.floor((z + 3.0) / 0.25)))

interface WinCfg {
  name: string
  on: boolean
  lenMin: number
}

interface WinResult {
  name: string
  on: boolean
  lenMin: number
  active: boolean
  wOpen: number | null
  start: number | null
  end: number | null
  tau: number | null
  pUp: number | null
  pModel: number | null
  pNext: number | null
  bsModel: number
  bsCal: number
  bsN: number
  nWin: number
  nUp: number
  series: { t: number; p: number; open: number; start: number; end: number }[]
}

function runModel(bars: Kline[], chartSec: number, volHL: number, kPrior: number, cfgs: WinCfg[]): WinResult[] {
  const barMin = chartSec / 60.0
  const lam = Math.pow(0.5, 1.0 / volHL)
  const results: WinResult[] = cfgs.map((c) => ({
    name: c.name,
    on: c.on,
    lenMin: c.lenMin,
    active: c.on && c.lenMin * 60 >= chartSec,
    wOpen: null,
    start: null,
    end: null,
    tau: null,
    pUp: null,
    pModel: null,
    pNext: null,
    bsModel: 0,
    bsCal: 0,
    bsN: 0,
    nWin: 0,
    nUp: 0,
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
    uuN: 0,
    uuUp: 0,
    duN: 0,
    duUp: 0,
  }))

  let ev: number | null = null
  const winStart = (lenMin: number, tms: number) => Math.floor(tms / (lenMin * 60000)) * lenMin * 60000
  const endTime = (lenMin: number, start: number) => start + lenMin * 60000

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
      const ws = winStart(cfg.lenMin, b.openTime)
      if (s.start === null || ws !== s.start) {
        if (s.full && s.wOpen !== null && prevClose !== null) {
          const up = prevClose >= s.wOpen
          const o = up ? 1.0 : 0.0
          for (let j = 0; j < s.pendB.length; j++) {
            const bb = s.pendB[j]
            const pm = s.pendM[j]
            const pc = s.pendP[j]
            s.zN[bb] += 1
            s.zRes[bb] += o - pm
            res.bsModel += (pm - o) * (pm - o)
            res.bsCal += (pc - o) * (pc - o)
            res.bsN += 1
          }
          if (s.lastCol === 1) {
            s.uuN++
            if (up) s.uuUp++
          } else if (s.lastCol === -1) {
            s.duN++
            if (up) s.duUp++
          }
          s.lastCol = up ? 1 : -1
          res.nWin++
          if (up) res.nUp++
        }
        s.full = s.start !== null // first partial window never scored
        s.start = ws
        s.wOpen = b.open
        s.pendB = []
        s.pendM = []
        s.pendP = []
      }
      const end = endTime(cfg.lenMin, ws)
      const tau = (end - b.closeTime) / 60000.0
      const d = s.wOpen ? Math.log(b.close / s.wOpen) : 0
      const live = tau > 0 && sigMin !== null && sigMin > 0
      const z = live && sigMin ? d / (sigMin * Math.sqrt(tau)) : 0.0
      const pm = live ? normCdf(z) : d >= 0 ? 1.0 : 0.0
      const bk = bucketOf(z)
      const corr = live ? s.zRes[bk] / (s.zN[bk] + kPrior) : 0.0
      const pc = live ? Math.max(0.001, Math.min(0.999, pm + corr)) : pm
      if (s.full && tau > 0 && sigMin && sigMin > 0) {
        s.pendB.push(bk)
        s.pendM.push(pm)
        s.pendP.push(pc)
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
      res.series.push({ t: b.openTime, p: pc, open: b.open, start: ws, end })
    })
  }
  return results
}

const fmtLeft = (m: number | null) =>
  m === null || !Number.isFinite(m)
    ? '—'
    : m >= 60
      ? `${Math.floor(m / 60)}h ${Math.round(m - 60 * Math.floor(m / 60))}m`
      : `${m.toFixed(1)}m`
const pct = (p: number | null) => (p === null || !Number.isFinite(p) ? '—' : (p * 100).toFixed(1) + '%')

const PRESETS = ['BTC', 'KXBTC15M', 'VOO', 'QQQ', 'ETH', 'SOL']
const INTERVALS = ['1m', '5m', '15m', '1h', '1d']
const CHART_SEC: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 }
const DEFAULT_WINDOWS: WinCfg[] = [
  { name: 'Poly 5m', on: true, lenMin: 5 },
  { name: 'Kalshi 15m', on: true, lenMin: 15 },
  { name: 'Hourly', on: true, lenMin: 60 },
]

// AlgoBots: Charts tab — TradingView lightweight-charts over Nautilus data,
// with the Prediction Markets P(Up) model (Pine "Prob PM" port) on BTC/Kalshi.
export function DataPage() {
  const [ticker, setTicker] = useState('BTC')
  const [input, setInput] = useState('BTC')
  const [interval, setIntervalKey] = useState('1m')
  const [status, setStatus] = useState<'loading' | 'live' | 'error'>('loading')
  const [bars, setBars] = useState<Kline[]>([])
  const [probOn, setProbOn] = useState(true)

  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const overlayRefs = useRef<Record<string, ISeriesApi<'Line'>>>({})

  useEffect(() => {
    if (!containerRef.current) return
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: { background: { color: '#F1ECE2' }, textColor: '#1A1813' },
      grid: { vertLines: { color: '#E7E0D2' }, horzLines: { color: '#E7E0D2' } },
      timeScale: { timeVisible: true, secondsVisible: false },
      crosshair: { mode: 0 },
    })
    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#26a69a',
      downColor: '#ef5350',
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      borderVisible: false,
    })
    // volume in its own bottom pane, like TradingView
    const vol = chart.addSeries(
      HistogramSeries,
      { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false },
      1,
    )
    try {
      chart.panes()[1]?.setHeight(90)
    } catch {
      /* pane sizing best-effort */
    }
    volRef.current = vol
    chartRef.current = chart
    candleRef.current = series
    return () => {
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      volRef.current = null
      overlayRefs.current = {}
    }
  }, [])

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const r = await fetch(`/api/klines?symbol=${encodeURIComponent(ticker)}&interval=${interval}&limit=60000`)
        const data: Kline[] = await r.json()
        if (!alive) return
        if (!Array.isArray(data) || data.length === 0) {
          setStatus('error')
          return
        }
        setBars(data)
        setStatus('live')
      } catch {
        if (alive) setStatus('error')
      }
    }
    setStatus('loading')
    setBars([])
    load()
    const timer = window.setInterval(load, 60000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [ticker, interval])

  // the model consumes the FULL history (calibration needs samples); the chart
  // renders only the recent tail so lightweight-charts stays fast
  const candles = useMemo<CandlestickData<Time>[]>(
    () =>
      bars.slice(-1200).map((k) => ({ time: (k.openTime / 1000) as Time, open: k.open, high: k.high, low: k.low, close: k.close })),
    [bars],
  )

  const windows = useMemo(
    () => (probOn && bars.length > 2 ? runModel(bars, CHART_SEC[interval] ?? 60, 60, 30, DEFAULT_WINDOWS) : []),
    [bars, interval, probOn],
  )

  // candles + window-open lines (Pine drawOpen: dashed open line per window)
  useEffect(() => {
    const series = candleRef.current
    const chart = chartRef.current
    if (!series || !chart || bars.length === 0) return
    try {
      series.setData(candles)
      if (volRef.current) {
        volRef.current.setData(
          bars.slice(-1200).map((k) => ({
            time: (k.openTime / 1000) as Time,
            value: k.volume,
            color: k.close >= k.open ? 'rgba(38,166,154,0.45)' : 'rgba(239,83,80,0.45)',
          })),
        )
      }
      for (const [, s] of Object.entries(overlayRefs.current)) {
        try {
          chart.removeSeries(s)
        } catch {
          /* gone */
        }
      }
      overlayRefs.current = {}
      if (probOn) {
        for (const w of windows) {
          if (!w.active || w.start === null || w.wOpen === null || w.end === null) continue
          // one segment per window, last ~40 windows per lane
          const keepBars = 40 * Math.max(1, w.lenMin / (CHART_SEC[interval] / 60))
          const segs = new Map<number, { start: number; end: number; open: number; p: number }>()
          for (const pt of w.series.slice(-keepBars)) {
            const e = segs.get(pt.start)
            if (e) e.p = pt.p
            else segs.set(pt.start, { start: pt.start, end: pt.end, open: pt.open, p: pt.p })
          }
          for (const [, seg] of segs) {
            const t0 = (seg.start / 1000) as Time
            const t1 = (Math.min(seg.end, bars[bars.length - 1].closeTime) / 1000) as Time
            if (Number(t1) <= Number(t0)) continue
            const up = seg.p >= 0.5
            const ls = chart.addSeries(LineSeries, {
              color: up ? '#26a69a' : '#ef5350',
              lineWidth: 1,
              lineStyle: 2, // dashed
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
            })
            const data: LineData<Time>[] = [
              { time: t0, value: seg.open },
              { time: t1, value: seg.open },
            ]
            try {
              ls.setData(data)
              overlayRefs.current[`${w.name}-${seg.start}`] = ls
            } catch {
              chart.removeSeries(ls)
            }
          }
        }
      }
      chart.timeScale().fitContent()
    } catch {
      /* keep the chart alive */
    }
  }, [candles, bars, windows, probOn, interval])

  const last = bars[bars.length - 1]
  const prev = bars[bars.length - 2]
  const change = last && prev ? ((last.close - prev.close) / prev.close) * 100 : 0

  const submit = () => {
    const v = input.trim().toUpperCase()
    if (v) setTicker(v)
  }

  return (
    <div className="h-[calc(100vh-64px)] w-full flex flex-col">
      <div className="flex items-center flex-wrap gap-2 px-4 py-2 border-b border-[#E7E0D2] text-sm text-[#1A1813]">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          onBlur={submit}
          spellCheck={false}
          placeholder="Ticker (BTC, ETH, VOO, QQQ, KXBTC15M…)"
          className="w-56 px-2 py-1 border border-[#D5CCBA] rounded font-semibold bg-white outline-none focus:border-[#2962FF]"
        />
        <div className="flex gap-1">
          {PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => {
                setTicker(p)
                setInput(p)
              }}
              className={`px-2 py-1 rounded font-medium ${ticker === p ? 'bg-[#1A1813] text-[#F1ECE2]' : 'hover:bg-[#E7E0D2]'}`}
            >
              {p}
            </button>
          ))}
        </div>
        <div className="flex gap-1 ml-2">
          {INTERVALS.map((iv) => (
            <button
              key={iv}
              onClick={() => setIntervalKey(iv)}
              className={`px-2 py-1 rounded font-medium ${interval === iv ? 'bg-[#2962FF] text-white' : 'hover:bg-[#E7E0D2]'}`}
            >
              {iv}
            </button>
          ))}
        </div>
        <button
          onClick={() => setProbOn((v) => !v)}
          className={`ml-2 px-2 py-1 rounded font-semibold ${probOn ? 'bg-[#7E57C2] text-white' : 'text-[#6B655A] hover:bg-[#E7E0D2]'}`}
          title="Probability — Prediction Markets: P(Up) for Kalshi/Polymarket up-down windows"
        >
          Prob PM
        </button>
        <span className="ml-auto font-mono">
          {status === 'live' && last ? (
            <>
              {last.close.toLocaleString('en-US', { maximumFractionDigits: 2 })}
              <span className={change >= 0 ? 'text-[#26a69a]' : 'text-[#ef5350]'}>
                {' '}
                {change >= 0 ? '+' : ''}
                {change.toFixed(2)}%
              </span>{' '}
              <span className="text-[#6B655A]">· {bars.length} bars</span>
            </>
          ) : null}
        </span>
        <span className={status === 'live' ? 'text-[#26a69a]' : status === 'error' ? 'text-[#ef5350]' : 'text-[#6B655A]'}>
          {status === 'live' ? '● live' : status === 'error' ? 'no data for this ticker/interval' : 'loading…'}
        </span>
      </div>
      <div className="relative flex-1 w-full">
        {probOn && windows.length > 0 && (
          <div className="absolute top-1 right-1 z-10 bg-white/95 border border-[#D5CCBA] rounded shadow text-[10px] leading-tight pointer-events-none">
            <table className="border-collapse table-fixed">
              <thead>
                <tr className="text-[#6B655A]">
                  <th className="px-1.5 py-0.5 text-left font-semibold">{ticker} window</th>
                  <th className="px-1.5 py-0.5 whitespace-nowrap">Left</th>
                  <th className="px-1.5 py-0.5 whitespace-nowrap">vs open</th>
                  <th className="px-1.5 py-0.5 whitespace-nowrap">P(Up)</th>
                  <th className="px-1.5 py-0.5 whitespace-nowrap">Model</th>
                  <th className="px-1.5 py-0.5 whitespace-nowrap">Next</th>
                  <th className="px-1.5 py-0.5 whitespace-nowrap">Brier (n)</th>
                </tr>
              </thead>
              <tbody>
                {windows.map((w) => {
                  const dPx = w.wOpen !== null && last ? last.close - w.wOpen : null
                  const bs = w.bsN > 0 ? w.bsCal / w.bsN : null
                  return (
                    <tr key={w.name} className="border-t border-[#E7E0D2]">
                      <td className="px-1.5 py-0.5 font-semibold whitespace-nowrap">{w.name}</td>
                      <td className="px-1.5 py-0.5 text-center">{w.active ? fmtLeft(w.tau) : 'TF too high'}</td>
                      <td className={`px-2 py-1 text-center font-mono ${(dPx ?? 0) >= 0 ? 'text-[#26a69a]' : 'text-[#ef5350]'}`}>
                        {dPx === null ? '—' : (dPx >= 0 ? '+' : '') + dPx.toFixed(2)}
                      </td>
                      <td className={`px-2 py-1 text-center font-mono font-bold ${w.pUp >= 0.5 ? 'text-[#26a69a]' : 'text-[#ef5350]'}`}>
                        {w.active ? pct(w.pUp) : '—'}
                      </td>
                      <td className="px-1.5 py-0.5 text-center font-mono text-[#6B655A]">{w.active ? pct(w.pModel) : '—'}</td>
                      <td className={`px-2 py-1 text-center font-mono ${w.pNext >= 0.5 ? 'text-[#26a69a]' : 'text-[#ef5350]'}`}>
                        {w.active ? pct(w.pNext) : '—'}
                      </td>
                      <td
                        className="px-1.5 py-0.5 text-center font-mono text-[#6B655A]"
                        title="Brier of calibrated P(Up), windows scored (coin flip = 0.250)"
                      >
                        {bs === null ? '—' : `${bs.toFixed(3)} (${w.nWin})`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <div ref={containerRef} className="absolute inset-0" />
      </div>
    </div>
  )
}
