import { useState } from 'react'
import { KlineChart } from '../components/terminal/KlineChart'

const SYMBOLS = [
  { id: 'BTC', label: 'BTC/USD', note: 'Bitcoin spot' },
  { id: 'KXBTC15M', label: 'KXBTC 15m', note: 'Kalshi BTC 15-min offering' },
]

export function DataPage() {
  const [symbol, setSymbol] = useState('BTC')
  const active = SYMBOLS.find((s) => s.id === symbol) ?? SYMBOLS[0]
  return (
    <div className="p-4 lg:p-6 space-y-4">
      <header className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold">Charts</h1>
          <p className="text-sm opacity-70">Live market charts on Nautilus data.</p>
        </div>
        <div className="flex gap-2">
          {SYMBOLS.map((s) => (
            <button
              key={s.id}
              onClick={() => setSymbol(s.id)}
              className={`px-3 py-1.5 rounded-md border text-sm font-medium transition ${
                s.id === symbol
                  ? 'border-blue-500 bg-blue-500/10 text-blue-400'
                  : 'border-neutral-700 hover:border-neutral-500 text-neutral-300'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </header>
      <div className="text-xs opacity-60">{active.note}</div>
      <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 overflow-hidden">
        <KlineChart symbol={active.id} height={420} fill />
      </div>
    </div>
  )
}
