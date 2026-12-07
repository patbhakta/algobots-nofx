import { StrategyConvert } from '../components/planning/StrategyConvert'

// AlgoBots: AI tab — strategy conversion lane (Pine/English -> Nautilus draft
// -> compile on the engine). Placeholder Frontier content removed.
export function TradingPlanningPage() {
  return (
    <div className="min-h-screen pt-[72px] max-w-4xl mx-auto px-6 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-neutral-900">AI</h1>
        <p className="text-sm text-neutral-500 mt-1">
          Convert strategies and research markets with the AI lane.
        </p>
      </div>
      <StrategyConvert />
      <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-600">
        <div className="font-semibold text-neutral-800 mb-1">How it works</div>
        <ol className="list-decimal list-inside space-y-1">
          <li>Paste Pine Script or plain English — the AI drafts a Nautilus strategy.</li>
          <li>Review the draft JSON and honest warnings (it refuses to fake what the engine can't express).</li>
          <li>Create &amp; compile runs on the engine with your login — then backtest and paper-deploy.</li>
        </ol>
      </div>
    </div>
  )
}
