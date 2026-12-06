import { useEffect, useMemo, useRef, useState } from 'react'
import {
  createChart,
  CandlestickSeries,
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

const PRESETS = ['BTC', 'KXBTC15M', 'VOO', 'QQQ', 'ETH', 'SOL']
const INTERVALS = ['1m', '5m', '15m', '1h', '1d']

type IndicatorKey = 'sma' | 'ema' | 'boll'
const INDICATORS: { key: IndicatorKey; label: string; defPeriod: number }[] = [
  { key: 'sma', label: 'SMA', defPeriod: 20 },
  { key: 'ema', label: 'EMA', defPeriod: 50 },
  { key: 'boll', label: 'BOLL', defPeriod: 20 },
]

function sma(vals: number[], p: number): (number | null)[] {
  const out: (number | null)[] = []
  let sum = 0
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i]
    if (i >= p) sum -= vals[i - p]
    out.push(i >= p - 1 ? sum / p : null)
  }
  return out
}

function ema(vals: number[], p: number): (number | null)[] {
  const out: (number | null)[] = []
  const k = 2 / (p + 1)
  let prev: number | null = null
  for (let i = 0; i < vals.length; i++) {
    if (i < p - 1) {
      out.push(null)
      continue
    }
    if (prev === null) {
      let s = 0
      for (let j = i - p + 1; j <= i; j++) s += vals[j]
      prev = s / p
    } else {
      prev = vals[i] * k + prev * (1 - k)
    }
    out.push(prev)
  }
  return out
}

function boll(vals: number[], p: number, mult = 2) {
  const mid = sma(vals, p)
  const upper: (number | null)[] = []
  const lower: (number | null)[] = []
  for (let i = 0; i < vals.length; i++) {
    const m = mid[i]
    if (m === null) {
      upper.push(null)
      lower.push(null)
      continue
    }
    let s = 0
    for (let j = i - p + 1; j <= i; j++) s += (vals[j] - m) ** 2
    const sd = Math.sqrt(s / p)
    upper.push(m + mult * sd)
    lower.push(m - mult * sd)
  }
  return { mid, upper, lower }
}

// AlgoBots: Charts tab — TradingView lightweight-charts over Nautilus data.
// Engine/warehouse symbols (KXBTC15M, VOO, QQQ) + live Binance public data
// for any crypto ticker; SMA/EMA/Bollinger overlays computed client-side.
export function DataPage() {
  const [ticker, setTicker] = useState('BTC')
  const [input, setInput] = useState('BTC')
  const [interval, setIntervalKey] = useState('1m')
  const [status, setStatus] = useState<'loading' | 'live' | 'error'>('loading')
  const [bars, setBars] = useState<Kline[]>([])
  const [active, setActive] = useState<Record<IndicatorKey, boolean>>({ sma: false, ema: false, boll: false })
  const [periods, setPeriods] = useState<Record<IndicatorKey, number>>({ sma: 20, ema: 50, boll: 20 })

  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const overlayRefs = useRef<Record<string, ISeriesApi<'Line'>>>({})

  // chart lifecycle (created once)
  useEffect(() => {
    if (!containerRef.current) return
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: { background: { color: '#F1ECE2' }, textColor: '#1A1813' },
      grid: {
        vertLines: { color: '#E7E0D2' },
        horzLines: { color: '#E7E0D2' },
      },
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
    chartRef.current = chart
    candleRef.current = series
    return () => {
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      overlayRefs.current = {}
    }
  }, [])

  // data loading (ticker/interval changes + 30s poll)
  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const r = await fetch(`/api/klines?symbol=${encodeURIComponent(ticker)}&interval=${interval}&limit=1500`)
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
    const timer = window.setInterval(load, 30000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [ticker, interval])

  const candles = useMemo<CandlestickData<Time>[]>(
    () => bars.map((k) => ({ time: (k.openTime / 1000) as Time, open: k.open, high: k.high, low: k.low, close: k.close })),
    [bars],
  )

  // candles + indicator overlays onto the chart
  useEffect(() => {
    const series = candleRef.current
    if (!series || bars.length === 0) return
    try {
    series.setData(candles)
    const chart = chartRef.current!

    // wipe old overlays
    for (const [key, s] of Object.entries(overlayRefs.current)) {
      try {
        chart.removeSeries(s)
      } catch {
        /* already gone */
      }
      delete overlayRefs.current[key]
    }
    const closes = bars.map((k) => k.close)
    const times = candles.map((c) => c.time)
    const line = (vals: (number | null)[], color: string, width: 1 | 2 = 1, key: string) => {
      const data: LineData<Time>[] = []
      let lastT = 0
      for (let i = 0; i < vals.length; i++) {
        const t = times[i] as number
        const v = vals[i]
        if (v === null || v === undefined || !Number.isFinite(v)) continue
        if (t <= lastT) continue // lightweight-charts needs strictly ascending unique times
        lastT = t
        data.push({ time: times[i], value: v })
      }
      if (!data.length) return
      const ls = chart.addSeries(LineSeries, { color, lineWidth: width, priceLineVisible: false, lastValueVisible: false })
      ls.setData(data)
      overlayRefs.current[key] = ls
    }
    if (active.sma) line(sma(closes, periods.sma), '#2962FF', 2, 'sma')
    if (active.ema) line(ema(closes, periods.ema), '#FF9800', 2, 'ema')
    if (active.boll) {
      const { mid, upper, lower } = boll(closes, periods.boll)
      line(mid, '#7E57C2', 1, 'boll-mid')
      line(upper, '#7E57C2', 1, 'boll-up')
      line(lower, '#7E57C2', 1, 'boll-lo')
    }
    chart.timeScale().fitContent()
    } catch { /* bad payload — keep the chart alive */ }
  }, [candles, bars, active, periods])

  const last = bars[bars.length - 1]
  const prev = bars[bars.length - 2]
  const change = last && prev ? ((last.close - prev.close) / prev.close) * 100 : 0

  const submit = () => {
    const v = input.trim().toUpperCase()
    if (v) setTicker(v)
  }

  return (
    <div className="h-[calc(100vh-64px)] w-full flex flex-col">
      {/* toolbar */}
      <div className="flex items-center flex-wrap gap-2 px-4 py-2 border-b border-[#E7E0D2] text-sm text-[#1A1813]">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          onBlur={submit}
          spellCheck={false}
          placeholder="Ticker (BTC, ETH, SOL, VOO, QQQ, KXBTC15M…)"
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
        <div className="flex gap-1 ml-2 items-center">
          {INDICATORS.map((ind) => (
            <div key={ind.key} className={`flex items-center gap-1 px-2 py-1 rounded ${active[ind.key] ? 'bg-[#E7E0D2]' : ''}`}>
              <button
                onClick={() => setActive((a) => ({ ...a, [ind.key]: !a[ind.key] }))}
                className="font-semibold"
                style={{ color: active[ind.key] ? (ind.key === 'sma' ? '#2962FF' : ind.key === 'ema' ? '#FF9800' : '#7E57C2') : '#6B655A' }}
              >
                {ind.label}
              </button>
              <input
                type="number"
                min={2}
                max={200}
                value={periods[ind.key]}
                onChange={(e) => {
                  const v = Math.max(2, Math.min(200, Number(e.target.value) || ind.defPeriod))
                  setPeriods((p) => ({ ...p, [ind.key]: v }))
                }}
                className="w-12 px-1 border border-[#D5CCBA] rounded bg-white"
              />
            </div>
          ))}
        </div>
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
      {/* chart */}
      <div ref={containerRef} className="flex-1 w-full" />
    </div>
  )
}
