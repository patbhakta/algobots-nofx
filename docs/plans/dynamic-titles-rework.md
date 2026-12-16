# Dynamic strategy titles — committee rework (t_1d0e36e5, run 215)

Goal: rework `feat/dynamic-strategy-titles` to satisfy the Dec-14 committee BLOCK.
Repo: this worktree (`/root/repos/algobots-nofx/.worktrees/dynamic-titles`).

## Verified facts (do not re-derive, do not contradict)

- Live `/api/status` (adapter :8214 → engine `/demo/api/engine/status`) serves, among others:
  `title: {venue: "Kalshi", series: "15m", ticker: "BTC", name: "Coinflip"}`,
  `strategy: {id: "coin", name: "Coinflip", venue: "kalshi", series: "15m", ticker: "BTC", symbol: "KXBTC15M", scan_interval: "15m"}`,
  `paused: true|false`, `strategy_state`, `worker`, `stats`, `last_decision`.
  The engine composes this itself (`/app/src/algobots/demo/engine_api.py::_title`). The UI must ONLY format it — never re-derive, never claim.
- `feat/pause-frontend-split-b` (d22e600c) is the mandated base. Its `CoinflipStrategyCard` polls `/api/status`, resolves the strategy row from `/api/nofx/strategies` (paused + activate), and reads `data.title` — KEEP that structure.
- Pause-B is tsc-dirty (26 errors in StrategyStudioPage incl. 2 real type errors). tsc-green commit 614e0a24 fixes them and must be cherry-picked on top of pause-B.
- The currently-running React error #310 ("Rendered more hooks than during the previous render") on `/strategy` reproduces with 614e0a24 in history and must be root-caused and fixed in-lane (title surfaces must render to be verifiable).

## Branch recipe (exact)

1. Remove leftover temp files: `web/live-payload-check.json`, `web/src/lib/livecheck.test.ts`.
2. `git checkout -B feat/dynamic-strategy-titles feat/pause-frontend-split-b`
3. `git cherry-pick 614e0a24` (tsc-green, t_fc96309b). Resolve conflicts against pause-B's 13aad0ae (unused rnd / VergexWinrateMapResponse) by union — both fixes must survive. Verify `npx tsc --noEmit` → 0 errors in web/.
4. Apply the title work below as ONE commit:
   `feat(web): dynamic strategy titles v2 — pure formatter fed by engine-served identity (Pat law)`
5. If the #310 fix is needed, it lands as its OWN commit after the title commit.
6. NEVER stage `web/pnpm-lock.yaml`. If a tool rewrites it, `git checkout -- web/pnpm-lock.yaml` before committing.

## Title-builder API (web/src/lib/strategyTitle.ts)

KEEP the pure formatter core and extend it:

- `strategyTitle({venue, ticker, series, strategy})` → exact spec string `Kalshi - 15mBTC - Coinflip`. Venue/strategy inputs are normalized (case-insensitive keys and display names, e.g. 'Kalshi' or 'kalshi' → 'Kalshi'; 'coinflip'/'Coinflip' → 'Coinflip').
- `composedStrategyTitle(parts | null, strategyKey | null)` — degrades to a shorter honest string when parts are missing; NEVER guesses.
- `venueLabel(venue)`, `strategyLabel(strategy)` — label maps incl. `polymarket → Polymarket`, `patb → PatB Probability` (pure formatting: any venue string title-cases as fallback).
- `seriesSlugFromInstrument(id)` / `partsFromSeriesSlug(slug)` — parse KX-series slugs from engine-served instrument ids (`KXBTC15M-26DEC122000` → {kalshi, BTC, 15m}). KX ONLY — DELETE the PM/`polymarket` slug-prefix branch (no such feed exists; PM ids parse to null = honest degrade).
- ADD `marketPartsFromStatus(data)` — reads `data.title` `{venue, series, ticker, name}` from the live `/api/status` payload, normalized, null when absent.

DELETE (committee: invented UI-side tradeability claims):
- `SERIES_BY_VENUE` table and `tradeableSeries()` (never fall back to a Kalshi set for unknown venues).
- `seriesOptionLabel()` and its PM-prefix slug invention.

## Surfaces

- `CoinflipStrategyCard.tsx` — start from pause-B's version (keep its /api/status poll, /api/nofx/strategies row resolution, paused rendering, activate toggle, stats):
  - Card title = `composedStrategyTitle(marketPartsFromStatus(data), strategyLabel(data.title?.name))` → renders `Kalshi - 15mBTC - Coinflip` live.
  - Series control: DELETE the dead `<select>` (its value pinned to market.series and onChange went nowhere). Replace with a read-only display of the engine value (`data.title.series`), shown only when present.
  - Subtitle `Random yes/no each window · paper venue · real Kalshi prices` → venue through `venueLabel(market.venue)` (`real ${venueLabel} prices`), plain fallback `real market prices` when the engine states no venue.
  - Zero literal venue/timeframe strings anywhere in the file (comments included — no law-quoting comment either).
