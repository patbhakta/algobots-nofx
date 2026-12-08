import { useEffect, useRef } from 'react'
import { VelaWorkspace } from '@luxalgo/vela/workspace'
import { registerSidePanel } from '@luxalgo/vela'
import { registerIcon, svg16 } from '@luxalgo/vela/ui'
import { PineWorkerEngine } from '@luxalgo/vela-pinets'
import probpmSrc from '../pine/ProbPM_v6.pine?raw'
import npcSrc from '../pine/NPC_Strategy_v6.pine?raw'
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

function registerAlgoBotsIcons() {
  // </> brackets for the Pine editor
  registerIcon('algobots-pine', svg16('<path d="M5.5 3.5 2 8l3.5 4.5M10.5 3.5 14 8l-3.5 4.5"/>'))
  // rising bars for the backtest panel
  registerIcon('algobots-backtest', svg16('<path d="M2.5 13.5V9.5M6.5 13.5V5.5M10.5 13.5V7.5M14 13.5V3.5"/>'))
}

function registerPineEditorPanel() {
  registerSidePanel({
    id: 'algobots.pine',
    title: 'Pine editor',
    icon: 'algobots-pine',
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

      const presets = document.createElement('div')
      presets.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;'
      const presetLabel = document.createElement('div')
      presetLabel.textContent = "Pat's strategies"
      presetLabel.style.cssText = 'font-size:10px;font-weight:700;color:#8B6F1A;letter-spacing:0.04em;text-transform:uppercase;'
      presetLabel.dataset.patPreset = '1'
      wrap.appendChild(presetLabel)
      const mkPreset = (name: string, src: string, title: string) => {
        const b = document.createElement('button')
        b.textContent = name
        b.title = title
        b.style.cssText =
          'padding:4px 10px;border-radius:6px;border:1px solid #C9A227;background:#F5EBD0;color:#1A1813;font-size:11px;font-weight:600;cursor:pointer;'
        b.dataset.patPreset = '1'
        b.onclick = () => {
          // engine compat: vela-pinets provides no syminfo.mintick (NaN'd the strike ladder)
          ta.value = src.replace(
            'niceStep(math.max(expMove * 0.5, syminfo.mintick))',
            'niceStep(math.max(expMove * 0.5, 1.0))'
          )
          run.click()
        }
        presets.appendChild(b)
      }
      mkPreset('Pat · Prob PM (Kalshi/PM)', probpmSrc, 'Probability - Prediction Markets v6 (BTC 1m)')
      mkPreset('Pat · NPC Strategy (VOO/QQQ)', npcSrc, 'Neural Probability Channel Strategy v6')
      wrap.appendChild(presets)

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
      const save = document.createElement('button')
      save.textContent = 'Save'
      save.title = 'Save this script to your library'
      save.style.cssText =
        'padding:6px 14px;border-radius:8px;border:1px solid #1A1813;background:#F1ECE2;color:#1A1813;font-weight:600;font-size:12px;cursor:pointer;'
      save.onclick = async () => {
        const m = (ta.value || '').match(/(?:indicator|strategy)\s*\(\s*"([^"]+)"/)
        const def = m ? m[1] : ''
        const name = prompt('Save script as (name):', def)
        if (!name) return
        try {
          const res = await fetch('/api/pine-scripts/' + encodeURIComponent(name), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: ta.value }),
          })
          if (!res.ok) throw new Error('save failed')
          status.textContent = '✓ saved "' + name + '"'
          status.style.color = '#26a69a'
          refreshLib()
        } catch {
          status.textContent = 'save failed'
          status.style.color = '#ef5350'
        }
      }
      row.appendChild(run)
      row.appendChild(save)
      row.appendChild(status)
      wrap.appendChild(row)

      // ---- saved-script library (server-backed) ----
      const lib = document.createElement('div')
      lib.style.cssText = 'margin-top:8px;'
      const libHdr = document.createElement('div')
      libHdr.textContent = 'My saved scripts'
      libHdr.style.cssText = 'font-size:10px;font-weight:700;color:#6B655A;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:4px;'
      lib.appendChild(libHdr)
      const libList = document.createElement('div')
      libList.style.cssText = 'display:flex;flex-direction:column;gap:3px;'
      lib.appendChild(libList)
      const refreshLib = async () => {
        libList.textContent = ''
        try {
          const res = await fetch('/api/pine-scripts')
          if (!res.ok) throw new Error('list failed')
          const data = await res.json()
          for (const sc of data.scripts || []) {
            const row = document.createElement('div')
            row.style.cssText = 'display:flex;align-items:center;gap:6px;'
            const load = document.createElement('button')
            load.textContent = sc.name
            load.title = 'Load into the editor'
            load.style.cssText =
              'flex:1;text-align:left;padding:3px 8px;border-radius:6px;border:1px solid #EAE3D4;background:#F1ECE2;color:#1A1813;font-size:11px;cursor:pointer;'
            load.onclick = async () => {
              const r = await fetch('/api/pine-scripts/' + encodeURIComponent(sc.name))
              if (r.ok) {
                const d = await r.json()
                ta.value = d.source
              }
            }
            const del = document.createElement('button')
            del.textContent = '✕'
            del.title = 'Delete'
            del.style.cssText =
              'padding:3px 8px;border-radius:6px;border:1px solid #EAE3D4;background:#F1ECE2;color:#B03A2E;font-size:11px;cursor:pointer;'
            del.onclick = async () => {
              if (!confirm('Delete ' + sc.name + '?')) return
              await fetch('/api/pine-scripts/' + encodeURIComponent(sc.name), { method: 'DELETE' })
              refreshLib()
            }
            row.appendChild(load)
            row.appendChild(del)
            libList.appendChild(row)
          }
          if (!(data.scripts || []).length) {
            const empty = document.createElement('div')
            empty.textContent = 'Nothing saved yet — edit a script and hit “Save”.'
            empty.style.cssText = 'font-size:11px;color:#6B655A;'
            libList.appendChild(empty)
          }
        } catch {
          const err = document.createElement('div')
          err.textContent = 'Could not load saved scripts.'
          err.style.cssText = 'font-size:11px;color:#B03A2E;'
          libList.appendChild(err)
        }
      }
      refreshLib()
      wrap.appendChild(lib)

      run.onclick = async () => {
        status.textContent = 'running…'
        status.style.color = '#6B655A'
        try {
          const chart = _ctx.chart
          const result = await chart.runScript(ta.value)
          if (result && result.ok) {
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

// ---- Indicator preview panel: runs the Pine engine IN THE BROWSER on deep warehouse bars ----
// ALG-3555: this is NOT a backtest of record. Engine backtests (Nautilus, same
// executor as the paper bot, dataset-hash receipts) run from the Strategy tab.
// (the chart's live-stream execution lane does not replay the broker; a static
// full-history run does — pinets trades correctly, verified in isolation)
function registerBacktestPanel() {
  registerSidePanel({
    id: 'algobots.backtest',
    title: 'Indicator preview',
    icon: 'algobots-backtest',
    width: 400,
    resizable: true,
    minWidth: 300,
    maxWidth: 720,
    maximizable: true,
    placement: 'chart',
    mount(_ctx, body) {
      body.style.cssText = 'padding:0;'
      const root = document.createElement('div')
      root.style.cssText = 'height:100%;overflow:auto;font-size:11px;color:#1A1813;display:flex;flex-direction:column;'
      body.appendChild(root)

      const head = document.createElement('div')
      head.style.cssText = 'padding:10px 12px 6px;display:flex;flex-direction:column;gap:8px;border-bottom:1px solid #E7E0D2;'
      const hint = document.createElement('div')
      hint.textContent =
        'Indicator preview: runs a Pine strategy() script in your browser on BTC 1m warehouse bars. ' +
        'Not a Nautilus backtest. Engine backtests with dataset-hash receipts run from the Strategy tab.'
      hint.style.cssText = 'font-size:11px;color:#6B655A;'
      const ta = document.createElement('textarea')
      ta.spellcheck = false
      ta.rows = 8
      ta.style.cssText =
        'border:1px solid #D5CCBA;border-radius:6px;padding:8px;font-family:ui-monospace,monospace;font-size:11px;color:#1A1813;background:#fff;outline:none;resize:vertical;'
      ta.placeholder = 'Paste your strategy() script here…'
      const row = document.createElement('div')
      row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'
      const daysSel = document.createElement('select')
      for (const d of [1, 7, 14, 30, 0]) {
        const o = document.createElement('option')
        o.value = String(d)
        o.textContent = d === 0 ? 'all bars' : d + ' day' + (d > 1 ? 's' : '') + ' of 1m bars'
        daysSel.appendChild(o)
      }
      daysSel.value = '30'
      const symSel = document.createElement('select')
      for (const sym of ['BTC', 'VOO', 'QQQ']) {
        const o = document.createElement('option')
        o.value = sym
        o.textContent = sym + ' 1m'
        symSel.appendChild(o)
      }
      const engSel = document.createElement('select')
      for (const [id, label] of [['pinewasm', 'PineWASM (fast)'], ['pinets', 'PineTS']]) {
        const o = document.createElement('option')
        o.value = id
        o.textContent = label
        engSel.appendChild(o)
      }
      for (const sel of [daysSel, symSel, engSel])
        sel.style.cssText = 'border:1px solid #D5CCBA;border-radius:6px;padding:5px 6px;font-size:11px;background:#fff;'
      const run = document.createElement('button')
      run.textContent = 'Run preview'
      run.style.cssText =
        'padding:6px 14px;border-radius:8px;border:none;background:#1A1813;color:#F1ECE2;font-weight:600;font-size:12px;cursor:pointer;'
      const status = document.createElement('span')
      status.style.cssText = 'font-size:11px;color:#6B655A;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
      row.appendChild(run)
      row.appendChild(daysSel)
      row.appendChild(symSel)
      row.appendChild(engSel)
      row.appendChild(status)
      head.appendChild(hint)
      head.appendChild(ta)
      head.appendChild(row)
      root.appendChild(head)

      const out = document.createElement('div')
      out.style.cssText = 'padding:12px;overflow:auto;'
      root.appendChild(out)

      // ---- saved-script library (server-backed) ----
      const lib = document.createElement('div')
      lib.style.cssText = 'margin-top:8px;'
      const libHdr = document.createElement('div')
      libHdr.textContent = 'My saved scripts'
      libHdr.style.cssText = 'font-size:10px;font-weight:700;color:#6B655A;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:4px;'
      lib.appendChild(libHdr)
      const libList = document.createElement('div')
      libList.style.cssText = 'display:flex;flex-direction:column;gap:3px;'
      lib.appendChild(libList)
      const refreshLib = async () => {
        libList.textContent = ''
        try {
          const res = await fetch('/api/pine-scripts')
          if (!res.ok) throw new Error('list failed')
          const data = await res.json()
          for (const sc of data.scripts || []) {
            const row = document.createElement('div')
            row.style.cssText = 'display:flex;align-items:center;gap:6px;'
            const load = document.createElement('button')
            load.textContent = sc.name
            load.title = 'Load into the editor'
            load.style.cssText =
              'flex:1;text-align:left;padding:3px 8px;border-radius:6px;border:1px solid #EAE3D4;background:#F1ECE2;color:#1A1813;font-size:11px;cursor:pointer;'
            load.onclick = async () => {
              const r = await fetch('/api/pine-scripts/' + encodeURIComponent(sc.name))
              if (r.ok) {
                const d = await r.json()
                ta.value = d.source
              }
            }
            const del = document.createElement('button')
            del.textContent = '✕'
            del.title = 'Delete'
            del.style.cssText =
              'padding:3px 8px;border-radius:6px;border:1px solid #EAE3D4;background:#F1ECE2;color:#B03A2E;font-size:11px;cursor:pointer;'
            del.onclick = async () => {
              if (!confirm('Delete ' + sc.name + '?')) return
              await fetch('/api/pine-scripts/' + encodeURIComponent(sc.name), { method: 'DELETE' })
              refreshLib()
            }
            row.appendChild(load)
            row.appendChild(del)
            libList.appendChild(row)
          }
          if (!(data.scripts || []).length) {
            const empty = document.createElement('div')
            empty.textContent = 'Nothing saved yet — edit a script and hit “Save”.'
            empty.style.cssText = 'font-size:11px;color:#6B655A;'
            libList.appendChild(empty)
          }
        } catch {
          const err = document.createElement('div')
          err.textContent = 'Could not load saved scripts.'
          err.style.cssText = 'font-size:11px;color:#B03A2E;'
          libList.appendChild(err)
        }
      }
      refreshLib()
      // was wrap.appendChild(lib): `wrap` is the Pine editor panel's local, so this threw a
      // ReferenceError and mount() died before run.onclick was wired (button inert).
      head.appendChild(lib)

      run.onclick = async () => {
        const src = ta.value.trim()
        if (!src) {
          status.textContent = 'paste a strategy script first'
          return
        }
        status.textContent = 'loading engine + bars…'
        status.style.color = '#6B655A'
        out.innerHTML = ''
        try {
          const symbol = symSel.value
          const engine = engSel.value
          const days = Number(daysSel.value)
          const limit = days === 0 ? 100000 : Math.min(days * 1440, 43200)
          status.textContent = 'fetching ' + limit + ' bars…'
          const r = await fetch('/api/klines?symbol=' + symbol + '&interval=1m&limit=' + limit)
          const rows = await r.json()
          if (!Array.isArray(rows) || rows.length < 10) throw new Error('no bars from the warehouse')
          rows.sort((a: { openTime: number }, b: { openTime: number }) => a.openTime - b.openTime)
          status.textContent = 'running in-browser preview on ' + rows.length + ' bars…'
          let st: Record<string, unknown>
          if (engine === 'pinewasm') {
            const pw = await import('@aiedge/pinewasm')
            if (!(window as unknown as { __pwReady?: boolean }).__pwReady) {
              // the module is >8MB: Chrome only allows ASYNC instantiation on
              // the main thread — use the glue's async init (default export)
              const wasmUrl = (await import('@aiedge/pinewasm/pinewasm_bg.wasm?url')).default
              await (pw.default as unknown as (u: string) => Promise<unknown>)(wasmUrl)
              ;(window as unknown as { __pwReady?: boolean }).__pwReady = true
            }
            const { compileAndRun } = pw
            const t0 = performance.now()
            const res = compileAndRun(src, {
              open: rows.map((x: { open: number }) => x.open),
              high: rows.map((x: { high: number }) => x.high),
              low: rows.map((x: { low: number }) => x.low),
              close: rows.map((x: { close: number }) => x.close),
              volume: rows.map((x: { volume: number }) => x.volume),
              time: rows.map((x: { openTime: number }) => x.openTime),
            })
            const stOut = (res as { strategy?: Record<string, unknown> }).strategy
            if (!stOut) throw new Error('not a strategy() script (or it failed to compile)')
            st = { ...stOut, _engineMs: performance.now() - t0 }
          } else {
            const { PineTS } = await import('pinets')
            const t0 = performance.now()
            const pine = new PineTS(rows, symbol, '1', rows.length)
            const ctx = await pine.run(src)
            const stOut = (ctx as { strategy?: Record<string, unknown> }).strategy
            if (!stOut) throw new Error('this is not a strategy() script')
            st = { ...stOut, _engineMs: performance.now() - t0 }
          }
          const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
          // unified accessors: pinets is snake_case, PineWASM is camelCase
          const g = (...keys: string[]) => {
            for (const k of keys) {
              const v = num(st[k])
              if (v !== undefined) return v
            }
            return undefined
          }
          const trades = ((st.closedtrades ?? st.trades) as Array<Record<string, unknown>>) || []
          const openT = ((st.opentrades ?? st.openTrades) as Array<Record<string, unknown>>) || []
          const pnls = trades.map((t) => num(t.pnl ?? t.profit) ?? 0)
          const wins = g('wintrades', 'winTrades') ?? pnls.filter((v: number) => v > 0).length
          const losses = g('losstrades', 'lossTrades') ?? pnls.filter((v: number) => v < 0).length
          const net = g('netprofit', 'netProfit')
          const initial = g('initial_capital', 'initialCapital') ?? 0
          const equityArr = st.equity as unknown
          const eqV = Array.isArray(equityArr)
            ? (() => {
                let peak = -Infinity
                let dd = 0
                for (const e of equityArr as number[]) {
                  if (typeof e === 'number' && Number.isFinite(e)) {
                    peak = Math.max(peak, e)
                    dd = Math.max(dd, peak - e)
                  }
                }
                return { dd, last: (equityArr as number[])[(equityArr as number[]).length - 1] }
              })()
            : undefined
          const bh =
            rows.length && rows[0]
              ? ((rows[rows.length - 1] as { close: number }).close / (rows[0] as { open: number }).open - 1) * 100
              : undefined
          const srows: string[][] = [
            ['Symbol / bars', symbol + ' · ' + String(rows.length) + ' (' + Math.round(Number(st._engineMs)) + 'ms ' + engine + ')'],
            ['Net profit', (net === undefined ? '—' : '$' + net.toFixed(2)) + ' (buy&hold ' + (bh === undefined ? '—' : bh.toFixed(2) + '%') + ')'],
            ['Gross profit / loss', '$' + (g('grossprofit', 'grossProfit') ?? pnls.filter((v: number) => v > 0).reduce((a: number, b: number) => a + b, 0)).toFixed(2) + ' / $' + (g('grossloss', 'grossLoss') ?? Math.abs(pnls.filter((v: number) => v < 0).reduce((a: number, b: number) => a + b, 0))).toFixed(2)],
            ['Closed trades', String(trades.length) + ' (' + openT.length + ' open)'],
            ['Wins / losses', wins + ' / ' + losses],
            ['Win rate', trades.length ? ((100 * wins) / trades.length).toFixed(1) + '%' : '—'],
            ['Max drawdown', '$' + (g('max_drawdown', 'maxDrawdown') ?? (eqV ? eqV.dd : 0)).toFixed(2)],
            ['Max runup', '$' + (g('max_runup', 'maxRunup') ?? 0).toFixed(2)],
            ['Sharpe / Sortino', (g('sharpe_ratio', 'sharpe') ?? 0).toFixed(2) + ' / ' + (g('sortino_ratio', 'sortino') ?? 0).toFixed(2)],
            ['Final equity', '$' + (eqV && Number.isFinite(eqV.last) ? eqV.last : (num(st.equity) ?? initial)).toFixed(2) + ' (start $' + initial.toFixed(0) + ')'],
          ]
          const tr = (cells: string[]) =>
            '<tr>' + cells.map((c, i) => '<td style="padding:3px 8px;border-top:1px solid #E7E0D2;' + (i ? 'text-align:right' : '') + '">' + c + '</td>').join('') + '</tr>'
          let html = '<table style="border-collapse:collapse;width:100%">'
          for (const r2 of srows) html += tr(r2)
          html += '</table>'
          if (trades.length) {
            html += '<div style="font-weight:700;margin:10px 0 2px">Trades (latest first)</div><table style="border-collapse:collapse;width:100%">'
            html += '<tr style="color:#6B655A">' + ['Side', 'Qty', 'Entry', 'Exit', 'P&L'].map((c, i) => '<th style="padding:3px 8px;text-align:' + (i ? 'right' : 'left') + ';font-weight:600">' + c + '</th>').join('') + '</tr>'
            for (const t of trades.slice(-40).reverse()) {
              const sz = Number(t.size ?? t.qty) || 0
              const pnl = num(t.pnl ?? t.profit)
              const exitP = num(t.exit_price ?? t.exitPrice)
              html += tr([
                sz > 0 ? 'LONG' : 'SHORT',
                String(Math.abs(sz)),
                '$' + (num(t.entry_price ?? t.entryPrice) ?? 0).toFixed(2),
                exitP === undefined ? '<span style="color:#FF9800">open</span>' : '$' + exitP.toFixed(2),
                pnl === undefined ? '—' : '<span style="color:' + (pnl >= 0 ? '#26a69a' : '#ef5350') + '">' + (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + '</span>',
              ])
            }
            html += '</table>'
          }
          out.innerHTML = html
          status.textContent = '✓ preview complete (in-browser, not Nautilus)'
          status.style.color = '#26a69a'
        } catch (e) {
          status.textContent = String((e as Error).message || e).slice(0, 160)
          status.style.color = '#ef5350'
        }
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
      registerAlgoBotsIcons()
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
