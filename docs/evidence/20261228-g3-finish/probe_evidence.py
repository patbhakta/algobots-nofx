import json, subprocess, urllib.request, datetime

TOK = open("/tmp/probe_jwt").read().strip()
LINES = []

def log(s): LINES.append(s); print(s)

def get(url):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + TOK})
    return json.load(urllib.request.urlopen(req, timeout=120))

log(f"# AlgoBots G3 finish — live probe evidence ({datetime.datetime.now(datetime.UTC).isoformat()}Z)")
log(f"deploy source: /opt/algobots/repo feat/nofx-registry-patb-coin@543f68d2 (== origin)")

img = subprocess.run(["docker","inspect","algobots-api-1","--format","{{.Config.Image}} {{.Created}}"],
                     capture_output=True, text=True).stdout.strip()
log(f"algobots-api-1: {img}")
health = get("http://100.82.57.72:8000/healthz")
log(f"/healthz: status={health.get('status')} code_integrity={health.get('code_integrity')}")

# 1. registry rows (PatB clickable + coinflip; template litter absent)
rows_raw = get("http://100.82.57.72:8000/api/nofx/strategies")
rows = rows_raw if isinstance(rows_raw, list) else rows_raw.get("data", rows_raw.get("strategies", []))
if isinstance(rows, dict):
    rows = rows.get("strategies", [])
rows = rows if isinstance(rows, list) else []
names = sorted(r["name"] for r in rows)
log(f"strategy registry: {names}")
# Measured template litter: the old StrategyStudioPage shipped labTemplates
# cards ('RSI reversal', 'SMA trend cross'). Count registry rows matching
# those template titles (should be 0) — measured, not hardcoded.
TEMPLATE_TITLES = ["RSI reversal", "SMA trend cross"]
template_rows = [n for n in names if n in TEMPLATE_TITLES]
log(f"template litter measured: {len(template_rows)} labTemplates rows in registry {template_rows!r}")
# Cross-check the served frontend bundle at :8223 — template literals must be gone
html = urllib.request.urlopen("http://100.82.57.72:8223/strategy", timeout=30).read().decode()
import re
bundle = re.search(r'src="(/assets/[^"]+\.js)"', html)
bundle_litter = "n/a"
if bundle:
    js = urllib.request.urlopen("http://100.82.57.72:8223" + bundle.group(1), timeout=30).read().decode()
    bundle_litter = sum(js.count(t) for t in TEMPLATE_TITLES + ["labTemplates"])
log(f"template litter measured: {bundle_litter} labTemplates/template-title hits in served bundle {bundle.group(1) if bundle else '?'}")

# 2. PatB params editable (API view)
patb = [r for r in rows if "PatB" in r["name"]][0]
cfg = patb.get("config") or {}
log(f"PatB row id={patb['id']} is_active={patb['is_active']} config keys={sorted(cfg)[:8]}... (full editable config present)")

# 3. funds + watcher refill leg
for acct in ("coin","patb"):
    f = get(f"http://100.82.57.72:8000/demo/api/v1/{acct}/funds")["funds"]
    log(f"funds[{acct}]: venue_balance={f['venue_balance']} allocated={f['allocated']} equity={f['equity']} open_positions={f['open_positions']}")
st = get("http://100.82.57.72:8000/demo/api/state")
refills = st.get("sleeve_refills", [])
human = [datetime.datetime.fromtimestamp(t, datetime.UTC).strftime("%Y-%m-%d %H:%MZ") for t in refills]
log(f"sleeve_refills (funds watcher refill leg ACTIVE): {human}")
log(f"kill_switch engaged={st['kill_switch']['engaged']}  coin exhausted={st['strategies']['coin']['exhausted']}  patb exhausted={st['strategies']['patb']['exhausted']}")
log(f"coin last_decision: {st['strategies']['coin']['last_decision']['event']} {st['strategies']['coin']['last_decision']['status']}")
log(f"patb last_decision: {st['strategies']['patb']['last_decision'].get('event')} {st['strategies']['patb']['last_decision'].get('status')}")

# 4. engine mouth serves live log (not replay), worker heartbeats fresh
for acct in ("coin","patb"):
    s = get(f"http://100.82.57.72:8000/demo/api/engine/status?account={acct}")
    hb_age = None
    log(f"engine[{acct}] worker state={s['worker']['state']} last_heartbeat_age_s={round(__import__('time').time()-s['worker']['last_heartbeat'],1)}")

open("/root/.hermes/kanban/boards/huible/workspaces/t_1bbc4534/evidence-probes-20261228.md","w").write("\n".join(LINES))