- `ArmGrid.tsx` — keep `marketPartsFromLive(live)` (parses the engine-served StudioLive payload; instrument-id-derived parts are engine-sourced). The static `patb` name `'PatB Probability V3'` local literal → `strategyLabel('patb')`. Coin arm name keeps composing via `composedStrategyTitle(market, 'coinflip')`.
- `DataPage.tsx` — `type: t === 'KXBTC15M' ? 'prediction' : 'crypto'` literal → derive from `partsFromSeriesSlug(t)`: parseable engine slug → 'prediction', else 'crypto'.
- `StrategyMarketPage.tsx` — DELETE `const MARKET_SLUG = 'KXBTC15M'` and the non-null `partsFromSeriesSlug(MARKET_SLUG)!`. The slug comes from the engine: poll `/api/status` (auth token available as the page already does for other calls, else via the app's auth context) and use `data.strategy?.symbol` (live value `KXBTC15M`). `partsFromSeriesSlug` WITHOUT `!`; when parts are null render an honest placeholder (no chart claiming a market) until the engine answers. The klines fetch and the chart header use the engine slug + builder.

## React #310 fix

On `/strategy` (StrategyStudioPage, which renders CoinflipStrategyCard at ~line 1472), the page crashes with "Rendered more hooks than during the previous render" once authenticated. Suspect: the 614e0a24 restructure (730 deletions) — a component whose hook count varies across renders (hooks after an early return, inside a conditional, or a component used both as hook-owner and plain function). Search StrategyStudioPage and the components it renders on /strategy for `use[A-Z]` calls that are not unconditional at top level; fix minimally (hoist the hook / make the return come after all hooks). Own commit: `fix(web): repair conditional-hook render crash on /strategy (React #310)`.

## Tests (web/src/lib/strategyTitle.test.ts)

At minimum, all as exact-string assertions:
1. spec: `strategyTitle({venue:'kalshi', ticker:'BTC', series:'15m', strategy:'coinflip'})` → `Kalshi - 15mBTC - Coinflip`.
2. venue swap: `polymarket` + `BTC` + `5m` + `coinflip` → `Polymarket - 5mBTC - Coinflip`.
3. strategy swap, ticker constant: `kalshi` + `BTC` + `15m` + `patb` → `Kalshi - 15mBTC - PatB Probability`.
4. combined swap (venue+series+strategy).
5. degradation: missing parts → shorter honest string, never contains a guessed venue/series.
6. live parsing: `seriesSlugFromInstrument('KXBTC15M-26DEC122000')` → `KXBTC15M`; `partsFromSeriesSlug('KXBTC15M')` → {kalshi, BTC, 15m}; a `PM…` slug → null.
7. `marketPartsFromStatus` on the REAL payload shape: `{title:{venue:'Kalshi',series:'15m',ticker:'BTC',name:'Coinflip'},...}` → parts {kalshi, BTC, 15m} and composed title `Kalshi - 15mBTC - Coinflip`.

## Gates — all must pass before you stop

Run in `web/`:
1. `npx vitest run src/lib/strategyTitle.test.ts` → 100% green.
2. `npx tsc --noEmit` → exit 0, zero errors.
3. `pnpm build` → exit 0 (note: the first Next-style build gate can fail once then pass on retry — retry once before diagnosing).
4. `npx vitest run` (full suite): every failure must be re-verified identical on `feat/pause-frontend-split-b` + 614e0a24 WITHOUT the title commit (use `git stash` or a temp worktree). Report the exact pass/fail counts and the list of pre-existing failures.
5. Acceptance greps (report output, must be zero hits in components):
   - `grep -rn 'Kalshi\|kalshi\|Polymarket\|polymarket' web/src/components/strategy/` → 0 hits
   - `grep -rn "'15m'\|'5m'" web/src/components/strategy/` → 0 hits
   - literals `Kalshi|15m|5m` may appear ONLY in `web/src/lib/strategyTitle.ts` (+ its test) as the shared builder.
6. `git status --short` clean; `git log --oneline` shows: pause-B base → tsc-green cherry-pick → titles commit → (#310 fix). No pnpm-lock.yaml diff anywhere in the new commits.

## Out of scope / forbidden

- Do NOT push (the auditor pushes after review).
- Do NOT touch other worktrees, the engine, docker, or any server.
- Do NOT run `next upgrade` or any upgrade suggested by build output.
- Do NOT modify `web/vendor/` (charting stub is already in place).
- Do NOT invent new engine fields or UI-side tradeability tables.

## Deliverable (report back)

- Final `git log --oneline` of the branch + `git diff --stat feat/pause-frontend-split-b..HEAD`.
- All gate outputs verbatim (commands + exit codes).
- The #310 root-cause explanation (component, line, why hooks varied) and the fix.
- Files changed list.
