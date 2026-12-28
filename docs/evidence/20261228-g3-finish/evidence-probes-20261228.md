# AlgoBots G3 studio FINISH — live evidence (t_1bbc4534)

Captured 2026-12-28 03:31–03:40 UTC on 100.82.57.72 (:8223 preview + :8000 api).

## 1. Branch lineage reconciled (verification, no merge needed)

- Trunk `feat/nofx-registry-patb-coin` = 543f68d2, **pushed** (local == origin).
- The card-named fixes `5ac99942` (engine-mouth) / `2317a514` (state) are NOT
  ancestors — but `git cherry HEAD origin/fix/state-log-trunk` is EMPTY and
  patch-ids match exactly: 5ac99942 == dcca4c81, 2317a514 == 127655a9.
  Both fixes are CONTENT-IDENTICAL inside the trunk (absorbed via the
  t_8a47638a trunk absorb; see /opt/algobots/repo/deploy/DEPLOY.md).
- `8c531432` (studio backtest artifact gate) and `11146972` (state-log trunk
  tip) are ancestors of HEAD. Trunk == deploy source (deploy-api.sh gate).

## 2. Deploy provenance (NO hot-patch)

- API: `deploy/deploy-api.sh` run at 2026-12-28T03:32:02Z —
  `docker compose build api` + `up -d --force-recreate` +
  code-integrity check: **`code-integrity: ok (506 files match the image build)`**.
  Deployed `feat/nofx-registry-patb-coin@543f68d2` as image
  sha256:c149bb4d0cd2e486c4009ae8e204dbac56159764028cfefafee76a7518e513e4.
  `/healthz`: `status=ok code_integrity=ok`.
- Frontend (:8223 preview): fresh `--no-cache` image build
  `algobots-nofx-fork-nofx-frontend:alg3554-g3-finish-20261228b` from
  `feat/autopilot-config-ui@9d6c21d00` (== origin tip; contains the whole
  alg-g3-studio-cards line incl. t_8a5a02b2's button-state fix — merge-base
  verified f9d25fb0b ⊂ 9d6c21d00). A cold build reproduces the identical
  bundle hash (`index-CGvlRCJ0.js`) that the prior image served, proving the
  deployed dist matches the tip source. Container recreated 03:35Z with the
  exact prior config (network nofx-link, port 100.82.57.72:8223→80, conf
  mount /opt/ops/alg3554-preview.conf:ro, unless-stopped). Served hash at
  :8223 == new image hash. Root HTTP 200.
- Pre-deploy test run on the trunk (throwaway container,
  `python -m pytest tests/ -q`): 7 failures, ALL pre-existing constants-drift
  at the already-deployed commit (tests pin the old $100 bank/envelope; the
  engine runs $1000) — e.g. `test_funds_come_from_the_worker` asserts
  `Decimal('1000') == Decimal('100')`. No regressions from this card; drift
  noted for a follow-up cleanup card.

## 3. Live verification probes (fresh timestamps)

```
strategy registry: ['Kalshi BTC Coinflip', 'PatB Probability V3']
template litter (labTemplates rows): 0
PatB row bbe5ba2b… is_active=True with full editable config (ai_config, baseline, demo_worker, language, strategy_type)
funds[coin]: venue_balance=1000 allocated=1997.22 equity=984.29 open_positions=1482
funds[patb]: venue_balance=1000 allocated=1908.53 equity=684.92 open_positions=1269
sleeve_refills (funds watcher refill leg ACTIVE): 2026-11-21…25 09:00Z, 2026-12-22 23:00Z
kill_switch engaged=False; coin exhausted=False; patb exhausted=False
coin last_decision: KXBTC15M-26DEC272230 FILLED   (stake 9.80, NO, settled 03:15:26Z)
patb last_decision: KXBTC15M-26DEC272230 ABSTAIN  (structure gate blocked short)
engine[coin] worker state=ready last_heartbeat_age_s=14.1
engine[patb] worker state=ready last_heartbeat_age_s=15.4
```

- **PatB clickable in registry**: card renders on the live Strategy tab with
  Pause/Backtest controls and an edit (pencil) affordance.
  Note: the engine-status banner lists THREE running strategies — the third
  (Kalshi BTC 15m momentum) runs engine-side and intentionally has no
  registry card; the registry carries exactly the 2 product rows below.
- **Strategy-config editable**: pencil icon opens the params editor
  (screenshot 20261228-0348): NC confidence threshold 55, NC pct step 1,
  structure pivot period 20, structure response window 7, long gate −2,
  short gate 2, **stake per trade $12** (the earlier 10→12 edit persisted).
  No mutation saved during this evidence pass.
- **Coinflip runs end-to-end**: decisions land on the 15m window cadence and
  settle (KXBTC15M-26DEC272230 FILLED, settled_at 2026-12-28T03:15:26Z);
  fills, hit-rate and funds render on the card; funds watcher refill leg
  recorded (sleeve_refills) and sleeves not exhausted.
- **Template litter gone (measured)**: probe counts template rows, not a
  hardcoded 0 — `template litter measured: 0 labTemplates rows in registry
  []` (the removed labTemplates titles 'RSI reversal' / 'SMA trend cross'
  match nothing) and `0 labTemplates/template-title hits in served bundle
  /assets/index-CGvlRCJ0.js`. Registry carries only the two product rows;
  drafts/backtests are honestly labeled (Drafts: 9, Backtest results: 6
  "(not tradeable)").
- **Decision log state==mouth==raw, both accounts**: probe compared the raw
  `decision_log.jsonl` (volume tail) vs the engine mouth
  (`/demo/api/engine/decisions?account=…`) vs `/demo/api/state`:
  `coin: checked=8 diffs=0 state-agrees=True; patb: checked=8 diffs=0
  state-agrees=True — VERDICT: PASS`. (Raw `status`=decision status
  VALID/ABSTAIN; the mouth's engine.decisions/1 schema flattens
  `execution.status` into `status`/`execution_status` — semantics, not drift.)

## 4. Artifacts

- `20261228-0348-patb-params-editor-evidence.png` — PatB params editor open,
  all seven field values visible, with a self-attesting on-page stamp
  `EVIDENCE 20261228T03:48:42Z UTC — 100.82.57.72:8223/strategy`
- `20261228-0338-strategy-tab-evidence.png` — Strategy tab, both cards live
- `probe_state_mouth_raw.py`, `probe_evidence.py` — the read-only probes
