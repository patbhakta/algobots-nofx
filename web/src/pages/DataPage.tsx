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

// ---- Backtest panel: reads strategy state from any strategy() Pine script ----
function registerBacktestPanel() {
  registerSidePanel({
    id: 'algobots.backtest',
    title: 'Backtest',
    icon: 'chart',
    width: 380,
    resizable: true,
    minWidth: 300,
    maxWidth: 640,
    placement: 'chart',
    mount(ctx, body) {
      body.style.cssText = 'padding:0;'
      const root = document.createElement('div')
      root.style.cssText = 'height:100%;overflow:auto;font-size:11px;color:#1A1813;'
      body.appendChild(root)

      const render = async () => {
        let html = ''
        try {
          const chart = ctx.chart
          const handles = chart.indicators()
          const strategies = []
          for (const h of handles) {
            const info = h as { nativeType?: string; title: string; context?: (s?: string[]) => Promise<Record<string, unknown> | null> }
            if (info.nativeType) continue
            const snap = await info.context?.(['strategy', 'trades'])
            if (snap && snap.strategy) strategies.push({ h, snap })
          }
          const posText = (st: { position: number; openPnl: number; avgPrice?: number }) => {
            if (!st.position) return 'flat'
            const side = st.position > 0 ? 'LONG' : 'SHORT'
            const px = st.avgPrice === undefined ? '—' : '$' + st.avgPrice.toFixed(2)
            return side + ' ' + Math.abs(st.position) + ' @ ' + px + ' (open P&L ' + fmtUsd(st.openPnl) + ')'
          }
          if (strategies.length === 0) {
            html = `<div style="padding:14px;color:#6B655A;line-height:1.5">
              <b style="color:#1A1813">No strategy on this chart yet.</b><br><br>
              Paste a <code style="background:#EAE3D4;padding:1px 4px;border-radius:3px">strategy()</code>
              script into the Pine editor and run it — its backtest shows up here:
              equity, net profit, drawdown and every trade.
            </div>`
          } else {
            for (const { snap } of strategies) {
              const st = snap.strategy as {
                position: number; equity: number; openPnl: number; netProfit?: number;
                netProfitPct?: number; buyHoldPct?: number; maxDrawdown?: number; maxRunup?: number
              }
              const trades = (snap.trades as Array<{
                side: string; qty: number; open: boolean; pnl?: number;
                entry: { id: string; time: number; price: number };
                exit?: { id: string; time: number; price: number }
              }>) || []
              const closed = trades.filter((t) => !t.open)
              const wins = closed.filter((t) => (t.pnl ?? 0) > 0).length
              const winRate = closed.length ? (100 * wins / closed.length).toFixed(1) : '—'
              const fmt = (v: number | undefined, suf = '') =>
                v === undefined ? '—' : v >= 0 ? '+' + v.toFixed(2) + suf : v.toFixed(2) + suf
              const fmtUsd = (v: number | undefined) => (v === undefined ? '—' : '$' + v.toFixed(2))
              const row = (cells: string[]) => `<tr>${cells.map((c, i) => `<td style="padding:3px 8px;border-top:1px solid #E7E0D2;${i ? 'text-align:right' : ''}">${c}</td>`).join('')}</tr>`
              const tradeRows = trades.slice(-40).reverse().map((t) =>
                row([
                  t.side === 'long' ? 'LONG' : 'SHORT',
                  String(t.qty),
                  '$' + t.entry.price.toFixed(2),
                  t.exit ? '$' + t.exit.price.toFixed(2) : '<span style="color:#FF9800">open</span>',
                  t.open ? '<span style="color:#FF9800">—</span>' : `<span style="color:${(t.pnl ?? 0) >= 0 ? '#26a69a' : '#ef5350'}">${fmtUsd(t.pnl)}</span>`,
                ])
              ).join('')
              html += `
              <div style="padding:12px 14px;border-bottom:1px solid #E7E0D2">
                <div style="font-weight:700;margin-bottom:8px">Strategy backtest</div>
                <table style="border-collapse:collapse;width:100%">
                  ${row(['Net profit', `<b style="color:${(st.netProfit ?? 0) >= 0 ? '#26a69a' : '#ef5350'}">${fmtUsd(st.netProfit)} (${fmt(st.netProfitPct, '%')})</b>`])}
                  ${row(['Buy &amp; hold', fmt(st.buyHoldPct, '%')])}
                  ${row(['Equity', fmtUsd(st.equity)])}
                  ${row(['Max drawdown', fmtUsd(st.maxDrawdown)])}
                  ${row(['Open position', posText(st)])}
                  ${row(['Trades (closed / total)', `${closed.length} / ${trades.length}`])}
                  ${row(['Win rate', winRate + '%'])}
                </table>
                <div style="font-weight:700;margin:10px 0 2px">Trades (latest first)</div>
                <table style="border-collapse:collapse;width:100%">
                  <tr style="color:#6B655A">${['Side', 'Qty', 'Entry', 'Exit', 'P&L'].map((c, i) => `<th style="padding:3px 8px;text-align:${i ? 'right' : 'left'};font-weight:600">${c}</th>`).join('')}</tr>
                  ${tradeRows || row(['<span style="color:#6B655A">no trades yet</span>', '', '', '', ''])}
                </table>
              </div>`
            }
          }
        } catch (e) {
          html = `<div style="padding:14px;color:#ef5350">${String(e).slice(0, 160)}</div>`
        }
        root.innerHTML = html
      }
      render()
      const timer = window.setInterval(render, 2000)
      return {
        destroy() {
          window.clearInterval(timer)
        },
      }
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
      registerBacktestPanel()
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
