# AlgoBots

AlgoBots is a live **paper-trading** research platform: a NautilusTrader-backed engine
running disciplined strategies next to a coinflip control arm, with every decision,
fee and fill reconciled against the logs. No live orders — paper only.

This repository is the **AlgoBots web frontend**, a fork of the open-source
[NoFX](https://github.com/NoFxAiOS/nofx) trading UI, wired to the AlgoBots engine:

```
AlgoBots web UI (this repo)
  └─ nofx-adapter          → translates NoFX-native UI flows to engine calls
      └─ AlgoBots engine    → patbhakta/algobots (NautilusTrader), single source of truth
```

The engine is the single source of truth for every UI datum: strategy state,
positions, fees and P&L render live from engine-reported fields, never from
UI-side state files.

## What you see

| Workspace | What you do there |
| :-------- | :---------------- |
| **Dashboard** | Live strategy state, positions, performance and decision history. |
| **Strategy** | Strategy cards with own params, funds and backtest actions. |
| **AI Traders** | AI-assisted strategy work: convert, compile, backtest, publish, activate. |
| **Leaderboard** | Compare published trader performance. |

Strategies run **paper-only** on the demo loop (Kalshi event contracts on
Kraken XBTUSD 15m candles). Titles compose from the live engine config —
no surface shows a timeframe, venue or strategy absent from the engine.

## Development

The frontend is a Vite + React app:

```bash
cd web
npm ci
npm run dev      # dev server
npx vite build   # production bundle
```

The preview container is built from `docker/Dockerfile.frontend` (Node build →
nginx runtime) and deployed by image rebuild + container recreate — never
hot-patched.

## Community

GitHub only: **https://github.com/patbhakta/algobots** — the community address
is the repo. No official Twitter or Telegram presence; any account claiming to
be AlgoBots on those platforms is not ours.

## Attribution and license

This project is licensed under **AGPL-3.0** (see [LICENSE](LICENSE)) and is a
fork of [NoFxAiOS/nofx](https://github.com/NoFxAiOS/nofx), whose upstream
documentation is preserved under [docs/](docs/) and whose exchange integrations,
charting submodule and UI architecture this project builds on. The `NofxOS`
data provider and exchange integrations originate upstream.
