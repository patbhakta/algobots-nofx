import { useEffect, useRef } from 'react'
import { VelaWorkspace } from '@luxalgo/vela/workspace'
import { registerSidePanel } from '@luxalgo/vela'
import { PineWorkerEngine } from '@luxalgo/vela-pinets'
import type { DataProvider, OHLCV, SymbolDescriptor } from '@luxalgo/vela'

// AlgoBots Charts tab — Vela™ by LuxAlgo renders the chart; bars come from
// OUR adapter (binance.vision lane + Nautilus warehouse). Pine Script runs
// live through the vela-pinets engine from a docked editor panel.

interface Kline {
  openTime: number
  open: number
  high: number
  low: number
  close: number
  volume: number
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

// ---- Pine editor: a docked Vela side panel (toolbar button, like the rest) ----
const PINE_STARTER = `//@version=6
indicator("My study", overlay=true)
plot(ta.ema(close, 20), "EMA 20", color=color.orange)`

function registerPineEditorPanel() {
  registerSidePanel({
    id: 'algobots.pine',
    title: 'Pine editor',
    icon: 'code',
    width: 440,
    resizable: true,
    minWidth: 320,
    maxWidth: 720,
    maximizable: true,
    placement: 'chart',
    mount(_ctx, body) {
      body.style.fontFamily = 'inherit'
      const wrap = document.createElement('div')
      wrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;padding:10px;height:100%;box-sizing:border-box;'

      const label = document.createElement('div')
      label.textContent = 'Write or paste Pine Script — it runs live on this chart.'
      label.style.cssText = 'font-size:11px;color:#6B655A;'
      wrap.appendChild(label)

      const ta = document.createElement('textarea')
      ta.value = PINE_STARTER
      ta.spellcheck = false
      ta.style.cssText =
        'flex:1;resize:none;border:1px solid #D5CCBA;border-radius:6px;padding:8px;font-family:ui-monospace,monospace;font-size:11px;color:#1A1813;background:#fff;min-height:260px;outline:none;'
      wrap.appendChild(ta)

      const row = document.createElement('div')
      row.style.cssText = 'display:flex;align-items:center;gap:8px;'
      const run = document.createElement('button')
      run.textContent = 'Run on chart'
      run.style.cssText =
        'padding:6px 14px;border-radius:8px;border:none;background:#1A1813;color:#F1ECE2;font-weight:600;font-size:12px;cursor:pointer;'
      const status = document.createElement('span')
      status.style.cssText = 'font-size:11px;color:#6B655A;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
      row.appendChild(run)
      row.appendChild(status)
      wrap.appendChild(row)

      run.onclick = async () => {
        status.textContent = 'running…'
        status.style.color = '#6B655A'
        try {
          const chart = _ctx.chart
          const result = await chart.runScript(ta.value)
          if (result && result.ok) {
            chart.addIndicator(ta.value)
            status.textContent = '✓ added to chart'
            status.style.color = '#26a69a'
          } else {
            status.textContent = String((result as { error?: unknown })?.error || 'script failed').slice(0, 180)
            status.style.color = '#ef5350'
          }
        } catch (e) {
          status.textContent = String(e).slice(0, 180)
          status.style.color = '#ef5350'
        }
      }

      body.appendChild(wrap)
    },
  })
}

export function DataPage() {
  const velaRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<InstanceType<typeof VelaWorkspace> | null>(null)

  useEffect(() => {
    if (!velaRef.current || wsRef.current) return
    try {
      registerPineEditorPanel()
    } catch {
      /* panel registration is best-effort */
    }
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
    // retire the old native Prob PM pane for anyone with it persisted
    window.setTimeout(() => {
      try {
        const chart = ws.chart
        if (chart?.indicators) {
          for (const h of chart.indicators()) {
            if ((h as { nativeType?: string }).nativeType === 'algobots.probpm') {
              ;(h as { remove?: () => void }).remove?.()
            }
          }
        }
      } catch {
        /* nothing persisted */
      }
    }, 1500)
    return () => {
      try {
        ws.destroy?.()
      } catch {
        /* best-effort */
      }
      wsRef.current = null
    }
  }, [])

  return (
    <div className="relative h-[calc(100vh-64px)] w-full bg-[#F1ECE2]">
      <div id="vela-chart" ref={velaRef} className="absolute inset-0" />
    </div>
  )
}
